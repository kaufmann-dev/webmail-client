import type { Address, InvitationResponse } from '../../../mail-types';
import type { MessageFilters } from '../messages';
import * as owa from './owa-requests';
import { escapeXml } from './xml';

/**
 * Request bodies for Exchange, paired as both SOAP XML (for `/EWS/Exchange.asmx`) and WCF
 * DataContract JSON (for `/owa/service.svc`). See `client.ts` and `owa.ts`.
 */
export interface EwsRequest {
	soap: string;
	action: string;
	owa: Record<string, unknown>;
}

export const SUMMARY_FIELDS = [
	'item:Subject',
	'item:DateTimeReceived',
	'item:HasAttachments',
	'item:IsDraft',
	'item:IsSubmitted',
	'item:LastModifiedTime',
	'item:Flag',
	'item:ParentFolderId',
	'message:IsRead',
	'message:From',
	'message:ToRecipients',
	'message:InternetMessageId'
];

export const DETAIL_FIELDS = [
	...SUMMARY_FIELDS,
	'message:CcRecipients',
	'message:BccRecipients',
	'message:ReplyTo',
	'item:InReplyTo',
	'message:References',
	'item:DateTimeSent',
	'item:ItemClass',
	'item:Attachments',
	'item:Body'
];

/** A calendar event as listed. */
export const EVENT_FIELDS = [
	'item:Subject',
	'calendar:Start',
	'calendar:End',
	'calendar:IsAllDayEvent',
	'calendar:Location',
	'calendar:Organizer',
	'calendar:IsMeeting',
	'calendar:MyResponseType',
	'calendar:IsCancelled',
	'calendar:CalendarItemType',
	'calendar:LegacyFreeBusyStatus'
];

/** A calendar event with its attendees and their answers (as the organizer's item records them). */
export const EVENT_DETAIL_FIELDS = [
	...EVENT_FIELDS,
	'calendar:RequiredAttendees',
	'calendar:OptionalAttendees',
	'calendar:Resources'
];

/** Summary fields plus the conversation a message belongs to. */
export const THREAD_FIELDS = [...SUMMARY_FIELDS, 'item:ConversationId'];

/** Exchange's preview: the start of the body as one line of text (Exchange 2013 and later). */
export const PREVIEW_FIELDS = ['item:Preview'];

/** PidTagFlagStatus: 2 means flagged for follow-up. */
const FLAG_STATUS = '<t:ExtendedFieldURI PropertyTag="0x1090" PropertyType="Integer"/>';
/** PidTagAttributeHidden: folders Outlook does not show. */
export const HIDDEN = '<t:ExtendedFieldURI PropertyTag="0x10F4" PropertyType="Boolean"/>';

function fields(names: string[], extended = ''): string {
	const uris = names.map((name) => `<t:FieldURI FieldURI="${name}"/>`).join('');
	return `<t:AdditionalProperties>${uris}${extended}</t:AdditionalProperties>`;
}

function itemIds(ids: string[], element = 't:ItemId'): string {
	return ids.map((id) => `<${element} Id="${escapeXml(id)}"/>`).join('');
}

function folderId(id: string): string {
	return `<t:FolderId Id="${escapeXml(id)}"/>`;
}

export function distinguishedFolders(ids: string[]): EwsRequest {
	const folders = ids.map((id) => `<t:DistinguishedFolderId Id="${id}"/>`).join('');
	return {
		soap:
			'<m:GetFolder><m:FolderShape><t:BaseShape>IdOnly</t:BaseShape></m:FolderShape>' +
			`<m:FolderIds>${folders}</m:FolderIds></m:GetFolder>`,
		action: 'GetFolder',
		owa: owa.distinguishedFolders(ids)
	};
}

