import { describe, expect, it } from 'vitest';
import { formatRecipients, isComplete, parseRecipients, uniqueRecipients } from './addresses';

const jane = { name: 'Jane', address: 'jane@example.com' };
const bob = { name: '', address: 'bob@example.org' };

describe('parseRecipients', () => {
	it.each([
		'Jane <jane@example.com>, bob@example.org',
		'Jane <jane@example.com>; bob@example.org;',
		'Jane <jane@example.com>\r\nbob@example.org\n',
		'Jane\n <jane@example.com>,\nbob@example.org'
	])('splits %j', (text) => {
		expect(parseRecipients(text)).toEqual([jane, bob]);
	});

	it('splits addresses separated by spaces', () => {
		expect(parseRecipients('a@b.co bob@example.org c@d.co').map((r) => r.address)).toEqual([
			'a@b.co',
			'bob@example.org',
			'c@d.co'
		]);
	});

	it('keeps entries that are not an address', () => {
		expect(parseRecipients('broken')).toEqual([{ name: '', address: 'broken' }]);
		expect(parseRecipients('Jane <broken@>')).toEqual([{ name: 'Jane', address: 'broken@' }]);
		expect(parseRecipients(' ')).toEqual([]);
	});
});

describe('formatRecipients', () => {
	it('is read back as the same recipients', () => {
		const list = [
			{ name: 'Wolf (IT)', address: 'wolf@example.com' },
			{ name: '', address: 'broken' },
			{ name: 'Doe, Jane', address: 'doe@example.com' },
			{ name: 'A "B" \\ C; D', address: 'abc@example.com' },
			{ name: 'Jürgen O’Neil', address: 'j@example.com' },
			{ name: 'other@example.com', address: 'real@example.com' },
			bob
		];
		expect(parseRecipients(formatRecipients(list))).toEqual(list);
	});

	it('quotes only names that need it', () => {
		expect(formatRecipients([jane, { name: 'Wolf (IT)', address: 'w@x.at' }])).toBe(
			'Jane <jane@example.com>\n"Wolf (IT)" <w@x.at>'
		);
	});
});

describe('isComplete', () => {
	it('accepts finished addresses only', () => {
		expect(['bob@example.org', 'Doe, Jane <j@x.at>'].every(isComplete)).toBe(true);
		expect(['Doe', '"a@x.at', 'Jane <j@x.at', ''].some(isComplete)).toBe(false);
	});
});

describe('uniqueRecipients', () => {
	it('ignores case and keeps the first', () => {
		expect(uniqueRecipients([jane, bob, { name: '', address: 'JANE@example.com' }])).toEqual([
			jane,
			bob
		]);
	});
});
