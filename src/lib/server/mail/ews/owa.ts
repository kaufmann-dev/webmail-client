import { mailAuth } from '../credentials';
import { errorMessage, MailError } from '../errors';
import type { MailAccount } from '../types';
import { normalizeOwaBody } from './owa-normalize';
import type { XmlNode } from './xml';

/** Where and as whom to sign in to Outlook on the web (Forms-Based Authentication). */
export interface OwaTarget {
	server: string;
	user: string;
	pass: string;
}

/** OWA rejected the user name or password. */
export class OwaSignInError extends Error {}

/** The OWA server could not be reached or did not answer in time. */
export class OwaUnreachableError extends Error {}

class OwaSessionExpiredError extends Error {}

interface OwaSession {
	server: string;
	user: string;
	cookies: Map<string, string>;
	canary: string;
}

const REQUEST_TIMEOUT_MS = 120_000;
const sessions = new Map<string, OwaSession>();
const pendingLogins = new Map<string, Promise<OwaSession>>();

export function forgetOwaSession(accountId: string): void {
	const session = sessions.get(accountId);
	sessions.delete(accountId);
	pendingLogins.delete(accountId);
	if (session) void signOutOwa(session);
}

/** Short network failure reason from a `fetch` error, including `cause.message` when `code` is absent. */
export function fetchFailureCode(error: unknown): string {
	const cause = (error as { cause?: { code?: string; message?: string } }).cause;
	if (cause?.code) return cause.code;
	if (error instanceof Error && error.name === 'TimeoutError') return 'timeout';
	if (cause?.message) return cause.message;
	return errorMessage(error);
}

function mergeCookies(jar: Map<string, string>, headers: Headers): void {
	const setCookies =
		typeof headers.getSetCookie === 'function'
			? headers.getSetCookie()
			: headers.get('set-cookie')
				? [headers.get('set-cookie')!]
				: [];
	for (const header of setCookies) {
		const [pair, ...attrs] = header.split(';');
		const eq = pair.indexOf('=');
		if (eq <= 0) continue;
		const name = pair.slice(0, eq).trim();
		const value = pair.slice(eq + 1).trim();
		const expired = attrs.some((attr) => {
			const lower = attr.trim().toLowerCase();
			return lower === 'max-age=0' || lower.startsWith('expires=thu, 01 jan 1970');
		});
		if (expired || !value) jar.delete(name);
		else jar.set(name, value);
	}
}

function cookieHeader(jar: Map<string, string>): string {
	return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
}

function canaryOf(jar: Map<string, string>): string {
	for (const [name, value] of jar) {
		if (name.toLowerCase() === 'x-owa-canary' && value) return value;
	}
	return '';
}

function isLogonRedirect(response: Response): boolean {
	if (response.status < 300 || response.status >= 400) return false;
	const location = response.headers.get('location') ?? '';
	return /\/owa\/auth\/logon\.aspx/i.test(location);
}

function sameOriginUrl(base: string, location: string): string | null {
	try {
		const resolved = new URL(location, base);
		const origin = new URL(base).origin;
		return resolved.origin === origin ? resolved.toString() : null;
	} catch {
		return null;
	}
}

async function safeFetch(url: string, init: RequestInit): Promise<Response> {
	try {
		return await fetch(url, {
			...init,
			redirect: 'manual',
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
		});
	} catch (error) {
		throw new OwaUnreachableError(fetchFailureCode(error));
	}
}