export function findFolders(): EwsRequest {
	return {
		soap:
			'<m:FindFolder Traversal="Deep"><m:FolderShape><t:BaseShape>IdOnly</t:BaseShape>' +
			fields(['folder:DisplayName', 'folder:ParentFolderId', 'folder:FolderClass'], HIDDEN) +
			'</m:FolderShape><m:IndexedPageFolderView MaxEntriesReturned="1000" Offset="0" BasePoint="Beginning"/>' +
			'<m:ParentFolderIds><t:DistinguishedFolderId Id="msgfolderroot"/></m:ParentFolderIds></m:FindFolder>',
		action: 'FindFolder',
		owa: owa.findFolders()
	};
}

export function inboxUnread(): EwsRequest {
	return {
		soap:
			'<m:GetFolder><m:FolderShape><t:BaseShape>IdOnly</t:BaseShape>' +
			fields(['folder:UnreadCount']) +
			'</m:FolderShape><m:FolderIds><t:DistinguishedFolderId Id="inbox"/></m:FolderIds></m:GetFolder>',
		action: 'GetFolder',
		owa: owa.inboxUnread()
	};
}

/** The folder's own message count. */
export function folderTotal(id: string): EwsRequest {
	return {
		soap:
			'<m:GetFolder><m:FolderShape><t:BaseShape>IdOnly</t:BaseShape>' +
			fields(['folder:TotalCount']) +
			`</m:FolderShape><m:FolderIds>${folderId(id)}</m:FolderIds></m:GetFolder>`,
		action: 'GetFolder',
		owa: owa.folderTotal(id)
	};
}

/** The message counts of all folders below the folder. */
export function subfolderTotals(id: string): EwsRequest {
	return {
		soap:
			'<m:FindFolder Traversal="Deep"><m:FolderShape><t:BaseShape>IdOnly</t:BaseShape>' +
			fields(['folder:TotalCount']) +
			'</m:FolderShape><m:IndexedPageFolderView MaxEntriesReturned="1000" Offset="0" BasePoint="Beginning"/>' +
			`<m:ParentFolderIds>${folderId(id)}</m:ParentFolderIds></m:FindFolder>`,
		action: 'FindFolder',
		owa: owa.subfolderTotals(id)
	};
}

/** Creates a mail folder below `parentId`, or at the top level of the mailbox. */
export function createFolder(name: string, parentId?: string): EwsRequest {
	const parent = parentId ? folderId(parentId) : '<t:DistinguishedFolderId Id="msgfolderroot"/>';
	return {
		soap:
			`<m:CreateFolder><m:ParentFolderId>${parent}</m:ParentFolderId>` +
			`<m:Folders><t:Folder><t:FolderClass>IPF.Note</t:FolderClass><t:DisplayName>${escapeXml(name)}</t:DisplayName></t:Folder></m:Folders>` +
			'</m:CreateFolder>',
		action: 'CreateFolder',
		owa: owa.createFolder(name, parentId)
	};
}

export function renameFolder(id: string, name: string): EwsRequest {
	return {
		soap:
			`<m:UpdateFolder><m:FolderChanges><t:FolderChange>${folderId(id)}<t:Updates>` +
			'<t:SetFolderField><t:FieldURI FieldURI="folder:DisplayName"/>' +
			`<t:Folder><t:DisplayName>${escapeXml(name)}</t:DisplayName></t:Folder></t:SetFolderField>` +
			'</t:Updates></t:FolderChange></m:FolderChanges></m:UpdateFolder>',
		action: 'UpdateFolder',
		owa: owa.renameFolder(id, name)
	};
}

/** Moves a folder with its subfolders and items below `parentId`, or to the top level. */
export function moveFolder(id: string, parentId?: string): EwsRequest {
	const parent = parentId ? folderId(parentId) : '<t:DistinguishedFolderId Id="msgfolderroot"/>';
	return {
		soap:
			`<m:MoveFolder><m:ToFolderId>${parent}</m:ToFolderId>` +
			`<m:FolderIds>${folderId(id)}</m:FolderIds></m:MoveFolder>`,
		action: 'MoveFolder',
		owa: owa.moveFolder(id, parentId)
	};
}

