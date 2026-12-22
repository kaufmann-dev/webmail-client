import { and, asc, eq } from 'drizzle-orm';
import { isMailFont, type MailFont } from '../../html';
import { db } from '../db';
import { mailAccount } from '../db/schema';
import {
	ACCOUNT_COLORS,
	type AccountColor,
	type AccountConnection,
	type AccountDetails,
	type AccountSummary,
	type ExchangeTransport,
	type Provider,
	type ReplyStyle
} from '../../mail-types';
import {
	cacheAccessToken,
	forgetAccessToken,
	openSecret,
	sealSecret,
	type MailAuth
} from './credentials';
import { errorMessage, MailAuthError, MailError } from './errors';
import * as ews from './ews/client';
import { forgetResolvedAddresses } from './ews/messages';
import { forgetOwaSession } from './ews/owa';
import { invalidateFolders } from './folders';
import { signatureOrNull } from './html-body';
import { createImapClient, dropClient } from './imap';
import { PROVIDER_CONFIG, type ImapProvider } from './providers';
import { createSmtpTransport } from './smtp';
import type { MailAccount } from './types';

/** Exchange server host name, optionally with a port, without scheme or path. */
export const EXCHANGE_SERVER_PATTERN = /^[a-z0-9.-]+(:\d{1,5})?$/;

export function toSummary(account: MailAccount): AccountSummary {
	return {
		id: account.id,
		provider: account.provider,
		email: account.email,
		displayName: account.displayName,
		label: account.label,
		color: account.color,
		signature: account.signature,
		font: account.font && isMailFont(account.font) ? account.font : null,
		replyStyle: account.replyStyle,
		lastError: account.lastError
	};
}

export function exchangeTransportOf(
	account: Pick<MailAccount, 'exchangeTransport'>
): ExchangeTransport {
	return account.exchangeTransport === 'owa' ? 'owa' : 'ews';
}

function connectionDetails(account: MailAccount): AccountConnection {
	if (account.provider === 'exchange') {
		const transport = exchangeTransportOf(account);
		const server = account.server ?? '';
		return {
			protocol: 'exchange',
			transport,
			server,
			endpoint: server
				? transport === 'owa'
					? `https://${server}/owa/service.svc`
					: `https://${server}/EWS/Exchange.asmx`
				: '',
			username: account.username
		};
	}
	const config = PROVIDER_CONFIG[account.provider];
	return {
		protocol: 'imap',
		imap: config.imap,
		smtp: config.smtp,
		username: account.email,
		auth:
			account.provider === 'microsoft'
				? 'oauth'
				: account.provider === 'gmail'
					? 'app-password'
					: 'password'
	};
}

export function toAccountDetails(account: MailAccount): AccountDetails {
	return {
		...toSummary(account),
		connection: connectionDetails(account)
	};
}

export function listAccounts(userId: string): Promise<MailAccount[]> {
	return db
		.select()
		.from(mailAccount)
		.where(eq(mailAccount.userId, userId))
		.orderBy(asc(mailAccount.sortOrder), asc(mailAccount.createdAt));
}

export async function getAccount(userId: string, accountId: string): Promise<MailAccount> {
	const [account] = await db
		.select()
		.from(mailAccount)
		.where(and(eq(mailAccount.userId, userId), eq(mailAccount.id, accountId)));
	if (!account) throw new MailError('Mail account not found.', 404);
	return account;
}