/** Signs in through Exchange OWA Forms-Based Authentication and obtains session cookies + canary. */
export async function signInOwa(target: OwaTarget): Promise<OwaSession> {
	const base = `https://${target.server}`;
	const form = new URLSearchParams({
		destination: `${base}/owa/`,
		flags: '4',
		forcedownlevel: '0',
		username: target.user,
		password: target.pass,
		isUtf8: '1'
	});
	const login = await safeFetch(`${base}/owa/auth.owa`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/x-www-form-urlencoded',
			// Exchange FBA checks PBack=0 to confirm the client accepts cookies.
			Cookie: 'PBack=0'
		},
		body: form.toString()
	});
	const cookies = new Map<string, string>();
	mergeCookies(cookies, login.headers);
	if (login.status === 401 || isLogonRedirect(login) || !cookies.size) {
		throw new OwaSignInError();
	}
	// Follow up to two same-origin /owa/ hops when auth.owa did not issue X-OWA-CANARY yet.
	let canary = canaryOf(cookies);
	let nextUrl: string | null = `${base}/owa/`;
	for (let hop = 0; !canary && nextUrl && hop < 3; hop++) {
		const page = await safeFetch(nextUrl, {
			method: 'GET',
			headers: { Cookie: cookieHeader(cookies) }
		});
		mergeCookies(cookies, page.headers);
		canary = canaryOf(cookies);
		if (page.status === 401 || page.status === 440 || isLogonRedirect(page)) {
			throw new OwaSignInError();
		}
		if (page.status >= 300 && page.status < 400) {
			const loc = page.headers.get('location');
			// Exchange accepted the password but could not open the mailbox, e.g.
			// MapiExceptionSessionLimit when too many sessions are open.
			if (loc && /\/errorfe\.aspx/i.test(loc)) {
				const reason = new URL(loc, base).searchParams;
				throw new MailError(
					`Exchange OWA could not open the mailbox (${reason.get('inex') || reason.get('owaError') || 'server error'}).`,
					502
				);
			}
			nextUrl = loc ? sameOriginUrl(nextUrl, loc) : null;
		} else {
			nextUrl = null;
		}
	}
	if (!canary) {
		throw new MailError(
			'Exchange OWA sign-in did not yield a session token (MFA or custom login may be required).',
			502
		);
	}
	return { server: target.server, user: target.user, cookies, canary };
}

/**
 * Ends an OWA session on the server. Exchange otherwise keeps its mailbox sessions open until
 * they time out, and a mailbox allows only a few dozen (`MapiExceptionSessionLimit`).
 */
async function signOutOwa(session: OwaSession): Promise<void> {
	await safeFetch(`https://${session.server}/owa/logoff.owa`, {
		method: 'GET',
		headers: { Cookie: cookieHeader(session.cookies) }
	}).catch(() => {});
}

function getSession(accountId: string, target: OwaTarget): Promise<OwaSession> {
	const existing = sessions.get(accountId);
	if (existing && existing.server === target.server && existing.user === target.user) {
		return Promise.resolve(existing);
	}
	const inflight = pendingLogins.get(accountId);
	if (inflight) return inflight;
	const login = signInOwa(target).then(
		(session) => {
			sessions.set(accountId, session);
			pendingLogins.delete(accountId);
			return session;
		},
		(error) => {
			pendingLogins.delete(accountId);
			throw error;
		}
	);
	pendingLogins.set(accountId, login);
	return login;
}

async function postService(
	session: OwaSession,
	action: string,
	payload: Record<string, unknown>
): Promise<XmlNode | undefined> {
	const response = await safeFetch(
		`https://${session.server}/owa/service.svc?action=${encodeURIComponent(action)}`,
		{
			method: 'POST',
			headers: {
				'Content-Type': 'application/json; charset=utf-8',
				Action: action,
				'X-OWA-CANARY': session.canary,
				Cookie: cookieHeader(session.cookies)
			},
			body: JSON.stringify(payload)
		}
	);
	mergeCookies(session.cookies, response.headers);
	const refreshedCanary = canaryOf(session.cookies);
	if (refreshedCanary) session.canary = refreshedCanary;

	const owaError = response.headers.get('x-owa-error') ?? '';
	if (
		response.status === 401 ||
		response.status === 440 ||
		isLogonRedirect(response) ||
		/InvalidCanary/i.test(owaError)
	) {
		throw new OwaSessionExpiredError();
	}
	const raw = await response.text();
	if (response.status === 500 && /InvalidCanary/i.test(raw)) {
		throw new OwaSessionExpiredError();
	}
	let parsed: Record<string, unknown>;
	try {
		parsed = JSON.parse(raw) as Record<string, unknown>;
	} catch {
		throw new MailError(`Exchange OWA answered with HTTP ${response.status}.`, 502);
	}
	const body = parsed.Body as Record<string, unknown> | undefined;
	if (
		body &&
		(body.__type === 'JsonFaultBody:#Exchange' || typeof body.FaultMessage === 'string')
	) {
		const reason =
			typeof body.FaultMessage === 'string' && body.FaultMessage
				? body.FaultMessage
				: 'request failed';
		throw new MailError(`Exchange: ${reason}`, 502);
	}
	if (body?.Fault && typeof body.Fault === 'object') {
		const fault = body.Fault as Record<string, unknown>;
		const reason = typeof fault.FaultString === 'string' ? fault.FaultString : 'request failed';
		throw new MailError(`Exchange: ${reason}`, 502);
	}
	if (typeof parsed.ErrorMessage === 'string' && parsed.ErrorMessage) {
		throw new MailError(`Exchange: ${parsed.ErrorMessage}`, 502);
	}
	return normalizeOwaBody(body ?? parsed);
}

