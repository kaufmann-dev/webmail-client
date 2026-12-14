import type { XmlNode } from './xml';

/**
 * Converts OWA `/owa/service.svc` WCF DataContract JSON responses into the `XmlNode` shape that
 * `fast-xml-parser` produces for EWS SOAP XML, so `items.ts`, `folders.ts`, `messages.ts`,
 * `compose.ts`, and `calendar.ts` parse both transports with one code path.
 */

const CONTAINER_ELEMENTS: Record<string, string> = {
	ToRecipients: 'Mailbox',
	CcRecipients: 'Mailbox',
	BccRecipients: 'Mailbox',
	ReplyTo: 'Mailbox',
	RequiredAttendees: 'Attendee',
	OptionalAttendees: 'Attendee',
	Resources: 'Attendee',
	ConversationNodes: 'ConversationNode',
	FreeBusyResponseArray: 'FreeBusyResponse',
	CalendarEventArray: 'CalendarEvent'
};

const TEXT_VALUE_ELEMENTS = new Set([
	'Body',
	'MimeContent',
	'UniqueBody',
	'NormalizedBody',
	'TextBody',
	'NewBodyContent'
]);

/** CalendarItem members OWA names differently from their EWS elements. */
const CALENDAR_ITEM_MEMBERS: Record<string, string> = {
	ResponseType: 'MyResponseType',
	FreeBusyType: 'LegacyFreeBusyStatus'
};

const OWA_TO_EWS_TYPE: Record<string, string> = {
	MeetingRequestMessageType: 'MeetingRequest',
	MeetingResponseMessageType: 'MeetingResponse',
	MeetingCancellationMessageType: 'MeetingCancellation'
};

function contractType(value: unknown, fallback: string): string {
	if (typeof value !== 'object' || value === null) return fallback;
	const raw = (value as Record<string, unknown>).__type;
	if (typeof raw !== 'string' || !raw) return fallback;
	const name = raw.split(':', 1)[0];
	return (name && (OWA_TO_EWS_TYPE[name] ?? name)) || fallback;
}

function groupTypedArray(entries: unknown[], fallback: string): XmlNode {
	const grouped: XmlNode = {};
	for (const entry of entries) {
		const type = contractType(entry, fallback);
		const normalized = normalizeValue(entry);
		const existing = grouped[type];
		if (existing === undefined) {
			grouped[type] = normalized;
		} else if (Array.isArray(existing)) {
			existing.push(normalized);
		} else {
			grouped[type] = [existing, normalized];
		}
	}
	return grouped;
}

function normalizeObject(obj: Record<string, unknown>, key?: string): unknown {
	// CalendarItem.Location in OWA JSON is an EnhancedLocation object `{ DisplayName, ... }`.
	if (key === 'Location' && typeof obj.DisplayName === 'string') {
		return obj.DisplayName;
	}
	// ResponseMessages holds an ordered `Items` array; preserve exact request order under a
	// single `ResponseMessage` key (`messagesOf` selects keys ending in `ResponseMessage`).
	if (key === 'ResponseMessages' && Array.isArray(obj.Items)) {
		return { ResponseMessage: obj.Items.map((entry) => normalizeValue(entry)) };
	}
	const out: XmlNode = {};
	const renames = contractType(obj, '') === 'CalendarItem' ? CALENDAR_ITEM_MEMBERS : {};
	for (const [prop, raw] of Object.entries(obj)) {
		if (prop === '__type' || raw === undefined || raw === null) continue;
		if (key && TEXT_VALUE_ELEMENTS.has(key) && prop === 'Value') {
			out['#text'] = normalizeValue(raw);
			continue;
		}
		if (key === 'ResolutionSet' && prop === 'Resolutions' && Array.isArray(raw)) {
			out.Resolution = raw.map((entry) => normalizeValue(entry));
			continue;
		}
		if (prop === 'Items' && Array.isArray(raw)) {
			out.Items = groupTypedArray(raw, 'Item');
			continue;
		}
		if (prop === 'Folders' && Array.isArray(raw)) {
			out.Folders = { Folder: raw.map((entry) => normalizeValue(entry)) };
			continue;
		}
		if (prop === 'Attachments' && Array.isArray(raw)) {
			out.Attachments = groupTypedArray(raw, 'FileAttachment');
			continue;
		}
		const wrapper = CONTAINER_ELEMENTS[prop];
		if (wrapper && Array.isArray(raw)) {
			out[prop] = { [wrapper]: raw.map((entry) => normalizeValue(entry)) };
			continue;
		}
		out[renames[prop] ?? prop] = normalizeValue(raw, prop);
	}
	return out;
}

function normalizeValue(value: unknown, key?: string): unknown {
	if (value === null || value === undefined) return undefined;
	if (typeof value === 'string') return value;
	if (typeof value === 'boolean' || typeof value === 'number') return String(value);
	if (Array.isArray(value)) return value.map((entry) => normalizeValue(entry));
	if (typeof value === 'object') return normalizeObject(value as Record<string, unknown>, key);
	return '';
}

/** Normalizes an OWA `service.svc` response `Body` object into an `XmlNode`. */
export function normalizeOwaBody(body: unknown): XmlNode | undefined {
	if (typeof body !== 'object' || body === null) return undefined;
	return normalizeObject(body as Record<string, unknown>) as XmlNode;
}
