import { DrizzleQueryError } from 'drizzle-orm/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MailAuthError, MailError } from './errors';
import type { MailAccount } from './types';

const state = vi.hoisted(() => ({
	account: null as MailAccount | null,
	updates: [] as Partial<MailAccount>[],
	insertError: null as unknown,
	ewsError: null as unknown,
	imapError: null as unknown,
	smtpError: null as unknown
}));

const ewsTestConnection = vi.hoisted(() =>
	vi.fn(async () => {
		if (state.ewsError) throw state.ewsError;
	})
);
const invalidateFolders = vi.hoisted(() => vi.fn());
const forgetResolvedAddresses = vi.hoisted(() => vi.fn());
const forgetOwaSession = vi.hoisted(() => vi.fn());
const dropClient = vi.hoisted(() => vi.fn());
const createImapClient = vi.hoisted(() =>
	vi.fn(() => ({
		connect: vi.fn(async () => {
			if (state.imapError) throw state.imapError;
		}),
		logout: vi.fn(async () => {}),
		close: vi.fn()
	}))
);
const createSmtpTransport = vi.hoisted(() =>
	vi.fn(() => ({
		verify: vi.fn(async () => {
			if (state.smtpError) throw state.smtpError;
		}),
		close: vi.fn()
	}))
);

vi.mock('../db', () => ({
	db: {
		select: () => ({
			from: () => ({
				where: () =>
					Object.assign(Promise.resolve(state.account ? [state.account] : []), {
						orderBy: async () => (state.account ? [state.account] : [])
					})
			})
		}),
		insert: () => ({
			values: () => ({
				returning: async () => {
					throw state.insertError;
				}
			})
		}),
		update: () => ({
			set: (values: Partial<MailAccount>) => ({
				where: async () => {
					state.updates.push(values);
				}
			})
		})
	}
}));
vi.mock('./credentials', () => ({
	cacheAccessToken: vi.fn(),
	forgetAccessToken: vi.fn(),
	openSecret: (account: Pick<MailAccount, 'secret'>) => `plain:${account.secret}`,
	sealSecret: (secret: string) => `sealed:${secret}`
}));
vi.mock('./ews/client', () => ({
	testConnection: ewsTestConnection
}));
vi.mock('./ews/messages', () => ({
	forgetResolvedAddresses
}));
vi.mock('./ews/owa', () => ({
	forgetOwaSession
}));
vi.mock('./folders', () => ({
	invalidateFolders
}));
vi.mock('./imap', () => ({
	createImapClient,
	dropClient
}));
vi.mock('./smtp', () => ({
	createSmtpTransport
}));

import {
	createPasswordAccount,
	EXCHANGE_SERVER_PATTERN,
	toAccountDetails,
	updateAccountConnection
} from './accounts';

function makeAccount(overrides: Partial<MailAccount> = {}): MailAccount {
	return {
		id: 'acc-1',
		userId: 'user-1',
		provider: 'exchange',
		email: 'alice@company.org',
		displayName: 'Alice',
		label: 'Work',
		color: 'blue',
		signature: null,
		font: null,
		replyStyle: 'standard',
		sortOrder: 0,
		secret: 'encrypted-old-pass',
		server: 'webmail.company.org',
		username: 'CORP\\alice',
		exchangeTransport: null,
		lastError: 'alice@company.org: sign-in rejected.',
		createdAt: new Date(),
		updatedAt: new Date(),
		...overrides
	};
}

describe('createPasswordAccount', () => {
	it('says when the address is already connected', async () => {
		const duplicate = Object.assign(new Error('duplicate key value'), { code: '23505' });
		state.insertError = new DrizzleQueryError('insert into "mail_account"', [], duplicate);
		await expect(
			createPasswordAccount('user-1', {
				provider: 'purelymail',
				email: 'alice@company.org',
				password: 'secret',
				displayName: 'Alice'
			})
		).rejects.toMatchObject({
			message: 'alice@company.org is already connected.',
			status: 409
		});
	});
});

describe('EXCHANGE_SERVER_PATTERN', () => {
	it('accepts host names with optional ports and rejects URLs or paths', () => {
		expect(EXCHANGE_SERVER_PATTERN.test('webmail.company.org')).toBe(true);
		expect(EXCHANGE_SERVER_PATTERN.test('mail.sub-1.example.org:444')).toBe(true);
		expect(EXCHANGE_SERVER_PATTERN.test('https://webmail.company.org')).toBe(false);
		expect(EXCHANGE_SERVER_PATTERN.test('webmail.company.org/EWS/Exchange.asmx')).toBe(false);
		expect(EXCHANGE_SERVER_PATTERN.test('')).toBe(false);
	});
});