/** Runs an OWA `service.svc` action for a stored account, re-signing in once if the session expired. */
export async function owaOperation(
	accountId: string,
	target: OwaTarget,
	action: string,
	payload: Record<string, unknown>
): Promise<XmlNode | undefined> {
	const session = await getSession(accountId, target);
	try {
		return await postService(session, action, payload);
	} catch (error) {
		if (!(error instanceof OwaSessionExpiredError)) throw error;
		if (sessions.get(accountId) === session) sessions.delete(accountId);
		const fresh = await getSession(accountId, target);
		try {
			return await postService(fresh, action, payload);
		} catch (retryError) {
			if (retryError instanceof OwaSessionExpiredError) throw new OwaSignInError();
			throw retryError;
		}
	}
}

/** Tests OWA credentials with a fresh, uncached session. */
export async function testOwaOperation(
	target: OwaTarget,
	action: string,
	payload: Record<string, unknown>
): Promise<XmlNode | undefined> {
	const session = await signInOwa(target);
	try {
		return await postService(session, action, payload);
	} catch (error) {
		if (error instanceof OwaSessionExpiredError) throw new OwaSignInError();
		throw error;
	} finally {
		await signOutOwa(session);
	}
}

/**
 * Downloads raw file attachment bytes via OWA's `/owa/service.svc/s/GetFileAttachment` endpoint,
 * used as a fallback when `GetAttachment` JSON omits `FileAttachment.Content`.
 */
export async function fetchOwaFileAttachment(
	account: MailAccount,
	attachmentId: string
): Promise<Buffer> {
	const auth = await mailAuth(account);
	if (!account.server || !('pass' in auth)) {
		throw new MailError(`${account.email} has no Exchange server configured.`, 400);
	}
	const target: OwaTarget = { server: account.server, user: auth.user, pass: auth.pass };
	const download = async (session: OwaSession): Promise<Buffer> => {
		const url = `https://${session.server}/owa/service.svc/s/GetFileAttachment?id=${encodeURIComponent(attachmentId)}&isImagePreview=False`;
		const response = await safeFetch(url, {
			method: 'GET',
			headers: {
				'X-OWA-CANARY': session.canary,
				Cookie: cookieHeader(session.cookies)
			}
		});
		mergeCookies(session.cookies, response.headers);
		const refreshedCanary = canaryOf(session.cookies);
		if (refreshedCanary) session.canary = refreshedCanary;
		if (response.status === 401 || response.status === 440 || isLogonRedirect(response)) {
			throw new OwaSessionExpiredError();
		}
		if (!response.ok) {
			throw new MailError(`Exchange OWA answered with HTTP ${response.status}.`, 502);
		}
		return Buffer.from(await response.arrayBuffer());
	};
	const session = await getSession(account.id, target);
	try {
		return await download(session);
	} catch (error) {
		if (!(error instanceof OwaSessionExpiredError)) throw error;
		if (sessions.get(account.id) === session) sessions.delete(account.id);
		const fresh = await getSession(account.id, target);
		return await download(fresh);
	}
}
