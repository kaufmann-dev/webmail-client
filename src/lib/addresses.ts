import addressparser from 'nodemailer/lib/addressparser';
import type { Address } from './mail-types';

const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;
/** Bare addresses separated by spaces only, which the parser would read as one with a name. */
const SPACED =
	/([^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+)[ \t]+(?=[^\s@<>()",;]+@[^\s@<>()",;]+\.)/g;
/** Names that the parser reads back unchanged without quotes. */
const PLAIN_NAME = /^[\p{L}\p{M}\p{N} .'&/_-]+$/u;

export function isEmail(address: string): boolean {
	return EMAIL.test(address);
}

/**
 * Parses `Name <a@example.com>, b@example.com` lists, also separated by semicolons or line breaks.
 * Entries that are not an address are kept, with their text as `address` (see `isEmail`). Only line
 * breaks always separate: the parser reads `Doe, Jane <a@example.com>` as one recipient.
 */
export function parseRecipients(text: string): Address[] {
	return (
		text
			// A line break before `<` is inside one entry.
			.split(/[\r\n]+(?!\s*<)/)
			.flatMap((line) => addressparser(line.replace(SPACED, '$1, '), { flatten: true }))
			.map(({ name, address }) =>
				address ? { name: name.trim(), address } : { name: '', address: name.trim() }
			)
			.filter((entry) => entry.address)
	);
}

/** One recipient as editable text; names with special characters are quoted. */
export function recipientText({ name, address }: Address): string {
	if (!name) return address;
	const quoted = PLAIN_NAME.test(name) ? name : `"${name.replace(/["\\]/g, '\\$&')}"`;
	return `${quoted} <${address}>`;
}

/** One recipient per line, which `parseRecipients` reads back as the same list. */
export function formatRecipients(recipients: Address[]): string {
	return recipients.map(recipientText).join('\n');
}

/** Whether a separator typed after the text ends an entry, rather than being part of a name. */
export function isComplete(text: string): boolean {
	if ((text.match(/"/g)?.length ?? 0) % 2 || text.lastIndexOf('<') > text.lastIndexOf('>')) {
		return false;
	}
	const entries = parseRecipients(text);
	return entries.length > 0 && entries.every((entry) => isEmail(entry.address));
}

/** Leaves out addresses that are already in the list. */
export function uniqueRecipients(recipients: Address[]): Address[] {
	const seen = new Set<string>();
	return recipients.filter(({ address }) => {
		const key = address.toLowerCase();
		return !seen.has(key) && seen.add(key);
	});
}
