import { describe, expect, it } from 'vitest';
import {
	baseSubject,
	composeBody,
	forwardSubject,
	forwardedBlock,
	looksLikeReplySubject,
	quoteOriginal,
	replyRecipients,
	replyReferences,
	replySubject,
	type OriginalMessage
} from './threading';

const alice = { name: 'Alice', address: 'alice@example.com' };
const bob = { name: 'Bob', address: 'bob@example.com' };
const me = { name: 'Me', address: 'me@kaufmann.dev' };
const carol = { name: '', address: 'carol@example.com' };

const original: OriginalMessage = {
	messageId: '<m3@example.com>',
	references: ['<m1@example.com>', '<m2@example.com>'],
	subject: 'AW: Re: Project plan',
	from: alice,
	replyTo: [],
	to: [me, bob],
	cc: [carol],
	date: new Date('2026-10-01T10:00:00Z'),
	html: '<p>Line one</p>'
};

describe('subjects', () => {
	it('normalizes stacked prefixes to exactly one', () => {
		expect(baseSubject('Re: Re: AW: Fwd: x')).toBe('x');
		expect(replySubject('Re: RE: AW: x', 'standard')).toBe('Re: x');
		expect(replySubject('Re[2]: WG: x', 'standard')).toBe('Re: x');
		expect(forwardSubject('Re: x', 'standard')).toBe('Fwd: x');
		expect(replySubject('Report: Q3', 'standard')).toBe('Re: Report: Q3');
	});

	it('uses German prefixes in the Outlook style', () => {
		expect(replySubject('Re: AW: x', 'outlook')).toBe('AW: x');
		expect(forwardSubject('AW: Fwd: x', 'outlook')).toBe('WG: x');
	});

	it('detects reply subjects', () => {
		expect(looksLikeReplySubject('Re: hi')).toBe(true);
		expect(looksLikeReplySubject('AW: hi')).toBe(true);
		expect(looksLikeReplySubject('Reminder: hi')).toBe(false);
	});
});

describe('replyReferences', () => {
	it('appends the original Message-ID to its references', () => {
		expect(replyReferences(original)).toEqual([
			'<m1@example.com>',
			'<m2@example.com>',
			'<m3@example.com>'
		]);
	});

	it('keeps the root and the latest ancestors of long chains', () => {
		const references = Array.from({ length: 30 }, (_, i) => `<r${i}@x>`);
		const result = replyReferences({ messageId: '<last@x>', references });
		expect(result).toHaveLength(20);
		expect(result[0]).toBe('<r0@x>');
		expect(result.at(-1)).toBe('<last@x>');
	});
});

describe('replyRecipients', () => {
	it('replies to the sender only, or Reply-To when set', () => {
		expect(replyRecipients(original, [me.address], false)).toEqual({ to: [alice], cc: [] });
		const withReplyTo = { ...original, replyTo: [{ name: 'List', address: 'list@example.com' }] };
		expect(replyRecipients(withReplyTo, [me.address], false).to).toEqual([withReplyTo.replyTo[0]]);
	});

	it('copies other recipients on reply-all, excluding own addresses and duplicates', () => {
		const result = replyRecipients(
			{ ...original, cc: [carol, { name: 'ME', address: 'ME@kaufmann.dev' }, alice] },
			[me.address],
			true
		);
		expect(result).toEqual({ to: [alice], cc: [bob, carol] });
	});

	it('replies to the original recipients of a message the account sent itself', () => {
		const sent = { ...original, from: me, to: [bob], cc: [carol] };
		expect(replyRecipients(sent, [me.address], false)).toEqual({ to: [bob], cc: [] });
		expect(replyRecipients(sent, [me.address], true)).toEqual({ to: [bob], cc: [carol] });
	});
});

describe('bodies', () => {
	it('quotes the original HTML below an attribution line', () => {
		const quoted = quoteOriginal(
			{
				...original,
				from: { name: 'A <&> B', address: 'a@example.com' }
			},
			'UTC',
			'standard'
		);
		expect(quoted).toMatch(/^<div>On .+, A &lt;&amp;&gt; B &lt;a@example.com&gt; wrote:<\/div>/);
		expect(quoted).toMatch(/<blockquote style="[^"]+"><p>Line one<\/p><\/blockquote>$/);
	});

	it('puts text, signature, and quote in order', () => {
		expect(composeBody('<div>Hi</div>', '<b>Sig</b>', '<p>q</p>')).toBe(
			'<div>Hi</div><div><br></div><div class="wm-signature"><b>Sig</b></div>' +
				'<div><br></div><div class="wm-quote"><p>q</p></div>'
		);
		expect(composeBody('<div>Hi</div>', null)).toBe('<div>Hi</div>');
		expect(composeBody('', null, '<p>q</p>')).toBe(
			'<div><br></div><div class="wm-quote"><p>q</p></div>'
		);
	});

	it('includes escaped original headers in forwards', () => {
		const block = forwardedBlock(original, 'UTC', 'standard');
		expect(block).toContain('From: Alice &lt;alice@example.com&gt;');
		expect(block).toContain('Cc: carol@example.com');
		expect(block.endsWith('<br><p>Line one</p>')).toBe(true);
	});

	it('puts an Outlook header block above the unindented original', () => {
		const quoted = quoteOriginal({ ...original, subject: 'Plan <1>' }, 'Europe/Vienna', 'outlook');
		expect(quoted).toContain(
			'<b>Von:</b> Alice &lt;alice@example.com&gt;<br>' +
				'<b>Gesendet:</b> Donnerstag, 1. Oktober 2026 12:00<br>' +
				'<b>An:</b> Me &lt;me@kaufmann.dev&gt;; Bob &lt;bob@example.com&gt;<br>' +
				'<b>Cc:</b> carol@example.com<br>' +
				'<b>Betreff:</b> Plan &lt;1&gt;</p></div>'
		);
		expect(quoted.endsWith('</div><div><br></div><p>Line one</p>')).toBe(true);
		expect(quoted).not.toContain('<blockquote');
		expect(forwardedBlock({ ...original, subject: 'Plan <1>' }, 'Europe/Vienna', 'outlook')).toBe(
			quoted
		);
	});

	it('leaves out Outlook header lines without a value', () => {
		const quoted = quoteOriginal({ ...original, cc: [], date: null }, 'UTC', 'outlook');
		expect(quoted).not.toContain('Cc:');
		expect(quoted).not.toContain('Gesendet:');
	});
});
