import { describe, expect, it } from 'vitest';
import { viewType } from './attachment-view';

describe('viewType', () => {
	it('goes by MIME type first', () => {
		expect(viewType('scan.bin', 'application/pdf')).toBe('application/pdf');
		expect(viewType('photo', 'IMAGE/JPEG; name="photo"')).toBe('image/jpeg');
		expect(viewType('photo.jpg', 'image/png')).toBe('image/png');
	});

	it('falls back to the extension', () => {
		expect(viewType('Offer.PDF', 'application/octet-stream')).toBe('application/pdf');
		expect(viewType('photo.jpg', 'image/jpg')).toBe('image/jpeg');
		expect(viewType('notes.md', '')).toBe('text/plain');
	});

	it('shows every text format as plain text', () => {
		expect(viewType('data', 'text/csv')).toBe('text/plain');
		expect(viewType('data.json', 'application/json')).toBe('text/plain');
		expect(viewType('feed.xml', 'application/xml')).toBe('text/plain');
		expect(viewType('script.js', 'text/javascript')).toBe('text/plain');
	});

	it('never shows files that can run scripts', () => {
		expect(viewType('page.html', 'text/html')).toBeNull();
		expect(viewType('page.txt', 'text/html; charset=utf-8')).toBeNull();
		expect(viewType('page.html', 'application/octet-stream')).toBeNull();
		expect(viewType('page', 'application/xhtml+xml')).toBeNull();
		expect(viewType('logo.svg', 'image/svg+xml')).toBeNull();
		expect(viewType('logo.svg', 'application/octet-stream')).toBeNull();
	});

	it('leaves calendar, contact, Office, and unknown files to other programs', () => {
		expect(viewType('invite.ics', 'text/calendar')).toBeNull();
		expect(viewType('invite.ics', 'application/octet-stream')).toBeNull();
		expect(viewType('person.vcf', 'text/vcard')).toBeNull();
		expect(
			viewType(
				'Offer.docx',
				'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
			)
		).toBeNull();
		expect(viewType('setup.exe', 'application/octet-stream')).toBeNull();
		expect(viewType('constructor.constructor', 'application/octet-stream')).toBeNull();
	});
});