/** Deletes a folder with its subfolders and items, bypassing Deleted Items. */
export function deleteFolder(id: string): EwsRequest {
	return {
		soap: `<m:DeleteFolder DeleteType="HardDelete"><m:FolderIds>${folderId(id)}</m:FolderIds></m:DeleteFolder>`,
		action: 'DeleteFolder',
		owa: owa.deleteFolder(id)
	};
}

function compare(operator: string, field: string, value: string): string {
	return (
		`<t:${operator}>${field}<t:FieldURIOrConstant><t:Constant Value="${escapeXml(value)}"/>` +
		`</t:FieldURIOrConstant></t:${operator}>`
	);
}

const IS_READ = '<t:FieldURI FieldURI="message:IsRead"/>';
const RECEIVED = '<t:FieldURI FieldURI="item:DateTimeReceived"/>';

function unreadWanted(filters: MessageFilters): boolean | undefined {
	return filters.unread ?? (filters.filter === 'unread' ? true : undefined);
}

function starredWanted(filters: MessageFilters): boolean | undefined {
	return filters.starred ?? (filters.filter === 'starred' ? true : undefined);
}

/** Filters without text, as a Restriction; null when nothing is filtered. */
export function restriction(filters: MessageFilters): string | null {
	const conditions: string[] = [];
	const unread = unreadWanted(filters);
	if (unread !== undefined) conditions.push(compare('IsEqualTo', IS_READ, String(!unread)));
	const starred = starredWanted(filters);
	if (starred !== undefined) {
		const flagged = compare('IsEqualTo', FLAG_STATUS, '2');
		conditions.push(starred ? flagged : `<t:Not>${flagged}</t:Not>`);
	}
	if (filters.since) {
		conditions.push(compare('IsGreaterThanOrEqualTo', RECEIVED, filters.since.toISOString()));
	}
	if (filters.before) {
		conditions.push(compare('IsLessThan', RECEIVED, filters.before.toISOString()));
	}
	if (!conditions.length) return null;
	return conditions.length === 1 ? conditions[0] : `<t:And>${conditions.join('')}</t:And>`;
}

/**
 * A field value as AQS words in parentheses, which match anywhere in the field. A quoted phrase
 * only matches the whole value on some servers ("Budget" misses "AW: Budget").
 */
function words(value: string): string {
	return `(${value.replace(/[()"]/g, ' ').replace(/\s+/g, ' ').trim()})`;
}

/** An AQS date: month/day/year, as the en-US mailbox culture of every request reads it. */
function day(date: Date): string {
	return `${date.getUTCMonth() + 1}/${date.getUTCDate()}/${date.getUTCFullYear()}`;
}

/**
 * Text searches as an AQS query string. EWS takes either a QueryString or a Restriction, so the
 * other filters join the query; null when there is no text to search.
 */
export function queryString(filters: MessageFilters): string | null {
	const query = filters.query?.trim();
	if (!query && !filters.from && !filters.to && !filters.subject) return null;
	const parts: string[] = [];
	if (query) parts.push(query);
	if (filters.from) parts.push(`from:${words(filters.from)}`);
	if (filters.to) parts.push(`to:${words(filters.to)}`);
	if (filters.subject) parts.push(`subject:${words(filters.subject)}`);
	const unread = unreadWanted(filters);
	if (unread !== undefined) parts.push(`isread:${!unread}`);
	const starred = starredWanted(filters);
	if (starred !== undefined) parts.push(`isflagged:${starred}`);
	if (filters.since) parts.push(`received:>=${day(filters.since)}`);
	if (filters.before) parts.push(`received:<${day(filters.before)}`);
	return parts.join(' ');
}