/** Logs in over IMAP and verifies SMTP, so broken credentials are never saved. */
async function testImapConnection(provider: ImapProvider, auth: MailAuth): Promise<void> {
	const imap = createImapClient(provider, auth);
	try {
		await imap.connect();
		await imap.logout();
	} catch (error) {
		imap.close();
		const failed = (error as { authenticationFailed?: boolean }).authenticationFailed;
		const rejected =
			provider === 'microsoft'
				? 'IMAP sign-in was rejected. Check that the address belongs to the Microsoft account you signed in with and that IMAP is enabled for the mailbox.'
				: 'IMAP sign-in was rejected. Check the address and password (Gmail needs an app password).';
		throw new MailAuthError(
			failed ? rejected : `Cannot connect to the IMAP server: ${errorMessage(error)}`
		);
	}
	const smtp = createSmtpTransport(provider, auth);
	try {
		await smtp.verify();
	} catch (error) {
		throw new MailAuthError(`SMTP sign-in failed: ${errorMessage(error)}`);
	} finally {
		smtp.close();
	}
}

/** Exchange only: where, how, and as whom to sign in. */
export interface ExchangeSettings {
	server: string;
	username: string | null;
	transport?: ExchangeTransport;
}

/** Signs in with the given credentials (Exchange EWS/OWA for Exchange, else IMAP and SMTP). */
export async function testConnection(
	provider: Provider,
	auth: MailAuth,
	exchange?: ExchangeSettings
): Promise<void> {
	if (provider !== 'exchange') return testImapConnection(provider, auth);
	if (!exchange || !('pass' in auth)) throw new MailError('Enter the Exchange server.', 400);
	await ews.testConnection({
		server: exchange.server,
		user: exchange.username ?? auth.user,
		pass: auth.pass,
		transport: exchange.transport ?? 'ews'
	});
}

async function nextPlacement(userId: string): Promise<{ sortOrder: number; color: AccountColor }> {
	const existing = await listAccounts(userId);
	const used = new Set(existing.map((a) => a.color));
	return {
		sortOrder: existing.reduce((max, a) => Math.max(max, a.sortOrder + 1), 0),
		color:
			ACCOUNT_COLORS.find((c) => !used.has(c)) ??
			ACCOUNT_COLORS[existing.length % ACCOUNT_COLORS.length]
	};
}

export async function createPasswordAccount(
	userId: string,
	input: {
		provider: Exclude<Provider, 'microsoft'>;
		email: string;
		password: string;
		displayName: string;
		/** Required for Exchange. */
		exchange?: ExchangeSettings;
	}
): Promise<MailAccount> {
	const email = input.email.trim();
	const exchange = input.provider === 'exchange' ? input.exchange : undefined;
	await testConnection(input.provider, { user: email, pass: input.password }, exchange);
	const placement = await nextPlacement(userId);
	try {
		const [account] = await db
			.insert(mailAccount)
			.values({
				userId,
				provider: input.provider,
				email,
				displayName: input.displayName.trim() || email,
				label: email,
				secret: sealSecret(input.password),
				server: exchange?.server ?? null,
				username: exchange?.username ?? null,
				exchangeTransport: exchange ? (exchange.transport ?? 'ews') : null,
				...placement
			})
			.returning();
		return account;
	} catch (error) {
		// Drizzle wraps the database error; 23505 is a unique violation.
		if (((error as Error).cause as { code?: string } | undefined)?.code === '23505') {
			throw new MailError(`${email} is already connected.`, 409);
		}
		throw error;
	}
}

/** Creates or reconnects a Microsoft 365 account after a successful OAuth sign-in. */
export async function upsertMicrosoftAccount(
	userId: string,
	email: string,
	tokens: { accessToken: string; refreshToken: string; expiresAt: number }
): Promise<MailAccount> {
	await testConnection('microsoft', { user: email, accessToken: tokens.accessToken });
	const secret = sealSecret(tokens.refreshToken);
	const [existing] = await db
		.select()
		.from(mailAccount)
		.where(and(eq(mailAccount.userId, userId), eq(mailAccount.email, email)));
	let account: MailAccount;
	if (existing) {
		if (existing.provider !== 'microsoft') {
			throw new MailError(`${email} is already connected as a different account type.`, 409);
		}
		[account] = await db
			.update(mailAccount)
			.set({ secret, lastError: null })
			.where(eq(mailAccount.id, existing.id))
			.returning();
		dropClient(account.id);
	} else {
		const placement = await nextPlacement(userId);
		[account] = await db
			.insert(mailAccount)
			.values({
				userId,
				provider: 'microsoft',
				email,
				displayName: email,
				label: email,
				secret,
				...placement
			})
			.returning();
	}
	cacheAccessToken(account.id, tokens.accessToken, tokens.expiresAt);
	return account;
}

