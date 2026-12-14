import type { Address, InvitationResponse } from '../../../mail-types';
import type { MessageFilters } from '../messages';
import type { CalendarItemId, ItemFieldChange, MeetingChanges, MeetingItem } from './requests';

/**
 * WCF DataContract JSON request builders for Exchange's `/owa/service.svc` (`IJsonServiceContract`).
 * Field and contract names match `Microsoft.Exchange.Services.Core.Types`.
 */

const FIELD_URI_OVERRIDES: Record<string, string> = {
	'item:LastModifiedTime': 'ItemLastModifiedTime',
	'item:ParentFolderId': 'ItemParentId',
	'folder:DisplayName': 'FolderDisplayName',
	'folder:ParentFolderId': 'ParentFolderId',
	// `Location` is accepted but never returned; the location arrives as CalendarItem.Location.
	'calendar:Location': 'EnhancedLocation'
};

/** Maps an EWS XML `FieldURI` (`item:Subject`) to Exchange's C# `PropertyUriEnum` name. */
export function owaFieldUri(uri: string): string {
	return FIELD_URI_OVERRIDES[uri] ?? uri.replace(/^[^:]+:/, '');
}

function propertyUri(uri: string) {
	return { __type: 'PropertyUri:#Exchange', FieldURI: owaFieldUri(uri) };
}

function extendedTag(tag: string, propertyType: string) {
	return {
		__type: 'ExtendedPropertyUri:#Exchange',
		PropertyTag: tag,
		PropertyType: propertyType
	};
}

const FLAG_STATUS = extendedTag('0x1090', 'Integer');
const HIDDEN = extendedTag('0x10F4', 'Boolean');
/** PidTagSentRepresentingName and SMTP address (the From header), PidTagSenderName and SMTP address. */
const FROM = ['0x0042', '0x5D02', '0x0C1A', '0x5D01'].map((tag) => extendedTag(tag, 'String'));
/** PidTagDisplayTo and PidTagDisplayCc: the recipients' names. */
const DISPLAY_TO = extendedTag('0x0E04', 'String');
const DISPLAY_CC = extendedTag('0x0E03', 'String');
const CLEAN_GLOBAL_OBJECT_ID = {
	__type: 'ExtendedPropertyUri:#Exchange',
	DistinguishedPropertySetId: 'Meeting',
	PropertyId: 35,
	PropertyType: 'Binary'
};

function envelope(action: string, body: Record<string, unknown>): Record<string, unknown> {
	return {
		__type: `${action}JsonRequest:#Exchange`,
		Header: {
			__type: 'JsonRequestHeaders:#Exchange',
			RequestServerVersion: 'Exchange2013_SP1',
			MailboxCulture: 'en-US',
			TimeZoneContext: {
				__type: 'TimeZoneContext:#Exchange',
				TimeZoneDefinition: {
					__type: 'TimeZoneDefinitionType:#Exchange',
					Id: 'UTC'
				}
			}
		},
		Body: {
			__type: `${action}Request:#Exchange`,
			...body
		}
	};
}

const folderId = (Id: string) => ({ __type: 'FolderId:#Exchange', Id });
const distinguishedFolderId = (Id: string) => ({ __type: 'DistinguishedFolderId:#Exchange', Id });
const itemId = (Id: string) => ({ __type: 'ItemId:#Exchange', Id });

function targetFolder(id?: string, distinguished = 'msgfolderroot') {
	return {
		__type: 'TargetFolderId:#Exchange',
		BaseFolderId: id ? folderId(id) : distinguishedFolderId(distinguished)
	};
}

function indexedPage(MaxEntriesReturned: number, Offset: number) {
	return {
		__type: 'IndexedPageView:#Exchange',
		BasePoint: 'Beginning',
		Offset,
		MaxEntriesReturned
	};
}