/** The items in a folder with a Message-ID header, IDs only. */
export function findByMessageId(folder: string, messageId: string): EwsRequest {
	return {
		soap:
			'<m:FindItem Traversal="Shallow"><m:ItemShape><t:BaseShape>IdOnly</t:BaseShape></m:ItemShape>' +
			'<m:IndexedPageItemView MaxEntriesReturned="1" Offset="0" BasePoint="Beginning"/>' +
			`<m:Restriction>${compare('IsEqualTo', '<t:FieldURI FieldURI="message:InternetMessageId"/>', messageId)}</m:Restriction>` +
			`<m:ParentFolderIds>${folderId(folder)}</m:ParentFolderIds></m:FindItem>`,
		action: 'FindItem',
		owa: owa.findByMessageId(folder, messageId)
	};
}

/** One page of a folder, newest first, IDs only. */
export function findItems(
	folder: string,
	filters: MessageFilters,
	offset: number,
	limit: number
): EwsRequest {
	const aqs = queryString(filters);
	const where = aqs ? null : restriction(filters);
	return {
		soap:
			'<m:FindItem Traversal="Shallow"><m:ItemShape><t:BaseShape>IdOnly</t:BaseShape>' +
			fields(['item:DateTimeReceived']) +
			'</m:ItemShape>' +
			`<m:IndexedPageItemView MaxEntriesReturned="${limit}" Offset="${offset}" BasePoint="Beginning"/>` +
			(where ? `<m:Restriction>${where}</m:Restriction>` : '') +
			`<m:SortOrder><t:FieldOrder Order="Descending">${RECEIVED}</t:FieldOrder></m:SortOrder>` +
			`<m:ParentFolderIds>${folderId(folder)}</m:ParentFolderIds>` +
			(aqs ? `<m:QueryString>${escapeXml(aqs)}</m:QueryString>` : '') +
			'</m:FindItem>',
		action: 'FindItem',
		owa: owa.findItems(folder, filters, aqs, offset, limit)
	};
}

export function getItems(
	ids: string[],
	names: string[],
	options: { body?: boolean; mime?: boolean } = {}
): EwsRequest {
	return {
		soap:
			'<m:GetItem><m:ItemShape><t:BaseShape>IdOnly</t:BaseShape>' +
			(options.mime ? '<t:IncludeMimeContent>true</t:IncludeMimeContent>' : '') +
			(options.body ? '<t:BodyType>HTML</t:BodyType>' : '') +
			(names.length ? fields(names) : '') +
			`</m:ItemShape><m:ItemIds>${itemIds(ids)}</m:ItemIds></m:GetItem>`,
		action: 'GetItem',
		owa: owa.getItems(ids, names, options)
	};
}

export function getAttachments(ids: string[]): EwsRequest {
	return {
		soap:
			'<m:GetAttachment><m:AttachmentShape><t:IncludeMimeContent>true</t:IncludeMimeContent></m:AttachmentShape>' +
			`<m:AttachmentIds>${itemIds(ids, 't:AttachmentId')}</m:AttachmentIds></m:GetAttachment>`,
		action: 'GetAttachment',
		owa: owa.getAttachments(ids)
	};
}

export type ItemFieldChange =
	| { kind: 'isRead'; read: boolean }
	| { kind: 'flag'; flagged: boolean }
	| { kind: 'intProp'; tag: string; value: number };

export interface ItemUpdate {
	id: string;
	/** The item's element name, such as `Message` or `MeetingRequest`. */
	type: string;
	fields: ItemFieldChange[];
}

export function setIsRead(read: boolean): ItemFieldChange {
	return { kind: 'isRead', read };
}

export function setFlag(flagged: boolean): ItemFieldChange {
	return { kind: 'flag', flagged };
}

export function setIntegerProperty(tag: string, value: number): ItemFieldChange {
	return { kind: 'intProp', tag, value };
}