export async function updateAccount(
	userId: string,
	accountId: string,
	input: {
		label: string;
		displayName: string;
		color: AccountColor;
		signature: string;
		font: MailFont | null;
		replyStyle: ReplyStyle;
	}
): Promise<void> {
	const account = await getAccount(userId, accountId);
	await db
		.update(mailAccount)
		.set({
			label: input.label.trim() || account.email,
			displayName: input.displayName.trim() || account.email,
			color: input.color,
			signature: signatureOrNull(input.signature),
			font: input.font,
			replyStyle: input.replyStyle
		})
		.where(eq(mailAccount.id, account.id));
}

export async function updateAccountConnection(
	userId: string,
	accountId: string,
	input: {
		password?: string;
		exchange?: ExchangeSettings;
	}
): Promise<void> {
	const account = await getAccount(userId, accountId);
	if (account.provider === 'microsoft') {
		throw new MailError('Microsoft accounts reconnect through Microsoft sign-in.', 400);
	}
	if (account.provider === 'exchange') {
		const server = input.exchange?.server ?? account.server;
		if (!server) throw new MailError('Enter the Exchange server.', 400);
		const username = input.exchange ? input.exchange.username : account.username;
		const transport = input.exchange?.transport ?? exchangeTransportOf(account);
		const password = input.password || openSecret(account);
		await testConnection(
			'exchange',
			{ user: account.email, pass: password },
			{ server, username, transport }
		);
		const changes: Partial<MailAccount> = {
			server,
			username,
			exchangeTransport: transport,
			lastError: null
		};
		if (input.password) changes.secret = sealSecret(input.password);
		await db.update(mailAccount).set(changes).where(eq(mailAccount.id, account.id));
		forgetOwaSession(account.id);
		if (
			server !== account.server ||
			username !== account.username ||
			transport !== exchangeTransportOf(account)
		) {
			invalidateFolders(account.id);
			forgetResolvedAddresses(account.id);
		}
		return;
	}
	if (!input.password) throw new MailError('Enter a new password.', 400);
	await testConnection(account.provider, { user: account.email, pass: input.password });
	await db
		.update(mailAccount)
		.set({ secret: sealSecret(input.password), lastError: null })
		.where(eq(mailAccount.id, account.id));
	dropClient(account.id);
}

export async function deleteAccount(userId: string, accountId: string): Promise<void> {
	const account = await getAccount(userId, accountId);
	await db.delete(mailAccount).where(eq(mailAccount.id, account.id));
	dropClient(account.id);
	forgetAccessToken(account.id);
	forgetOwaSession(account.id);
	invalidateFolders(account.id);
	forgetResolvedAddresses(account.id);
}

/** Swaps an account with its neighbour in the sidebar order. */
export async function moveAccount(userId: string, accountId: string, direction: -1 | 1) {
	const accounts = await listAccounts(userId);
	const index = accounts.findIndex((a) => a.id === accountId);
	const other = accounts[index + direction];
	if (index < 0 || !other) return;
	await db.transaction(async (tx) => {
		const ordered = accounts.map((a, i) => ({ id: a.id, sortOrder: i }));
		[ordered[index].sortOrder, ordered[index + direction].sortOrder] = [index + direction, index];
		for (const row of ordered) {
			await tx
				.update(mailAccount)
				.set({ sortOrder: row.sortOrder })
				.where(eq(mailAccount.id, row.id));
		}
	});
}