function folderShape(names: string[] = [], extended: Record<string, unknown>[] = []) {
	const AdditionalProperties = [...names.map(propertyUri), ...extended];
	return {
		__type: 'FolderResponseShape:#Exchange',
		BaseShape: 'IdOnly',
		...(AdditionalProperties.length ? { AdditionalProperties } : {})
	};
}

export function distinguishedFolders(ids: string[]): Record<string, unknown> {
	return envelope('GetFolder', {
		FolderShape: folderShape(),
		FolderIds: ids.map(distinguishedFolderId)
	});
}

export function findFolders(): Record<string, unknown> {
	return envelope('FindFolder', {
		Traversal: 'Deep',
		FolderShape: folderShape(
			['folder:DisplayName', 'folder:ParentFolderId', 'folder:FolderClass'],
			[HIDDEN]
		),
		Paging: indexedPage(1000, 0),
		ParentFolderIds: [distinguishedFolderId('msgfolderroot')]
	});
}

export function inboxUnread(): Record<string, unknown> {
	return envelope('GetFolder', {
		FolderShape: folderShape(['folder:UnreadCount']),
		FolderIds: [distinguishedFolderId('inbox')]
	});
}

export function folderTotal(id: string): Record<string, unknown> {
	return envelope('GetFolder', {
		FolderShape: folderShape(['folder:TotalCount']),
		FolderIds: [folderId(id)]
	});
}

export function subfolderTotals(id: string): Record<string, unknown> {
	return envelope('FindFolder', {
		Traversal: 'Deep',
		FolderShape: folderShape(['folder:TotalCount']),
		Paging: indexedPage(1000, 0),
		ParentFolderIds: [folderId(id)]
	});
}

export function createFolder(name: string, parentId?: string): Record<string, unknown> {
	return envelope('CreateFolder', {
		ParentFolderId: targetFolder(parentId),
		Folders: [{ __type: 'Folder:#Exchange', FolderClass: 'IPF.Note', DisplayName: name }]
	});
}

export function renameFolder(id: string, name: string): Record<string, unknown> {
	return envelope('UpdateFolder', {
		FolderChanges: [
			{
				__type: 'FolderChange:#Exchange',
				FolderId: folderId(id),
				Updates: [
					{
						__type: 'SetFolderField:#Exchange',
						Path: propertyUri('folder:DisplayName'),
						Folder: { __type: 'Folder:#Exchange', DisplayName: name }
					}
				]
			}
		]
	});
}

export function moveFolder(id: string, parentId?: string): Record<string, unknown> {
	return envelope('MoveFolder', {
		ToFolderId: targetFolder(parentId),
		FolderIds: [folderId(id)]
	});
}

export function deleteFolder(id: string): Record<string, unknown> {
	return envelope('DeleteFolder', {
		DeleteType: 'HardDelete',
		FolderIds: [folderId(id)]
	});
}

function compare(
	operator: 'IsEqualTo' | 'IsGreaterThanOrEqualTo' | 'IsLessThan',
	path: Record<string, unknown>,
	value: string
) {
	return {
		__type: `${operator}:#Exchange`,
		Item: path,
		FieldURIOrConstant: {
			__type: 'FieldURIOrConstantType:#Exchange',
			Item: { __type: 'Constant:#Exchange', Value: value }
		}
	};
}

function unreadWanted(filters: MessageFilters): boolean | undefined {
	return filters.unread ?? (filters.filter === 'unread' ? true : undefined);
}

function starredWanted(filters: MessageFilters): boolean | undefined {
	return filters.starred ?? (filters.filter === 'starred' ? true : undefined);
}

function contains(path: Record<string, unknown>, value: string) {
	return {
		__type: 'Contains:#Exchange',
		Item: path,
		Constant: { __type: 'Constant:#Exchange', Value: value },
		ContainmentMode: 'Substring',
		ContainmentComparison: 'IgnoreCase'
	};
}