describe('toAccountDetails', () => {
	it('maps Exchange accounts with resolved EWS or OWA endpoint and never includes secret', () => {
		const withUser = toAccountDetails(makeAccount());
		expect(withUser.connection).toEqual({
			protocol: 'exchange',
			transport: 'ews',
			server: 'webmail.company.org',
			endpoint: 'https://webmail.company.org/EWS/Exchange.asmx',
			username: 'CORP\\alice'
		});
		expect('secret' in withUser).toBe(false);

		const withoutUser = toAccountDetails(makeAccount({ username: null }));
		expect(withoutUser.connection).toEqual({
			protocol: 'exchange',
			transport: 'ews',
			server: 'webmail.company.org',
			endpoint: 'https://webmail.company.org/EWS/Exchange.asmx',
			username: null
		});

		const owa = toAccountDetails(makeAccount({ exchangeTransport: 'owa' }));
		expect(owa.connection).toEqual({
			protocol: 'exchange',
			transport: 'owa',
			server: 'webmail.company.org',
			endpoint: 'https://webmail.company.org/owa/service.svc',
			username: 'CORP\\alice'
		});
	});

	it('maps Gmail, Purelymail, and Microsoft 365 accounts with provider IMAP/SMTP settings', () => {
		const gmail = toAccountDetails(
			makeAccount({ provider: 'gmail', email: 'alice@gmail.com', server: null, username: null })
		);
		expect(gmail.connection).toEqual({
			protocol: 'imap',
			imap: { host: 'imap.gmail.com', port: 993, secure: true },
			smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
			username: 'alice@gmail.com',
			auth: 'app-password'
		});
		expect('secret' in gmail).toBe(false);

		const purelymail = toAccountDetails(
			makeAccount({
				provider: 'purelymail',
				email: 'alice@example.net',
				server: null,
				username: null
			})
		);
		expect(purelymail.connection).toEqual({
			protocol: 'imap',
			imap: { host: 'imap.purelymail.com', port: 993, secure: true },
			smtp: { host: 'smtp.purelymail.com', port: 465, secure: true },
			username: 'alice@example.net',
			auth: 'password'
		});

		const microsoft = toAccountDetails(
			makeAccount({ provider: 'microsoft', email: 'alice@uni.edu', server: null, username: null })
		);
		expect(microsoft.connection).toEqual({
			protocol: 'imap',
			imap: { host: 'outlook.office365.com', port: 993, secure: true },
			smtp: { host: 'smtp.office365.com', port: 587, secure: false },
			username: 'alice@uni.edu',
			auth: 'oauth'
		});
	});
});

