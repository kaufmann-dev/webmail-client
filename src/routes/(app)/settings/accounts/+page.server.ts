import { fail } from '@sveltejs/kit';
import { z } from 'zod';
import { isMailFont } from '#lib/html.js';
import { ACCOUNT_COLORS, EXCHANGE_TRANSPORTS, REPLY_STYLES } from '#lib/mail-types.js';
import {
	deleteAccount,
	EXCHANGE_SERVER_PATTERN,
	listAccounts,
	moveAccount,
	toAccountDetails,
	updateAccount,
	updateAccountConnection
} from '#lib/server/mail/accounts.js';
import { MailError } from '#lib/server/mail/errors.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => ({
	accounts: (await listAccounts(locals.user.id)).map(toAccountDetails)
});

const updateSchema = z.object({
	id: z.string().min(1),
	label: z.string().max(100),
	displayName: z.string().max(200),
	color: z.enum(ACCOUNT_COLORS),
	// HTML; small embedded images arrive as data URIs.
	signature: z.string().max(2_000_000),
	// Empty sends mail without a font.
	font: z.string().refine((value) => value === '' || isMailFont(value)),
	replyStyle: z.enum(REPLY_STYLES)
});

const connectionSchema = z.discriminatedUnion('provider', [
	z.object({
		id: z.string().min(1),
		provider: z.enum(['gmail', 'purelymail']),
		password: z.string().min(1).max(500)
	}),
	z.object({
		id: z.string().min(1),
		provider: z.literal('exchange'),
		transport: z.enum(EXCHANGE_TRANSPORTS).default('ews'),
		server: z.string().trim().toLowerCase().max(255).regex(EXCHANGE_SERVER_PATTERN),
		username: z.string().trim().max(200).default(''),
		password: z.string().max(500).default('')
	})
]);

async function guard(id: string, section: 'general' | 'connection', fn: () => Promise<void>) {
	try {
		await fn();
		return { ok: id, section };
	} catch (error) {
		if (error instanceof MailError) {
			return fail(error.status, { id, section, error: error.message });
		}
		throw error;
	}
}

export const actions: Actions = {
	update: async ({ request, locals }) => {
		const form = Object.fromEntries(await request.formData());
		const parsed = updateSchema.safeParse(form);
		if (!parsed.success) {
			return fail(400, {
				id: String(form.id ?? ''),
				section: 'general' as const,
				error: 'Check the highlighted fields.'
			});
		}
		const { id, font, ...fields } = parsed.data;
		return guard(id, 'general', () =>
			updateAccount(locals.user.id, id, {
				...fields,
				font: font && isMailFont(font) ? font : null
			})
		);
	},
	updateConnection: async ({ request, locals }) => {
		const form = Object.fromEntries(await request.formData());
		const parsed = connectionSchema.safeParse(form);
		if (!parsed.success) {
			const error =
				String(form.provider ?? '') === 'exchange'
					? 'Enter a valid server host name (for example webmail.example.org).'
					: 'Enter a new password.';
			return fail(400, {
				id: String(form.id ?? ''),
				section: 'connection' as const,
				error
			});
		}
		const input = parsed.data;
		return guard(input.id, 'connection', () =>
			updateAccountConnection(locals.user.id, input.id, {
				password: input.password || undefined,
				exchange:
					input.provider === 'exchange'
						? {
								server: input.server,
								username: input.username || null,
								transport: input.transport
							}
						: undefined
			})
		);
	},
	delete: async ({ request, locals }) => {
		const id = String((await request.formData()).get('id') ?? '');
		return guard(id, 'general', () => deleteAccount(locals.user.id, id));
	},
	move: async ({ request, locals }) => {
		const form = await request.formData();
		const id = String(form.get('id') ?? '');
		return guard(id, 'general', () =>
			moveAccount(locals.user.id, id, form.get('direction') === 'up' ? -1 : 1)
		);
	}
};