function soapFieldChange(type: string, change: ItemFieldChange): string {
	if (change.kind === 'isRead') {
		return `<t:SetItemField>${IS_READ}<t:${type}><t:IsRead>${change.read}</t:IsRead></t:${type}></t:SetItemField>`;
	}
	if (change.kind === 'flag') {
		const status = change.flagged ? 'Flagged' : 'NotFlagged';
		return (
			'<t:SetItemField><t:FieldURI FieldURI="item:Flag"/>' +
			`<t:${type}><t:Flag><t:FlagStatus>${status}</t:FlagStatus></t:Flag></t:${type}></t:SetItemField>`
		);
	}
	const uri = `<t:ExtendedFieldURI PropertyTag="${change.tag}" PropertyType="Integer"/>`;
	return (
		`<t:SetItemField>${uri}<t:${type}><t:ExtendedProperty>${uri}<t:Value>${change.value}</t:Value>` +
		`</t:ExtendedProperty></t:${type}></t:SetItemField>`
	);
}

/** Updates items without sending read receipts. */
export function updateItems(updates: ItemUpdate[]): EwsRequest {
	const changes = updates
		.map(
			(update) =>
				`<t:ItemChange><t:ItemId Id="${escapeXml(update.id)}"/><t:Updates>` +
				update.fields.map((field) => soapFieldChange(update.type, field)).join('') +
				'</t:Updates></t:ItemChange>'
		)
		.join('');
	return {
		soap:
			'<m:UpdateItem MessageDisposition="SaveOnly" ConflictResolution="AlwaysOverwrite" SuppressReadReceipts="true">' +
			`<m:ItemChanges>${changes}</m:ItemChanges></m:UpdateItem>`,
		action: 'UpdateItem',
		owa: owa.updateItems(updates)
	};
}

export function moveItems(ids: string[], folder: string): EwsRequest {
	return {
		soap:
			`<m:MoveItem><m:ToFolderId>${folderId(folder)}</m:ToFolderId>` +
			`<m:ItemIds>${itemIds(ids)}</m:ItemIds></m:MoveItem>`,
		action: 'MoveItem',
		owa: owa.moveItems(ids, folder)
	};
}

/**
 * Deletes items for good. Exchange requires `SendMeetingCancellations` for calendar items, such
 * as the unsent meetings Outlook keeps in Drafts; deleting one never notifies attendees.
 */
export function deleteItems(ids: string[]): EwsRequest {
	return {
		soap:
			'<m:DeleteItem DeleteType="HardDelete" SendMeetingCancellations="SendToNone">' +
			`<m:ItemIds>${itemIds(ids)}</m:ItemIds></m:DeleteItem>`,
		action: 'DeleteItem',
		owa: owa.deleteItems(ids)
	};
}

/** The items of conversations outside Deleted Items and Junk, one response message each. */
export function conversationItems(conversationIds: string[]): EwsRequest {
	const conversations = conversationIds
		.map((id) => `<t:Conversation><t:ConversationId Id="${escapeXml(id)}"/></t:Conversation>`)
		.join('');
	return {
		soap:
			'<m:GetConversationItems><m:ItemShape><t:BaseShape>IdOnly</t:BaseShape>' +
			fields(THREAD_FIELDS) +
			'</m:ItemShape><m:FoldersToIgnore><t:DistinguishedFolderId Id="deleteditems"/>' +
			'<t:DistinguishedFolderId Id="junkemail"/></m:FoldersToIgnore>' +
			`<m:Conversations>${conversations}</m:Conversations></m:GetConversationItems>`,
		action: 'GetConversationItems',
		owa: owa.conversationItems(conversationIds, THREAD_FIELDS)
	};
}

export function resolveName(entry: string): EwsRequest {
	return {
		soap:
			'<m:ResolveNames ReturnFullContactData="false">' +
			`<m:UnresolvedEntry>${escapeXml(entry)}</m:UnresolvedEntry></m:ResolveNames>`,
		action: 'ResolveNames',
		owa: owa.resolveName(entry)
	};
}

/** PidTagMessageFlags read + unsent: a saved draft rather than a received message. */
const DRAFT_FLAGS =
	'<t:ExtendedProperty><t:ExtendedFieldURI PropertyTag="0x0E07" PropertyType="Integer"/>' +
	'<t:Value>9</t:Value></t:ExtendedProperty>';