describe('updateAccountConnection', () => {
	beforeEach(() => {
		state.account = makeAccount();
		state.updates = [];
		state.ewsError = null;
		state.imapError = null;
		state.smtpError = null;
		vi.clearAllMocks();
	});

	it('updates Exchange server and username using the stored password and invalidates EWS caches', async () => {
		await updateAccountConnection('user-1', 'acc-1', {
			exchange: { server: 'ews.new-company.org', username: 'NEWCORP\\alice', transport: 'ews' }
		});
		expect(ewsTestConnection).toHaveBeenCalledWith({
			server: 'ews.new-company.org',
			user: 'NEWCORP\\alice',
			pass: 'plain:encrypted-old-pass',
			transport: 'ews'
		});
		expect(state.updates).toEqual([
			{
				server: 'ews.new-company.org',
				username: 'NEWCORP\\alice',
				exchangeTransport: 'ews',
				lastError: null
			}
		]);
		expect(forgetOwaSession).toHaveBeenCalledWith('acc-1');
		expect(invalidateFolders).toHaveBeenCalledWith('acc-1');
		expect(forgetResolvedAddresses).toHaveBeenCalledWith('acc-1');
	});

	it('clears Exchange username to null and tests sign-in with the account email', async () => {
		await updateAccountConnection('user-1', 'acc-1', {
			exchange: { server: 'webmail.company.org', username: null }
		});
		expect(ewsTestConnection).toHaveBeenCalledWith({
			server: 'webmail.company.org',
			user: 'alice@company.org',
			pass: 'plain:encrypted-old-pass',
			transport: 'ews'
		});
		expect(state.updates).toEqual([
			{
				server: 'webmail.company.org',
				username: null,
				exchangeTransport: 'ews',
				lastError: null
			}
		]);
		expect(forgetOwaSession).toHaveBeenCalledWith('acc-1');
		expect(invalidateFolders).toHaveBeenCalledWith('acc-1');
		expect(forgetResolvedAddresses).toHaveBeenCalledWith('acc-1');
	});

	it('switches Exchange transport to OWA, drops the OWA session, and invalidates caches', async () => {
		await updateAccountConnection('user-1', 'acc-1', {
			exchange: { server: 'webmail.company.org', username: 'CORP\\alice', transport: 'owa' }
		});
		expect(ewsTestConnection).toHaveBeenCalledWith({
			server: 'webmail.company.org',
			user: 'CORP\\alice',
			pass: 'plain:encrypted-old-pass',
			transport: 'owa'
		});
		expect(state.updates).toEqual([
			{
				server: 'webmail.company.org',
				username: 'CORP\\alice',
				exchangeTransport: 'owa',
				lastError: null
			}
		]);
		expect(forgetOwaSession).toHaveBeenCalledWith('acc-1');
		expect(invalidateFolders).toHaveBeenCalledWith('acc-1');
		expect(forgetResolvedAddresses).toHaveBeenCalledWith('acc-1');
	});

	it('updates Exchange password without invalidating caches when server, username, and transport are unchanged', async () => {
		await updateAccountConnection('user-1', 'acc-1', {
			password: 'new-password',
			exchange: { server: 'webmail.company.org', username: 'CORP\\alice', transport: 'ews' }
		});
		expect(ewsTestConnection).toHaveBeenCalledWith({
			server: 'webmail.company.org',
			user: 'CORP\\alice',
			pass: 'new-password',
			transport: 'ews'
		});
		expect(state.updates).toEqual([
			{
				server: 'webmail.company.org',
				username: 'CORP\\alice',
				exchangeTransport: 'ews',
				secret: 'sealed:new-password',
				lastError: null
			}
		]);
		expect(forgetOwaSession).toHaveBeenCalledWith('acc-1');
		expect(invalidateFolders).not.toHaveBeenCalled();
		expect(forgetResolvedAddresses).not.toHaveBeenCalled();
	});

	it('does not update DB or caches when the Exchange connection test fails', async () => {
		state.ewsError = new MailAuthError('Exchange sign-in was rejected.');
		await expect(
			updateAccountConnection('user-1', 'acc-1', {
				exchange: { server: 'bad.company.org', username: 'CORP\\alice' }
			})
		).rejects.toThrow(MailAuthError);
		expect(state.updates).toEqual([]);
		expect(forgetOwaSession).not.toHaveBeenCalled();
		expect(invalidateFolders).not.toHaveBeenCalled();
		expect(forgetResolvedAddresses).not.toHaveBeenCalled();
	});

	it('tests and updates password for IMAP accounts and drops the pooled client', async () => {
		state.account = makeAccount({
			provider: 'gmail',
			email: 'alice@gmail.com',
			server: null,
			username: null
		});
		await updateAccountConnection('user-1', 'acc-1', { password: 'app-password-123' });
		expect(createImapClient).toHaveBeenCalledWith('gmail', {
			user: 'alice@gmail.com',
			pass: 'app-password-123'
		});
		expect(createSmtpTransport).toHaveBeenCalledWith('gmail', {
			user: 'alice@gmail.com',
			pass: 'app-password-123'
		});
		expect(state.updates).toEqual([{ secret: 'sealed:app-password-123', lastError: null }]);
		expect(dropClient).toHaveBeenCalledWith('acc-1');
	});

	it('rejects empty passwords on IMAP accounts and rejects Microsoft accounts', async () => {
		state.account = makeAccount({ provider: 'purelymail', server: null, username: null });
		await expect(updateAccountConnection('user-1', 'acc-1', {})).rejects.toThrow(MailError);

		state.account = makeAccount({ provider: 'microsoft', server: null, username: null });
		await expect(
			updateAccountConnection('user-1', 'acc-1', { password: 'ignored' })
		).rejects.toThrow(MailError);
		expect(state.updates).toEqual([]);
	});
});
