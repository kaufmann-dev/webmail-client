import { isEmail, parseRecipients } from '../../addresses';
import type { Address } from '../../mail-types';
import { MailError } from './errors';

/** Parses `Name <a@example.com>, b@example.com` lists; rejects anything that is not an address. */
export function parseAddressList(input: string | string[]): Address[] {
	const recipients = parseRecipients(Array.isArray(input) ? input.join(', ') : input);
	const invalid = recipients.find((entry) => !isEmail(entry.address));
	if (invalid) throw new MailError(`Not a valid email address: ${invalid.address}`, 400);
	return recipients;
}