/** One condition per word or quoted phrase, each found in at least one of the properties. */
function textConditions(value: string | undefined, paths: Record<string, unknown>[]) {
	const terms = (value?.match(/"[^"]+"|[^\s"]+/g) ?? [])
		.map((term) => term.replace(/"/g, '').trim())
		.filter(Boolean);
	return terms.map((term) =>
		paths.length === 1
			? contains(paths[0], term)
			: { __type: 'Or:#Exchange', Items: paths.map((path) => contains(path, term)) }
	);
}

/**
 * The filters as a restriction. Text searches are substring matches too: OWA accepts an AQS
 * QueryString but answers it with an empty search folder.
 */
function restriction(filters: MessageFilters): Record<string, unknown> | null {
	const subject = propertyUri('item:Subject');
	const conditions: Record<string, unknown>[] = [
		...textConditions(filters.query, [
			subject,
			propertyUri('item:Body'),
			...FROM,
			DISPLAY_TO,
			DISPLAY_CC
		]),
		...textConditions(filters.from, FROM),
		...textConditions(filters.to, [DISPLAY_TO]),
		...textConditions(filters.subject, [subject])
	];
	const unread = unreadWanted(filters);
	if (unread !== undefined) {
		conditions.push(compare('IsEqualTo', propertyUri('message:IsRead'), String(!unread)));
	}
	const starred = starredWanted(filters);
	if (starred !== undefined) {
		const flagged = compare('IsEqualTo', FLAG_STATUS, '2');
		conditions.push(starred ? flagged : { __type: 'Not:#Exchange', Item: flagged });
	}
	if (filters.since) {
		conditions.push(
			compare(
				'IsGreaterThanOrEqualTo',
				propertyUri('item:DateTimeReceived'),
				filters.since.toISOString()
			)
		);
	}
	if (filters.before) {
		conditions.push(
			compare('IsLessThan', propertyUri('item:DateTimeReceived'), filters.before.toISOString())
		);
	}
	if (!conditions.length) return null;
	return {
		__type: 'RestrictionType:#Exchange',
		Item: conditions.length === 1 ? conditions[0] : { __type: 'And:#Exchange', Items: conditions }
	};
}

export function findByMessageId(folder: string, messageId: string): Record<string, unknown> {
	return envelope('FindItem', {
		Traversal: 'Shallow',
		ItemShape: { __type: 'ItemResponseShape:#Exchange', BaseShape: 'IdOnly' },
		Paging: indexedPage(1, 0),
		Restriction: {
			__type: 'RestrictionType:#Exchange',
			Item: compare('IsEqualTo', propertyUri('message:InternetMessageId'), messageId)
		},
		ParentFolderIds: [folderId(folder)]
	});
}

export function findItems(
	folder: string,
	filters: MessageFilters,
	offset: number,
	limit: number
): Record<string, unknown> {
	const where = restriction(filters);
	return envelope('FindItem', {
		Traversal: 'Shallow',
		ItemShape: {
			__type: 'ItemResponseShape:#Exchange',
			BaseShape: 'IdOnly',
			AdditionalProperties: [propertyUri('item:DateTimeReceived')]
		},
		Paging: indexedPage(limit, offset),
		...(where ? { Restriction: where } : {}),
		SortOrder: [
			{
				__type: 'SortResults:#Exchange',
				Order: 'Descending',
				Path: propertyUri('item:DateTimeReceived')
			}
		],
		ParentFolderIds: [folderId(folder)]
	});
}

export function getItems(
	ids: string[],
	names: string[],
	options: { body?: boolean; mime?: boolean } = {}
): Record<string, unknown> {
	return envelope('GetItem', {
		ItemShape: {
			__type: 'ItemResponseShape:#Exchange',
			BaseShape: 'IdOnly',
			...(options.mime ? { IncludeMimeContent: true } : {}),
			...(options.body ? { BodyType: 'HTML' } : {}),
			...(names.length ? { AdditionalProperties: names.map(propertyUri) } : {})
		},
		ItemIds: ids.map(itemId)
	});
}

/**
 * File attachments with their content. OWA refuses any AttachmentShape, so attached items come
 * without their MIME source (`fetchOwaFileAttachment` serves them as .eml).
 */
export function getAttachments(ids: string[]): Record<string, unknown> {
	return envelope('GetAttachment', {
		AttachmentIds: ids.map((Id) => ({ __type: 'AttachmentId:#Exchange', Id }))
	});
}

const EWS_TO_OWA_TYPE: Record<string, string> = {
	MeetingRequest: 'MeetingRequestMessageType',
	MeetingResponse: 'MeetingResponseMessageType',
	MeetingCancellation: 'MeetingCancellationMessageType'
};

function itemFieldUpdate(type: string, change: ItemFieldChange): Record<string, unknown> {
	const owaType = EWS_TO_OWA_TYPE[type] ?? type;
	if (change.kind === 'isRead') {
		return {
			__type: 'SetItemField:#Exchange',
			Path: propertyUri('message:IsRead'),
			Item: { __type: `${owaType}:#Exchange`, IsRead: change.read }
		};
	}
	if (change.kind === 'flag') {
		return {
			__type: 'SetItemField:#Exchange',
			Path: propertyUri('item:Flag'),
			Item: {
				__type: `${owaType}:#Exchange`,
				Flag: {
					__type: 'FlagType:#Exchange',
					FlagStatus: change.flagged ? 'Flagged' : 'NotFlagged'
				}
			}
		};
	}
	const uri = extendedTag(change.tag, 'Integer');
	return {
		__type: 'SetItemField:#Exchange',
		Path: uri,
		Item: {
			__type: `${owaType}:#Exchange`,
			ExtendedProperty: [
				{
					__type: 'ExtendedPropertyType:#Exchange',
					ExtendedFieldURI: uri,
					Value: String(change.value)
				}
			]
		}
	};
}

export function updateItems(
	updates: { id: string; type: string; fields: ItemFieldChange[] }[]
): Record<string, unknown> {
	return envelope('UpdateItem', {
		MessageDisposition: 'SaveOnly',
		ConflictResolution: 'AlwaysOverwrite',
		SuppressReadReceipts: true,
		ItemChanges: updates.map((update) => ({
			__type: 'ItemChange:#Exchange',
			ItemId: itemId(update.id),
			Updates: update.fields.map((field) => itemFieldUpdate(update.type, field))
		}))
	});
}

export function moveItems(ids: string[], folder: string): Record<string, unknown> {
	return envelope('MoveItem', {
		ToFolderId: targetFolder(folder),
		ItemIds: ids.map(itemId),
		ReturnNewItemIds: true
	});
}

export function deleteItems(ids: string[]): Record<string, unknown> {
	return envelope('DeleteItem', {
		DeleteType: 'HardDelete',
		SendMeetingCancellations: 'SendToNone',
		ItemIds: ids.map(itemId)
	});
}

export function conversationItems(
	conversationIds: string[],
	threadFields: string[]
): Record<string, unknown> {
	return envelope('GetConversationItems', {
		ItemShape: {
			__type: 'ItemResponseShape:#Exchange',
			BaseShape: 'IdOnly',
			AdditionalProperties: threadFields.map(propertyUri)
		},
		FoldersToIgnore: [distinguishedFolderId('deleteditems'), distinguishedFolderId('junkemail')],
		Conversations: conversationIds.map((Id) => ({
			__type: 'ConversationRequestType:#Exchange',
			ConversationId: itemId(Id)
		}))
	});
}

export function resolveName(entry: string): Record<string, unknown> {
	return envelope('ResolveNames', {
		ReturnFullContactData: false,
		UnresolvedEntry: entry
	});
}

export function createMessage(
	mime: Buffer,
	disposition: 'SaveOnly' | 'SendAndSaveCopy'
): Record<string, unknown> {
	const folder = disposition === 'SaveOnly' ? 'drafts' : 'sentitems';
	return envelope('CreateItem', {
		MessageDisposition: disposition,
		SavedItemFolderId: targetFolder(undefined, folder),
		Items: [
			{
				__type: 'Message:#Exchange',
				MimeContent: {
					__type: 'MimeContentType:#Exchange',
					CharacterSet: 'UTF-8',
					Value: mime.toString('base64')
				},
				...(disposition === 'SaveOnly'
					? {
							ExtendedProperty: [
								{
									__type: 'ExtendedPropertyType:#Exchange',
									ExtendedFieldURI: extendedTag('0x0E07', 'Integer'),
									Value: '9'
								}
							]
						}
					: {})
			}
		]
	});
}

const MEETING_RESPONSES: Record<InvitationResponse, string> = {
	accepted: 'AcceptItem',
	tentative: 'TentativelyAcceptItem',
	declined: 'DeclineItem'
};

export function respondToMeeting(
	id: string,
	response: InvitationResponse
): Record<string, unknown> {
	return envelope('CreateItem', {
		MessageDisposition: 'SendAndSaveCopy',
		Items: [
			{
				__type: `${MEETING_RESPONSES[response]}:#Exchange`,
				ReferenceItemId: itemId(id)
			}
		]
	});
}

function attendeeList(addresses: Address[]) {
	return addresses.map((a) => ({
		__type: 'AttendeeType:#Exchange',
		Mailbox: {
			__type: 'EmailAddress:#Exchange',
			...(a.name ? { Name: a.name } : {}),
			EmailAddress: a.address
		}
	}));
}

export function createMeeting(meeting: MeetingItem): Record<string, unknown> {
	return envelope('CreateItem', {
		SendMeetingInvitations: 'SendToAllAndSaveCopy',
		SavedItemFolderId: targetFolder(undefined, 'calendar'),
		Items: [
			{
				__type: 'CalendarItem:#Exchange',
				Subject: meeting.subject,
				Body: { __type: 'BodyContentType:#Exchange', BodyType: 'HTML', Value: meeting.html },
				Start: meeting.start,
				End: meeting.end,
				...(meeting.location
					? {
							Location: {
								__type: 'EnhancedLocation:#Exchange',
								DisplayName: meeting.location
							}
						}
					: {}),
				...(meeting.required.length ? { RequiredAttendees: attendeeList(meeting.required) } : {}),
				...(meeting.optional.length ? { OptionalAttendees: attendeeList(meeting.optional) } : {})
			}
		]
	});
}

export function calendarView(start: string, end: string, max: number): Record<string, unknown> {
	return envelope('FindItem', {
		Traversal: 'Shallow',
		ItemShape: { __type: 'ItemResponseShape:#Exchange', BaseShape: 'IdOnly' },
		Paging: {
			__type: 'CalendarPageView:#Exchange',
			StartDate: start,
			EndDate: end,
			MaxEntriesReturned: max
		},
		ParentFolderIds: [distinguishedFolderId('calendar')]
	});
}

export function meetingItems(globalObjectId: string): Record<string, unknown> {
	return envelope('FindItem', {
		Traversal: 'Shallow',
		ItemShape: { __type: 'ItemResponseShape:#Exchange', BaseShape: 'IdOnly' },
		Restriction: {
			__type: 'RestrictionType:#Exchange',
			Item: compare('IsEqualTo', CLEAN_GLOBAL_OBJECT_ID, globalObjectId)
		},
		ParentFolderIds: [distinguishedFolderId('calendar')]
	});
}

function setCalendarField(uri: string, fields: Record<string, unknown>) {
	return {
		__type: 'SetItemField:#Exchange',
		Path: propertyUri(uri),
		Item: { __type: 'CalendarItem:#Exchange', ...fields }
	};
}

function deleteCalendarField(uri: string) {
	return {
		__type: 'DeleteItemField:#Exchange',
		Path: propertyUri(uri)
	};
}

export function updateMeeting(
	item: CalendarItemId,
	changes: MeetingChanges
): Record<string, unknown> {
	const { subject, html, start, end, location } = changes;
	const send = [subject, html, start, end, location].every((value) => value === undefined)
		? 'SendToChangedAndSaveCopy'
		: 'SendToAllAndSaveCopy';
	const updates: Record<string, unknown>[] = [];
	if (changes.subject !== undefined) {
		updates.push(setCalendarField('item:Subject', { Subject: changes.subject }));
	}
	if (changes.html !== undefined) {
		updates.push(
			setCalendarField('item:Body', {
				Body: { __type: 'BodyContentType:#Exchange', BodyType: 'HTML', Value: changes.html }
			})
		);
	}
	if (changes.start !== undefined) {
		updates.push(setCalendarField('calendar:Start', { Start: changes.start }));
	}
	if (changes.end !== undefined) {
		updates.push(setCalendarField('calendar:End', { End: changes.end }));
	}
	if (changes.location !== undefined) {
		updates.push(
			changes.location
				? setCalendarField('calendar:EnhancedLocation', {
						Location: {
							__type: 'EnhancedLocation:#Exchange',
							DisplayName: changes.location
						}
					})
				: deleteCalendarField('calendar:EnhancedLocation')
		);
	}
	if (changes.required !== undefined) {
		updates.push(
			setCalendarField('calendar:RequiredAttendees', {
				RequiredAttendees: attendeeList(changes.required)
			})
		);
	}
	if (changes.optional !== undefined) {
		updates.push(
			changes.optional.length
				? setCalendarField('calendar:OptionalAttendees', {
						OptionalAttendees: attendeeList(changes.optional)
					})
				: deleteCalendarField('calendar:OptionalAttendees')
		);
	}
	return envelope('UpdateItem', {
		MessageDisposition: 'SaveOnly',
		ConflictResolution: 'AutoResolve',
		SendCalendarInvitationsOrCancellations: send,
		ItemChanges: [
			{
				__type: 'ItemChange:#Exchange',
				ItemId: { __type: 'ItemId:#Exchange', Id: item.id, ChangeKey: item.changeKey },
				Updates: updates
			}
		]
	});
}

export function cancelMeeting(item: CalendarItemId, html: string): Record<string, unknown> {
	return envelope('CreateItem', {
		MessageDisposition: 'SendAndSaveCopy',
		Items: [
			{
				__type: 'CancelCalendarItem:#Exchange',
				ReferenceItemId: { __type: 'ItemId:#Exchange', Id: item.id, ChangeKey: item.changeKey },
				NewBodyContent: { __type: 'BodyContentType:#Exchange', BodyType: 'HTML', Value: html }
			}
		]
	});
}

const utcDateTime = (iso: string) => new Date(iso).toISOString().slice(0, 19);

export function getUserAvailability(
	addresses: string[],
	start: string,
	end: string
): Record<string, unknown> {
	return envelope('GetUserAvailability', {
		TimeZone: {
			__type: 'SerializableTimeZone:#Exchange',
			Bias: 0,
			StandardTime: {
				__type: 'SerializableTimeZoneTime:#Exchange',
				Bias: 0,
				Time: '02:00:00',
				DayOrder: 1,
				Month: 3,
				DayOfWeek: 0
			},
			DaylightTime: {
				__type: 'SerializableTimeZoneTime:#Exchange',
				Bias: 0,
				Time: '02:00:00',
				DayOrder: 1,
				Month: 10,
				DayOfWeek: 0
			}
		},
		MailboxDataArray: addresses.map((Address) => ({
			__type: 'MailboxData:#Exchange',
			Email: { __type: 'EmailAddress:#Exchange', Address },
			AttendeeType: 'Required',
			ExcludeConflicts: false
		})),
		FreeBusyViewOptions: {
			__type: 'FreeBusyViewOptions:#Exchange',
			TimeWindow: {
				__type: 'Duration:#Exchange',
				StartTime: utcDateTime(start),
				EndTime: utcDateTime(end)
			},
			MergedFreeBusyIntervalInMinutes: 30,
			RequestedView: 'FreeBusy'
		}
	});
}
