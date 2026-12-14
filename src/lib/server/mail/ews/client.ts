import type { ExchangeTransport } from '../../../mail-types';
import { clearAccountError, recordAccountError } from '../account-status';
import { mailAuth } from '../credentials';
import { MailAuthError, MailError, MessageGoneError } from '../errors';
import type { MailAccount } from '../types';
import {
	fetchFailureCode,
	owaOperation,
	OwaSignInError,
	OwaUnreachableError,
	testOwaOperation
} from './owa';
import { distinguishedFolders, type EwsRequest } from './requests';
import { attr, child, list, parseXml, text, type XmlNode } from './xml';

/** Where and as whom to call Exchange (EWS Basic auth or OWA Forms sign-in over HTTPS). */
export interface EwsTarget {
	server: string;
	user: string;
	pass: string;
	transport?: ExchangeTransport;
}

const REQUEST_TIMEOUT_MS = 120_000;

function envelope(body: string): string {
	return (
		'<?xml version="1.0" encoding="utf-8"?>' +
		'<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"' +
		' xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"' +
		' xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages">' +
		// en-US makes AQS read dates as month/day/year and keeps server messages in English.
		'<soap:Header><t:RequestServerVersion Version="Exchange2013_SP1"/>' +
		'<t:MailboxCulture>en-US</t:MailboxCulture></soap:Header>' +
		`<soap:Body>${body}</soap:Body></soap:Envelope>`
	);
}

/** Exchange rejected the user name or password. */
export class EwsSignInError extends Error {}

/** The server could not be reached or did not answer in time. */
export class EwsUnreachableError extends Error {}

/** The response element of an EWS operation, such as `GetItemResponse`; SOAP faults throw. */
export function operationResponse(xml: string): XmlNode | undefined {
	const body = child(child(parseXml(xml), 'Envelope'), 'Body');
	const fault = child(body, 'Fault');
	if (fault) throw new MailError(`Exchange: ${text(fault.faultstring) || 'request failed'}`, 502);
	return Object.values(body ?? {}).find((value) => typeof value === 'object') as
		XmlNode | undefined;
}

function messagesOf(operation: XmlNode | undefined): XmlNode[] {
	const messages = child(operation, 'ResponseMessages');
	return Object.entries(messages ?? {})
		.filter(([name]) => name.endsWith('ResponseMessage'))
		.flatMap(([, value]) => list(value));
}

/** The response messages of one EWS operation, in request order. */
export function responseMessages(xml: string): XmlNode[] {
	return messagesOf(operationResponse(xml));
}

/** Throws a user-facing error for a failed response message and returns it otherwise. */
export function check(message: XmlNode | undefined): XmlNode {
	if (!message) throw new MailError('Exchange sent an empty response.', 502);
	if (attr(message, 'ResponseClass') !== 'Error') return message;
	const code = text(message.ResponseCode);
	if (code === 'ErrorItemNotFound' || code === 'ErrorInvalidIdMalformed') {
		throw new MessageGoneError();
	}
	throw new MailError(`Exchange: ${text(message.MessageText) || code}`, 502);
}

export function failed(message: XmlNode): boolean {
	return attr(message, 'ResponseClass') === 'Error';
}

async function postSoap(target: EwsTarget, body: string): Promise<XmlNode | undefined> {
	let response: Response;
	try {
		response = await fetch(`https://${target.server}/EWS/Exchange.asmx`, {
			method: 'POST',
			headers: {
				'Content-Type': 'text/xml; charset=utf-8',
				Authorization: `Basic ${Buffer.from(`${target.user}:${target.pass}`, 'utf8').toString('base64')}`
			},
			body: envelope(body),
			redirect: 'manual',
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
		});
	} catch (error) {
		throw new EwsUnreachableError(fetchFailureCode(error));
	}
	if (response.status >= 300 && response.status < 400) {
		const location = response.headers.get('location') ?? '';
		if (/\/owa\b/i.test(location)) {
			throw new EwsUnreachableError(
				'EWS redirected to /owa — switch Protocol to Outlook on the web (OWA)'
			);
		}
		throw new EwsUnreachableError(`HTTP ${response.status} redirect`);
	}
	if (response.status === 401) throw new EwsSignInError();
	const xml = await response.text();
	if (!xml.includes('Envelope')) {
		throw new MailError(`Exchange answered with HTTP ${response.status}.`, 502);
	}
	return operationResponse(xml);
}

/** Calls Exchange (EWS SOAP or OWA JSON) for an account and returns the response messages. */
export async function ewsCall(account: MailAccount, req: EwsRequest): Promise<XmlNode[]> {
	return messagesOf(await ewsOperation(account, req));
}

/**
 * Calls Exchange (EWS SOAP or OWA JSON) for an account and returns the operation's response
 * element, for operations without response messages (`GetUserAvailability`). Records failures
 * that concern the whole account.
 */
export async function ewsOperation(
	account: MailAccount,
	req: EwsRequest
): Promise<XmlNode | undefined> {
	const auth = await mailAuth(account);
	if (!account.server || !('pass' in auth)) {
		throw new MailError(`${account.email} has no Exchange server configured.`, 400);
	}
	const target = { server: account.server, user: auth.user, pass: auth.pass };
	try {
		const operation =
			account.exchangeTransport === 'owa'
				? await owaOperation(account.id, target, req.action, req.owa)
				: await postSoap(target, req.soap);
		await clearAccountError(account);
		return operation;
	} catch (error) {
		let accountError: MailError | null = null;
		if (error instanceof EwsSignInError || error instanceof OwaSignInError) {
			accountError = new MailAuthError(`${account.email}: sign-in rejected. Update the password.`);
		} else if (error instanceof EwsUnreachableError || error instanceof OwaUnreachableError) {
			accountError = new MailError(
				`${account.email}: cannot reach the Exchange server (${error.message}).`,
				502
			);
		}
		if (!accountError) throw error;
		await recordAccountError(account, accountError.message);
		throw accountError;
	}
}

/** Signs in before an account is saved, so broken credentials are never stored. */
export async function testConnection(target: EwsTarget): Promise<void> {
	const probe = distinguishedFolders(['inbox']);
	try {
		const operation =
			target.transport === 'owa'
				? await testOwaOperation(target, probe.action, probe.owa)
				: await postSoap(target, probe.soap);
		const [message] = messagesOf(operation);
		check(message);
	} catch (error) {
		if (error instanceof EwsSignInError || error instanceof OwaSignInError) {
			throw new MailAuthError(
				'Exchange sign-in was rejected. Check the user name (for example DOMAIN\\user) and password.'
			);
		}
		if (error instanceof EwsUnreachableError || error instanceof OwaUnreachableError) {
			throw new MailAuthError(`Cannot reach the Exchange server: ${error.message}`);
		}
		throw error;
	}
}
