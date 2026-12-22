import { afterEach, expect, it, vi } from 'vitest';
import type { MailAccount } from '../types';

vi.mock('../credentials', () => ({
	mailAuth: vi.fn(async () => ({ user: 'alice', pass: 'secret' }))
}));
vi.mock('../account-status', () => ({
	clearAccountError: vi.fn(async () => {}),
	recordAccountError: vi.fn(async () => {})
}));

import { readMessage } from './messages';

const account = {
	id: 'acc',
	provider: 'exchange',
	email: 'alice@company.org',
	server: 'webmail.company.org',
	exchangeTransport: 'ews'
} as MailAccount;

const file = (id: string, cid: string) =>
	`<t:FileAttachment><t:AttachmentId Id="${id}"/><t:Name>${id}.png</t:Name>` +
	`<t:ContentType>image/png</t:ContentType><t:ContentId>${cid}</t:ContentId><t:Size>3</t:Size></t:FileAttachment>`;

const response = (operation: string, messages: string) =>
	'<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"' +
	' xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages"' +
	' xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"><s:Body>' +
	`<m:${operation}Response><m:ResponseMessages>${messages}</m:ResponseMessages></m:${operation}Response>` +
	'</s:Body></s:Envelope>';

afterEach(() => vi.unstubAllGlobals());

it('embeds images whose content IDs start alike', async () => {
	const html = '&lt;img src="cid:image1"&gt;&lt;img src="cid:image10"&gt;';
	const item = response(
		'GetItem',
		'<m:GetItemResponseMessage ResponseClass="Success"><m:ResponseCode>NoError</m:ResponseCode><m:Items>' +
			`<t:Message><t:ItemId Id="item"/><t:Body BodyType="HTML">${html}</t:Body><t:Attachments>` +
			file('one', 'image1') +
			file('ten', 'image10') +
			file('plan', 'image') +
			'</t:Attachments></t:Message></m:Items></m:GetItemResponseMessage>'
	);
	const contents = response(
		'GetAttachment',
		['AAAA', 'BBBB']
			.map(
				(content) =>
					'<m:GetAttachmentResponseMessage ResponseClass="Success"><m:ResponseCode>NoError</m:ResponseCode>' +
					`<m:Attachments><t:FileAttachment><t:Content>${content}</t:Content></t:FileAttachment></m:Attachments>` +
					'</m:GetAttachmentResponseMessage>'
			)
			.join('')
	);
	vi.stubGlobal(
		'fetch',
		vi.fn(async (_: unknown, init: RequestInit) =>
			String(init.body).includes('GetAttachment') ? new Response(contents) : new Response(item)
		)
	);
	const { detail } = await readMessage(account, {
		kind: 'ews',
		accountId: 'acc',
		path: 'Inbox',
		itemId: 'item'
	});
	expect(detail.html).toContain('src="data:image/png;base64,AAAA"');
	expect(detail.html).toContain('src="data:image/png;base64,BBBB"');
	expect(detail.attachments.map((a) => a.filename)).toEqual(['plan.png']);
});
