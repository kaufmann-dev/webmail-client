import { isUtf8 } from 'node:buffer';
import { error } from '@sveltejs/kit';
import { viewType } from '#lib/attachment-view.js';
import { MailError } from '#lib/server/mail/errors.js';
import { InvalidMessageRefError } from '#lib/server/mail/message-ref.js';
import { getAttachment, resolveRef } from '#lib/server/mail/messages.js';
import type { RequestHandler } from './$types';

/**
 * Shows an attachment in the browser, or downloads it when `viewType` does not allow showing it, so
 * attachment HTML cannot run in the app origin. Links with `download` save shown types too.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
	try {
		const { account, locator } = await resolveRef(locals.user.id, params.ref);
		const file = await getAttachment(account, locator, params.part);
		const type = viewType(file.filename, file.contentType);
		const headers = new Headers({
			'content-type': type ?? 'application/octet-stream',
			'content-disposition': `${type ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
			'content-length': String(file.content.length),
			'x-content-type-options': 'nosniff',
			'cache-control': 'private, no-store'
		});
		if (type === 'text/plain') {
			// Text in another encoding is most likely Western European.
			const charset = isUtf8(file.content) ? 'utf-8' : 'windows-1252';
			headers.set('content-type', `text/plain; charset=${charset}`);
		}
		// Chrome's PDF viewer does not work in a sandbox.
		if (type && type !== 'application/pdf') {
			headers.set(
				'content-security-policy',
				"default-src 'none'; style-src 'unsafe-inline'; sandbox"
			);
		}
		return new Response(new Uint8Array(file.content), { headers });
	} catch (e) {
		if (e instanceof MailError) error(e.status, e.message);
		if (e instanceof InvalidMessageRefError) error(400, e.message);
		throw e;
	}
};
