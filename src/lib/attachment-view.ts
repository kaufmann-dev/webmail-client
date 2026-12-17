/**
 * Which attachments open in a browser tab, and as what. Only types that cannot run scripts in the
 * app's origin are shown; HTML and SVG can, so they are downloaded like every other file.
 */

const PLAIN_TYPES = /^text\/(?!html|rtf)|[/+](json|xml|csv)$|^text\/calendar$|^application\/ics$/;
const PLAIN_EXTENSIONS = new Set([
	'txt',
	'csv',
	'tsv',
	'json',
	'xml',
	'ics',
	'log',
	'md',
	'yaml',
	'yml'
]);

const SHOWN_TYPES = new Set([
	'application/pdf',
	'image/png',
	'image/jpeg',
	'image/gif',
	'image/webp',
	'image/avif',
	'image/bmp'
]);
const SHOWN_EXTENSIONS = new Map([
	['pdf', 'application/pdf'],
	['png', 'image/png'],
	['jpg', 'image/jpeg'],
	['jpeg', 'image/jpeg'],
	['gif', 'image/gif'],
	['webp', 'image/webp'],
	['avif', 'image/avif'],
	['bmp', 'image/bmp']
]);

/** Markup that is a page or drawing, and files that belong in a calendar or contacts app. */
const DOWNLOADED_TYPES =
	/^text\/(html|calendar|(x-)?vcard)$|^application\/(ics|xhtml\+xml)$|^image\/svg\+xml$/;
const DOWNLOADED_EXTENSIONS = new Set(['html', 'htm', 'xhtml', 'svg', 'ics', 'vcf']);

/** The bare MIME type and the file extension, both in lower case. */
export function fileType(filename: string, contentType: string) {
	return {
		type: contentType.split(';', 1)[0].trim().toLowerCase(),
		extension: filename.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? ''
	};
}

/** Whether a file is text that reads as it is, such as CSV, JSON, or a calendar file. */
export function isPlainText(filename: string, contentType: string): boolean {
	const { type, extension } = fileType(filename, contentType);
	return PLAIN_TYPES.test(type) || PLAIN_EXTENSIONS.has(extension);
}

/**
 * The type to show an attachment as in a browser tab, or null when it can only be downloaded. Goes
 * by MIME type first, then by extension (mail often says octet-stream).
 */
export function viewType(filename: string, contentType: string): string | null {
	const { type, extension } = fileType(filename, contentType);
	if (SHOWN_TYPES.has(type)) return type;
	if (DOWNLOADED_TYPES.test(type) || DOWNLOADED_EXTENSIONS.has(extension)) return null;
	return (
		SHOWN_EXTENSIONS.get(extension) ?? (isPlainText(filename, contentType) ? 'text/plain' : null)
	);
}
