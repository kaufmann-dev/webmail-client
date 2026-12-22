import { isUtf8 } from 'node:buffer';
import { OfficeParser } from 'officeparser';
import type { SupportedFileType } from 'officeparser';
import { fileType, isPlainText } from '../../attachment-view';

/**
 * Attachments as text for AI clients: plain text as it is, and documents (PDF, Office,
 * OpenDocument, RTF, HTML, EPUB) as Markdown, which keeps headings and tables. Anything else, or a
 * document that cannot be parsed, has no text (null). A document without a text layer, such as a
 * scanned PDF, has empty text.
 */

const MAX_PARSED_BYTES = 25 * 1024 * 1024;
const PARSE_TIMEOUT_MS = 30_000;

const DOCUMENT_TYPES: Record<string, SupportedFileType> = {
	'application/pdf': 'pdf',
	'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
	'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
	'application/vnd.oasis.opendocument.text': 'odt',
	'application/vnd.oasis.opendocument.spreadsheet': 'ods',
	'application/vnd.oasis.opendocument.presentation': 'odp',
	'application/rtf': 'rtf',
	'text/rtf': 'rtf',
	'text/html': 'html',
	'application/epub+zip': 'epub'
};
const DOCUMENT_EXTENSIONS: Record<string, SupportedFileType> = {
	pdf: 'pdf',
	docx: 'docx',
	xlsx: 'xlsx',
	pptx: 'pptx',
	odt: 'odt',
	ods: 'ods',
	odp: 'odp',
	rtf: 'rtf',
	html: 'html',
	htm: 'html',
	epub: 'epub'
};

type Kind = { plain: true } | { plain: false; fileType: SupportedFileType };

/** How to read a file, by MIME type first, then by extension (mail often says octet-stream). */
export function attachmentKind(filename: string, contentType: string): Kind | null {
	const { type, extension } = fileType(filename, contentType);
	const document = DOCUMENT_TYPES[type] ?? DOCUMENT_EXTENSIONS[extension];
	if (document) return { plain: false, fileType: document };
	return isPlainText(filename, contentType) ? { plain: true } : null;
}

export async function attachmentText(file: {
	filename: string;
	contentType: string;
	content: Buffer;
}): Promise<string | null> {
	const kind = attachmentKind(file.filename, file.contentType);
	if (!kind) return null;
	if (kind.plain) {
		// Text in another encoding is most likely Western European.
		return new TextDecoder(isUtf8(file.content) ? 'utf-8' : 'windows-1252').decode(file.content);
	}
	if (file.content.length > MAX_PARSED_BYTES) return null;
	try {
		const ast = await OfficeParser.parseOffice(file.content, {
			fileType: kind.fileType,
			ocr: false,
			extractAttachments: false,
			abortSignal: AbortSignal.timeout(PARSE_TIMEOUT_MS)
		});
		const { value } = await ast.to('md');
		// The YAML front matter only holds document metadata such as creation dates, and a page
		// break (`---`) comes before the first page too.
		const text = value
			.replace(/^---\n[\s\S]*?\n---\n+/, '')
			.replace(/^(?:---\s*\n)+/, '')
			.trim();
		// Only page breaks and punctuation left: the pages are images.
		return /[\p{L}\p{N}]/u.test(text) ? text : '';
	} catch {
		return null;
	}
}