/** A MIME message saved to Drafts, or sent with a copy in Sent Items. */
export function createMessage(
	mime: Buffer,
	disposition: 'SaveOnly' | 'SendAndSaveCopy'
): EwsRequest {
	const folder = disposition === 'SaveOnly' ? 'drafts' : 'sentitems';
	return {
		soap:
			`<m:CreateItem MessageDisposition="${disposition}">` +
			`<m:SavedItemFolderId><t:DistinguishedFolderId Id="${folder}"/></m:SavedItemFolderId>` +
			`<m:Items><t:Message><t:MimeContent CharacterSet="UTF-8">${mime.toString('base64')}</t:MimeContent>` +
			(disposition === 'SaveOnly' ? DRAFT_FLAGS : '') +
			'</t:Message></m:Items></m:CreateItem>',
		action: 'CreateItem',
		owa: owa.createMessage(mime, disposition)
	};
}

const MEETING_RESPONSES: Record<InvitationResponse, string> = {
	accepted: 'AcceptItem',
	tentative: 'TentativelyAcceptItem',
	declined: 'DeclineItem'
};

/** Exchange's own answer to a meeting request, which also updates the calendar. */
export function respondToMeeting(id: string, response: InvitationResponse): EwsRequest {
	const element = MEETING_RESPONSES[response];
	return {
		soap:
			'<m:CreateItem MessageDisposition="SendAndSaveCopy"><m:Items>' +
			`<t:${element}><t:ReferenceItemId Id="${escapeXml(id)}"/></t:${element}>` +
			'</m:Items></m:CreateItem>',
		action: 'CreateItem',
		owa: owa.respondToMeeting(id, response)
	};
}

export interface MeetingItem {
	subject: string;
	/** The HTML document of the description. */
	html: string;
	/** ISO instants. */
	start: string;
	end: string;
	location: string | null;
	required: Address[];
	optional: Address[];
}

function attendees(element: string, addresses: Address[]): string {
	if (!addresses.length) return '';
	const list = addresses
		.map(
			(a) =>
				'<t:Attendee><t:Mailbox>' +
				(a.name ? `<t:Name>${escapeXml(a.name)}</t:Name>` : '') +
				`<t:EmailAddress>${escapeXml(a.address)}</t:EmailAddress></t:Mailbox></t:Attendee>`
		)
		.join('');
	return `<t:${element}>${list}</t:${element}>`;
}

/**
 * A meeting in the calendar; Exchange sends the invitations and keeps a copy in Sent Items. The
 * elements follow the schema's order.
 */
export function createMeeting(meeting: MeetingItem): EwsRequest {
	return {
		soap:
			'<m:CreateItem SendMeetingInvitations="SendToAllAndSaveCopy">' +
			'<m:SavedItemFolderId><t:DistinguishedFolderId Id="calendar"/></m:SavedItemFolderId>' +
			'<m:Items><t:CalendarItem>' +
			`<t:Subject>${escapeXml(meeting.subject)}</t:Subject>` +
			`<t:Body BodyType="HTML">${escapeXml(meeting.html)}</t:Body>` +
			`<t:Start>${escapeXml(meeting.start)}</t:Start>` +
			`<t:End>${escapeXml(meeting.end)}</t:End>` +
			(meeting.location ? `<t:Location>${escapeXml(meeting.location)}</t:Location>` : '') +
			attendees('RequiredAttendees', meeting.required) +
			attendees('OptionalAttendees', meeting.optional) +
			'</t:CalendarItem></m:Items></m:CreateItem>',
		action: 'CreateItem',
		owa: owa.createMeeting(meeting)
	};
}

