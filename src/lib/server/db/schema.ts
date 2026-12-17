import {
	boolean,
	index,
	integer,
	pgEnum,
	pgTable,
	primaryKey,
	text,
	timestamp,
	unique
} from 'drizzle-orm/pg-core';
import { oauthClient, user } from './auth-schema';
import {
	ACCOUNT_COLORS,
	ACCESS_LEVELS,
	INVITATION_RESPONSES,
	PROVIDERS,
	REPLY_STYLES
} from '../../mail-types';

export * from './auth-schema';

export const providerEnum = pgEnum('mail_provider', PROVIDERS);
export const accountColorEnum = pgEnum('account_color', ACCOUNT_COLORS);
export const replyStyleEnum = pgEnum('reply_style', REPLY_STYLES);
export const accessLevelEnum = pgEnum('mcp_access_level', ACCESS_LEVELS);
export const invitationResponseEnum = pgEnum('invitation_response_kind', INVITATION_RESPONSES);

/** A connected mailbox. `secret` holds the encrypted password (IMAP/SMTP) or OAuth refresh token. */
export const mailAccount = pgTable(
	'mail_account',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => crypto.randomUUID()),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		provider: providerEnum('provider').notNull(),
		email: text('email').notNull(),
		displayName: text('display_name').notNull(),
		label: text('label').notNull(),
		color: accountColorEnum('color').notNull(),
		signature: text('signature'),
		/** A `MailFont` key; null sends mail without a font. */
		font: text('font'),
		replyStyle: replyStyleEnum('reply_style').notNull().default('standard'),
		sortOrder: integer('sort_order').notNull().default(0),
		secret: text('secret').notNull(),
		/** Exchange only: the EWS/OWA host, e.g. `webmail.example.org`. */
		server: text('server'),
		/** Exchange only: the sign-in name when it is not the address, e.g. `DOMAIN\user`. */
		username: text('username'),
		/** Exchange only: `'ews'` (default) or `'owa'` (Outlook on the web JSON API). */
		exchangeTransport: text('exchange_transport'),
		lastError: text('last_error'),
		createdAt: timestamp('created_at').defaultNow().notNull(),
		updatedAt: timestamp('updated_at')
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull()
	},
	(table) => [unique('mail_account_user_email_uq').on(table.userId, table.email)]
);

/**
 * Which mail accounts an MCP client may use, at which level, and within which limits. Chosen on the
 * consent screen.
 */
export const mcpAccountAccess = pgTable(
	'mcp_account_access',
	{
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		clientId: text('client_id')
			.notNull()
			.references(() => oauthClient.clientId, { onDelete: 'cascade' }),
		accountId: text('account_id')
			.notNull()
			.references(() => mailAccount.id, { onDelete: 'cascade' }),
		level: accessLevelEnum('level').notNull(),
		/** Only messages received within this many days; null for any age. */
		maxAgeDays: integer('max_age_days'),
		allowAttachments: boolean('allow_attachments').notNull().default(true),
		updatedAt: timestamp('updated_at')
			.defaultNow()
			.$onUpdate(() => new Date())
			.notNull()
	},
	(table) => [
		primaryKey({ columns: [table.clientId, table.accountId] }),
		index('mcp_account_access_user_client_idx').on(table.userId, table.clientId)
	]
);

/**
 * Short MCP message refs. AI clients get these instead of the long provider locators
 * (`message-ref.ts`), and they stay valid when a message moves: moves through the MCP tools
 * update `locator`, and a message moved elsewhere is found again by its Message-ID header.
 * Only identifiers are stored, never mail content.
 */
export const mcpMessageRef = pgTable(
	'mcp_message_ref',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		accountId: text('account_id')
			.notNull()
			.references(() => mailAccount.id, { onDelete: 'cascade' }),
		/** The message's current ref from `encodeMessageRef`. */
		locator: text('locator').notNull(),
		messageId: text('message_id'),
		createdAt: timestamp('created_at').defaultNow().notNull()
	},
	(table) => [unique('mcp_message_ref_locator_uq').on(table.userId, table.locator)]
);

/**
 * Short MCP event refs for Exchange calendar items, kept apart from message refs: events have no
 * folder path or Message-ID to follow. Only identifiers are stored, never calendar content.
 */
export const mcpEventRef = pgTable(
	'mcp_event_ref',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		accountId: text('account_id')
			.notNull()
			.references(() => mailAccount.id, { onDelete: 'cascade' }),
		/** The EWS item ID; for recurring meetings, the occurrence's ID from the calendar view. */
		itemId: text('item_id').notNull(),
		createdAt: timestamp('created_at').defaultNow().notNull()
	},
	(table) => [unique('mcp_event_ref_item_uq').on(table.userId, table.accountId, table.itemId)]
);

/**
 * The user's answers to invitations, by iCalendar UID: the invitation's own calendar part keeps
 * asking for an answer. Holds identifiers and the answer only, never mail content.
 */
export const invitationResponse = pgTable(
	'invitation_response',
	{
		accountId: text('account_id')
			.notNull()
			.references(() => mailAccount.id, { onDelete: 'cascade' }),
		uid: text('uid').notNull(),
		/** The SEQUENCE of the invitation answered; a later update from the organizer asks again. */
		sequence: integer('sequence').notNull(),
		response: invitationResponseEnum('response').notNull(),
		respondedAt: timestamp('responded_at').defaultNow().notNull()
	},
	(table) => [primaryKey({ columns: [table.accountId, table.uid] })]
);

/**
 * The newest version of each meeting the user changed or canceled from this app over SMTP, by
 * iCalendar UID, so a change made from an older invitation continues from it. Holds identifiers
 * only, never mail content.
 */
export const sentMeeting = pgTable(
	'sent_meeting',
	{
		accountId: text('account_id')
			.notNull()
			.references(() => mailAccount.id, { onDelete: 'cascade' }),
		uid: text('uid').notNull(),
		sequence: integer('sequence').notNull(),
		/** The Message-ID of that version's copy in Sent. */
		messageId: text('message_id').notNull(),
		canceled: boolean('canceled').notNull(),
		sentAt: timestamp('sent_at').defaultNow().notNull()
	},
	(table) => [primaryKey({ columns: [table.accountId, table.uid] })]
);
