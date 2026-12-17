import { EMPTY_LINE, QUOTE_STYLE } from '../../html';
import type { Address, ReplyStyle } from '../../mail-types';
import { escapeHtml } from './render';
import { formatMailDate, formatOutlookDate } from './time-zones';

/** The parts of an original message that a reply or forward is derived from. */
export interface OriginalMessage {
	messageId: string | null;
	references: string[];
	subject: string;
	from: Address | null;
	replyTo: Address[];
	to: Address[];
	cc: Address[];
	date: Date | null;
	/** The sanitized HTML body (plain-text messages converted to HTML). */
	html: string;
}

const PREFIX = /^\s*(?:re|aw|antw|sv|fwd?|wg|tr|rv)\s*(?:\[\d+\])?\s*:\s*/i;
const MAX_REFERENCES = 20;

/** Strips any stack of reply/forward prefixes (`Re:`, `AW:`, `Fwd:`, `WG:` …). */
export function baseSubject(subject: string): string {
	let value = subject.trim();
	while (PREFIX.test(value)) value = value.replace(PREFIX, '');
	return value;
}

const PREFIXES: Record<ReplyStyle, { reply: string; forward: string }> = {
	standard: { reply: 'Re:', forward: 'Fwd:' },
	outlook: { reply: 'AW:', forward: 'WG:' }
};

export function replySubject(subject: string, style: ReplyStyle): string {
	return `${PREFIXES[style].reply} ${baseSubject(subject)}`.trimEnd();
}

export function forwardSubject(subject: string, style: ReplyStyle): string {
	return `${PREFIXES[style].forward} ${baseSubject(subject)}`.trimEnd();
}

/** True when a subject reads as a reply, which a new-conversation tool must not send. */
export function looksLikeReplySubject(subject: string): boolean {
	return /^\s*(?:re|aw|antw|sv)\s*(?:\[\d+\])?\s*:/i.test(subject);
}

/**
 * `References` for a reply (RFC 5322 §3.6.4): the original's references followed by its
 * Message-ID. Long chains keep the thread root and the most recent ancestors.
 */
export function replyReferences(original: Pick<OriginalMessage, 'messageId' | 'references'>) {
	const ids = [...original.references, ...(original.messageId ? [original.messageId] : [])];
	const unique = [...new Set(ids.filter(Boolean))];
	if (unique.length <= MAX_REFERENCES) return unique;
	return [unique[0], ...unique.slice(-(MAX_REFERENCES - 1))];
}

const normalize = (address: string) => address.trim().toLowerCase();

function dedupe(addresses: Address[], exclude: Set<string>): Address[] {
	const seen = new Set(exclude);
	const result: Address[] = [];
	for (const entry of addresses) {
		const key = normalize(entry.address);
		if (!key || seen.has(key)) continue;
		seen.add(key);
		result.push(entry);
	}
	return result;
}

/**
 * Recipients of a reply. Replies go to Reply-To, falling back to From; reply-all copies the
 * original To and Cc. The replying account's own addresses are never included, and replying to a
 * message the account sent itself goes to that message's original recipients.
 */
export function replyRecipients(
	original: Pick<OriginalMessage, 'from' | 'replyTo' | 'to' | 'cc'>,
	ownAddresses: string[],
	replyAll: boolean
): { to: Address[]; cc: Address[] } {
	const own = new Set(ownAddresses.map(normalize));
	const sentByMe = original.from ? own.has(normalize(original.from.address)) : false;
	const primary = sentByMe
		? original.to
		: original.replyTo.length
			? original.replyTo
			: original.from
				? [original.from]
				: [];
	const to = dedupe(primary, own);
	if (!replyAll) return { to, cc: [] };
	const taken = new Set([...own, ...to.map((a) => normalize(a.address))]);
	const cc = dedupe(sentByMe ? original.cc : [...original.to, ...original.cc], taken);
	return { to: to.length ? to : cc.slice(0, 1), cc: to.length ? cc : cc.slice(1) };
}

export function formatAddress(address: Address): string {
	return address.name ? `${address.name} <${address.address}>` : address.address;
}

function formatDate(date: Date | null, timeZone: string): string {
	return date ? formatMailDate(date.getTime(), timeZone) : 'an unknown date';
}

/**
 * The original below an Outlook header block, the same in replies and forwards. Styles are inline,
 * since Outlook's own `MsoNormal` class has no style sheet here.
 */
function outlookOriginal(original: OriginalMessage, timeZone: string): string {
	const addresses = (list: Address[]) => list.map(formatAddress).join('; ');
	const lines: [label: string, value: string][] = [
		['Von', original.from ? formatAddress(original.from) : ''],
		['Gesendet', original.date ? formatOutlookDate(original.date.getTime(), timeZone) : ''],
		['An', addresses(original.to)],
		['Cc', addresses(original.cc)]
	];
	const header = [...lines.filter(([, value]) => value), ['Betreff', original.subject]]
		.map(([label, value]) => `<b>${label}:</b> ${escapeHtml(value)}`)
		.join('<br>');
	return (
		'<div style="border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0cm 0cm 0cm">' +
		`<p style="margin:0;font-family:Calibri,sans-serif;font-size:11pt">${header}</p></div>` +
		`${EMPTY_LINE}${original.html}`
	);
}

/** Quoted original for the bottom of a reply: an attribution line or header, and its HTML. */
export function quoteOriginal(
	original: OriginalMessage,
	timeZone: string,
	style: ReplyStyle
): string {
	if (style === 'outlook') return outlookOriginal(original, timeZone);
	const who = original.from ? formatAddress(original.from) : 'someone';
	return (
		`<div>On ${escapeHtml(formatDate(original.date, timeZone))}, ${escapeHtml(who)} wrote:</div>` +
		`<blockquote style="${QUOTE_STYLE}">${original.html}</blockquote>`
	);
}

/** Header block and body of a forwarded message. */
export function forwardedBlock(
	original: OriginalMessage,
	timeZone: string,
	style: ReplyStyle
): string {
	if (style === 'outlook') return outlookOriginal(original, timeZone);
	const lines = [
		'---------- Forwarded message ---------',
		`From: ${original.from ? formatAddress(original.from) : ''}`,
		`Date: ${formatDate(original.date, timeZone)}`,
		`Subject: ${original.subject}`,
		`To: ${original.to.map(formatAddress).join(', ')}`
	];
	if (original.cc.length) lines.push(`Cc: ${original.cc.map(formatAddress).join(', ')}`);
	return `<div>${lines.map(escapeHtml).join('<br>')}</div><br>${original.html}`;
}

/**
 * Assembles the HTML body: the user's text, the signature, then any quoted material. The
 * `wm-signature` wrapper lets the editor swap the signature when the sender changes.
 */
export function composeBody(html: string, signature: string | null, quoted?: string): string {
	let body = html;
	if (signature) body += `${EMPTY_LINE}<div class="wm-signature">${signature}</div>`;
	if (quoted) body += `${EMPTY_LINE}<div class="wm-quote">${quoted}</div>`;
	return body;
}