/** The calendar items overlapping a time span, in order of start, at most `max` of them. */
export function calendarView(start: string, end: string, max = 50): EwsRequest {
	return {
		soap:
			'<m:FindItem Traversal="Shallow"><m:ItemShape><t:BaseShape>IdOnly</t:BaseShape></m:ItemShape>' +
			`<m:CalendarView MaxEntriesReturned="${max}" StartDate="${escapeXml(start)}" EndDate="${escapeXml(end)}"/>` +
			'<m:ParentFolderIds><t:DistinguishedFolderId Id="calendar"/></m:ParentFolderIds></m:FindItem>',
		action: 'FindItem',
		owa: owa.calendarView(start, end, max)
	};
}

/** PidLidCleanGlobalObjectId: a meeting's identity, the same in every copy of it. */
const CLEAN_GLOBAL_OBJECT_ID =
	'<t:ExtendedFieldURI DistinguishedPropertySetId="Meeting" PropertyId="35" PropertyType="Binary"/>';

/** The calendar items of a meeting, by its global object ID (base64), whenever it takes place. */
export function meetingItems(globalObjectId: string): EwsRequest {
	return {
		soap:
			'<m:FindItem Traversal="Shallow"><m:ItemShape><t:BaseShape>IdOnly</t:BaseShape></m:ItemShape>' +
			`<m:Restriction>${compare('IsEqualTo', CLEAN_GLOBAL_OBJECT_ID, globalObjectId)}</m:Restriction>` +
			'<m:ParentFolderIds><t:DistinguishedFolderId Id="calendar"/></m:ParentFolderIds></m:FindItem>',
		action: 'FindItem',
		owa: owa.meetingItems(globalObjectId)
	};
}

/** A calendar item to change, with the change key Exchange's smart responses require. */
export interface CalendarItemId {
	id: string;
	changeKey: string;
}

function calendarItemId(element: string, item: CalendarItemId): string {
	return `<t:${element} Id="${escapeXml(item.id)}" ChangeKey="${escapeXml(item.changeKey)}"/>`;
}

/** Changes to a meeting; absent fields stay as they are. */
export interface MeetingChanges {
	subject?: string;
	/** The HTML document of the description. */
	html?: string;
	/** ISO instants. */
	start?: string;
	end?: string;
	/** Null removes the location. */
	location?: string | null;
	required?: Address[];
	optional?: Address[];
}

function setCalendarField(uri: string, value: string): string {
	return (
		`<t:SetItemField><t:FieldURI FieldURI="${uri}"/>` +
		`<t:CalendarItem>${value}</t:CalendarItem></t:SetItemField>`
	);
}

function deleteCalendarField(uri: string): string {
	return `<t:DeleteItemField><t:FieldURI FieldURI="${uri}"/></t:DeleteItemField>`;
}

/**
 * Updates a meeting the user organizes, with a copy of the update in Sent Items. A change of only
 * the attendees goes to the added and removed ones (invitation or cancellation); any other change
 * goes to all attendees, and removed ones get a cancellation.
 */
export function updateMeeting(item: CalendarItemId, changes: MeetingChanges): EwsRequest {
	const { subject, html, start, end, location } = changes;
	const send = [subject, html, start, end, location].every((value) => value === undefined)
		? 'SendToChangedAndSaveCopy'
		: 'SendToAllAndSaveCopy';
	const updates = [
		changes.subject !== undefined &&
			setCalendarField('item:Subject', `<t:Subject>${escapeXml(changes.subject)}</t:Subject>`),
		changes.html !== undefined &&
			setCalendarField('item:Body', `<t:Body BodyType="HTML">${escapeXml(changes.html)}</t:Body>`),
		changes.start !== undefined &&
			setCalendarField('calendar:Start', `<t:Start>${escapeXml(changes.start)}</t:Start>`),
		changes.end !== undefined &&
			setCalendarField('calendar:End', `<t:End>${escapeXml(changes.end)}</t:End>`),
		changes.location !== undefined &&
			(changes.location
				? setCalendarField(
						'calendar:Location',
						`<t:Location>${escapeXml(changes.location)}</t:Location>`
					)
				: deleteCalendarField('calendar:Location')),
		changes.required !== undefined &&
			setCalendarField(
				'calendar:RequiredAttendees',
				attendees('RequiredAttendees', changes.required)
			),
		changes.optional !== undefined &&
			(changes.optional.length
				? setCalendarField(
						'calendar:OptionalAttendees',
						attendees('OptionalAttendees', changes.optional)
					)
				: deleteCalendarField('calendar:OptionalAttendees'))
	].filter((update): update is string => typeof update === 'string');
	return {
		soap:
			'<m:UpdateItem MessageDisposition="SaveOnly" ConflictResolution="AutoResolve"' +
			` SendMeetingInvitationsOrCancellations="${send}"><m:ItemChanges>` +
			`<t:ItemChange>${calendarItemId('ItemId', item)}<t:Updates>${updates.join('')}</t:Updates></t:ItemChange>` +
			'</m:ItemChanges></m:UpdateItem>',
		action: 'UpdateItem',
		owa: owa.updateMeeting(item, changes)
	};
}

/** Cancels a meeting the user organizes, telling its attendees, with a copy in Sent Items. */
export function cancelMeeting(item: CalendarItemId, html: string): EwsRequest {
	return {
		soap:
			'<m:CreateItem MessageDisposition="SendAndSaveCopy"><m:Items><t:CancelCalendarItem>' +
			calendarItemId('ReferenceItemId', item) +
			`<t:NewBodyContent BodyType="HTML">${escapeXml(html)}</t:NewBodyContent>` +
			'</t:CancelCalendarItem></m:Items></m:CreateItem>',
		action: 'CreateItem',
		owa: owa.cancelMeeting(item, html)
	};
}

/**
 * The legacy time zone element for UTC. Exchange rejects identical standard and daylight
 * transitions, so UTC has two (as in the EWS Managed API) that change no offset.
 */
const UTC_ZONE = (() => {
	const rule = (name: string, month: number) =>
		`<t:${name}><t:Bias>0</t:Bias><t:Time>02:00:00</t:Time><t:DayOrder>1</t:DayOrder>` +
		`<t:Month>${month}</t:Month><t:DayOfWeek>Sunday</t:DayOfWeek></t:${name}>`;
	return `<t:TimeZone><t:Bias>0</t:Bias>${rule('StandardTime', 3)}${rule('DaylightTime', 10)}</t:TimeZone>`;
})();

/** `2026-10-20T08:00:00` in UTC, as availability requests and responses use it. */
const utcDateTime = (iso: string) => new Date(iso).toISOString().slice(0, 19);

/** Free and busy times of mailboxes between two instants, in UTC. */
export function getUserAvailability(addresses: string[], start: string, end: string): EwsRequest {
	const mailboxes = addresses
		.map(
			(address) =>
				`<t:MailboxData><t:Email><t:Address>${escapeXml(address)}</t:Address></t:Email>` +
				'<t:AttendeeType>Required</t:AttendeeType><t:ExcludeConflicts>false</t:ExcludeConflicts></t:MailboxData>'
		)
		.join('');
	return {
		soap:
			`<m:GetUserAvailabilityRequest>${UTC_ZONE}` +
			`<m:MailboxDataArray>${mailboxes}</m:MailboxDataArray>` +
			'<t:FreeBusyViewOptions><t:TimeWindow>' +
			`<t:StartTime>${utcDateTime(start)}</t:StartTime><t:EndTime>${utcDateTime(end)}</t:EndTime>` +
			'</t:TimeWindow><t:MergedFreeBusyIntervalInMinutes>30</t:MergedFreeBusyIntervalInMinutes>' +
			'<t:RequestedView>FreeBusy</t:RequestedView></t:FreeBusyViewOptions>' +
			'</m:GetUserAvailabilityRequest>',
		action: 'GetUserAvailability',
		owa: owa.getUserAvailability(addresses, start, end)
	};
}
