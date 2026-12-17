import { afterEach, describe, expect, it, vi } from 'vitest';
import { MailError, MessageGoneError } from '../errors';
import type { MailAccount } from '../types';
import { availabilityOf, eventDetailOf } from './calendar';
import { check, failed } from './client';
import { buildFolders } from './folders';
import { attachmentsOf, firstItem, itemsOf, MESSAGE_TYPES, partIdOf, summaryOf } from './items';
import { getAttachments } from './messages';
import { normalizeOwaBody } from './owa-normalize';
import { owaFieldUri } from './owa-requests';
import * as request from './requests';
import { child, list, text } from './xml';

vi.mock('../credentials', () => ({
	mailAuth: vi.fn(async () => ({ user: 'CORP\\alice', pass: 'secret' }))
}));

vi.mock('../account-status', () => ({
	clearAccountError: vi.fn(async () => {}),
	recordAccountError: vi.fn(async () => {})
}));

import {
	fetchOwaFileAttachment,
	forgetOwaSession,
	owaOperation,
	OwaSignInError,
	signInOwa,
	testOwaOperation
} from './owa';

function responseWithCookies(body: BodyInit | null, init: ResponseInit, cookies: string[] = []) {
	const headers = new Headers(init.headers);
	for (const cookie of cookies) headers.append('set-cookie', cookie);
	return new Response(body, { ...init, headers });
}

function makeOwaAccount(id = 'acc-owa'): MailAccount {
	return {
		id,
		userId: 'user-1',
		provider: 'exchange',
		email: 'alice@company.org',
		displayName: 'Alice',
		label: 'Work',
		color: 'blue',
		signature: null,
		font: null,
		replyStyle: 'standard',
		sortOrder: 0,
		secret: 'sealed',
		server: 'webmail.company.org',
		username: 'CORP\\alice',
		exchangeTransport: 'owa',
		lastError: null,
		createdAt: new Date(),
		updatedAt: new Date()
	};
}

describe('normalizeOwaBody', () => {
	it('normalizes FindFolder JSON for buildFolders including hidden extended properties', () => {
		const body = normalizeOwaBody({
			__type: 'FindFolderResponse:#Exchange',
			ResponseMessages: {
				Items: [
					{
						__type: 'FindFolderResponseMessage:#Exchange',
						ResponseClass: 'Success',
						ResponseCode: 'NoError',
						RootFolder: {
							IncludesLastItemInRange: true,
							Folders: [
								{
									__type: 'Folder:#Exchange',
									FolderId: { Id: 'in' },
									ParentFolderId: { Id: 'root' },
									DisplayName: 'Posteingang',
									FolderClass: 'IPF.Note'
								},
								{
									__type: 'Folder:#Exchange',
									FolderId: { Id: 'sub' },
									ParentFolderId: { Id: 'in' },
									DisplayName: 'Projekte',
									FolderClass: 'IPF.Note'
								},
								{
									__type: 'Folder:#Exchange',
									FolderId: { Id: 'hid' },
									ParentFolderId: { Id: 'root' },
									DisplayName: 'Hidden',
									FolderClass: 'IPF.Note',
									ExtendedProperty: [
										{
											ExtendedFieldURI: { PropertyTag: '0x10f4', PropertyType: 'Boolean' },
											Value: true
										}
									]
								}
							]
						}
					}
				]
			}
		});
		const [message] = list(child(body, 'ResponseMessages')?.ResponseMessage);
		const folders = list(child(child(message, 'RootFolder'), 'Folders')?.Folder);
		const result = buildFolders(
			folders,
			new Map([
				['msgfolderroot', 'root'],
				['inbox', 'in']
			])
		);
		expect(result.folders).toEqual([
			{ path: 'Posteingang', name: 'Posteingang', depth: 0, role: 'inbox' },
			{ path: 'Posteingang/Projekte', name: 'Projekte', depth: 1, role: null }
		]);
	});

	it('normalizes GetItem JSON messages, attachments, and mixed ResponseMessages in order', () => {
		const body = normalizeOwaBody({
			__type: 'GetItemResponse:#Exchange',
			ResponseMessages: {
				Items: [
					{
						__type: 'ItemInfoResponseMessage:#Exchange',
						ResponseClass: 'Success',
						ResponseCode: 'NoError',
						Items: [
							{
								__type: 'Message:#Exchange',
								ItemId: { Id: 'A1', ChangeKey: 'CQ' },
								Subject: 'Budget',
								DateTimeReceived: '2026-10-12T08:30:00Z',
								HasAttachments: true,
								IsDraft: false,
								IsRead: false,
								Flag: { FlagStatus: 'Flagged' },
								From: {
									Mailbox: {
										Name: 'Office',
										EmailAddress: 'office@example.org',
										RoutingType: 'SMTP'
									}
								},
								ToRecipients: [{ Name: 'A', EmailAddress: 'a@example.org' }],
								Body: { BodyType: 'HTML', Value: '<p>Hello</p>' },
								Attachments: [
									{
										__type: 'FileAttachment:#Exchange',
										AttachmentId: { Id: 'att1' },
										Name: 'Plan.pdf',
										ContentType: 'application/pdf',
										Size: 1234,
										IsInline: false
									},
									{
										__type: 'ItemAttachment:#Exchange',
										AttachmentId: { Id: 'att2' },
										Name: 'Fwd: Note',
										Size: 55,
										IsInline: false
									}
								]
							}
						]
					},
					{
						__type: 'ItemInfoResponseMessage:#Exchange',
						ResponseClass: 'Error',
						ResponseCode: 'ErrorItemNotFound',
						MessageText: 'gone'
					}
				]
			}
		});
		const messages = list(child(body, 'ResponseMessages')?.ResponseMessage);
		expect(messages).toHaveLength(2);
		expect(failed(messages[0])).toBe(false);
		const item = firstItem(messages[0])!;
		expect(item.type).toBe('Message');
		expect(text(item.node.Body)).toBe('<p>Hello</p>');
		expect(summaryOf('acc', 'Inbox', item.node, 1)).toMatchObject({
			subject: 'Budget',
			unread: true,
			starred: true,
			hasAttachments: true,
			to: [{ name: 'A', address: 'a@example.org' }]
		});
		expect(attachmentsOf(item.node).map((a) => [a.name, a.contentType, a.item])).toEqual([
			['Plan.pdf', 'application/pdf', false],
			['Fwd: Note', 'message/rfc822', true]
		]);
		expect(() => check(messages[1])).toThrow(new MessageGoneError());
	});

	it('maps OWA meeting message contract types to EWS XML element names', () => {
		const body = normalizeOwaBody({
			ResponseMessages: {
				Items: [
					{
						ResponseClass: 'Success',
						Items: [
							{ __type: 'MeetingRequestMessageType:#Exchange', ItemId: { Id: 'M1' } },
							{ __type: 'MeetingResponseMessageType:#Exchange', ItemId: { Id: 'M2' } },
							{ __type: 'MeetingCancellationMessageType:#Exchange', ItemId: { Id: 'M3' } }
						]
					}
				]
			}
		});
		const [message] = list(child(body, 'ResponseMessages')?.ResponseMessage);
		const types = itemsOf(child(message, 'Items')).map((entry) => entry.type);
		expect(types).toEqual(['MeetingRequest', 'MeetingResponse', 'MeetingCancellation']);
		expect(types.every((t) => MESSAGE_TYPES.has(t))).toBe(true);
	});

	it('normalizes CalendarItem location, own answer, free/busy, and attendees for eventDetailOf', () => {
		const body = normalizeOwaBody({
			ResponseMessages: {
				Items: [
					{
						ResponseClass: 'Success',
						Items: [
							{
								__type: 'CalendarItem:#Exchange',
								ItemId: { Id: 'E1', ChangeKey: 'K1' },
								Subject: 'Schulung',
								Body: { BodyType: 'HTML', Value: '<p>Agenda</p>' },
								Start: '2026-11-12T08:00:00Z',
								End: '2026-11-12T11:00:00Z',
								Location: { __type: 'EnhancedLocation:#Exchange', DisplayName: 'Raum 3' },
								IsMeeting: true,
								ResponseType: 'Organizer',
								CalendarItemType: 'Single',
								FreeBusyType: 'Tentative',
								Organizer: { Mailbox: { Name: 'Alice', EmailAddress: 'alice@company.org' } },
								RequiredAttendees: [
									{
										Mailbox: { Name: 'Alice', EmailAddress: 'Alice@company.org' },
										ResponseType: 'Unknown'
									},
									{
										Mailbox: { EmailAddress: 'alex@example.org' },
										ResponseType: 'Accept',
										LastResponseTime: '2026-11-03T10:15:00Z'
									}
								],
								OptionalAttendees: [
									{
										Mailbox: { EmailAddress: 'lea@example.org' },
										ResponseType: 'Decline'
									}
								]
							}
						]
					}
				]
			}
		});
		const [message] = list(child(body, 'ResponseMessages')?.ResponseMessage);
		const detail = eventDetailOf('acc', firstItem(message)!.node);
		expect(detail).toMatchObject({
			id: 'E1',
			title: 'Schulung',
			location: 'Raum 3',
			description: 'Agenda',
			organizedByYou: true,
			ownStatus: null,
			showAs: 'tentative',
			attendees: [
				{
					address: 'alex@example.org',
					role: 'required',
					status: 'accepted',
					repliedAt: '2026-11-03T10:15:00.000Z'
				},
				{
					address: 'lea@example.org',
					role: 'optional',
					status: 'declined',
					repliedAt: null
				}
			]
		});
	});

	it('normalizes GetUserAvailability and ResolveNames responses', () => {
		const availability = normalizeOwaBody({
			FreeBusyResponseArray: [
				{
					ResponseMessage: { ResponseClass: 'Success', ResponseCode: 'NoError' },
					FreeBusyView: {
						FreeBusyViewType: 'FreeBusy',
						CalendarEventArray: [
							{
								StartTime: '2026-10-20T08:00:00',
								EndTime: '2026-10-20T09:00:00',
								BusyType: 'Busy'
							}
						]
					}
				},
				{
					ResponseMessage: {
						ResponseClass: 'Error',
						ResponseCode: 'ErrorMailRecipientNotFound'
					}
				}
			]
		});
		expect(availabilityOf(availability, ['a@example.org', 'b@example.org'])).toEqual([
			{
				address: 'a@example.org',
				busy: [
					{
						start: '2026-10-20T08:00:00.000Z',
						end: '2026-10-20T09:00:00.000Z',
						tentative: false
					}
				]
			},
			{ address: 'b@example.org', busy: null }
		]);

		const resolved = normalizeOwaBody({
			ResponseMessages: {
				Items: [
					{
						ResponseClass: 'Success',
						ResolutionSet: {
							Resolutions: [{ Mailbox: { EmailAddress: 'alice@company.org' } }]
						}
					}
				]
			}
		});
		const [msg] = list(child(resolved, 'ResponseMessages')?.ResponseMessage);
		const first = child(child(msg, 'ResolutionSet'), 'Resolution');
		expect(text(child(first, 'Mailbox')?.EmailAddress)).toBe('alice@company.org');
	});
});

describe('owa requests', () => {
	it('maps PropertyUriEnum overrides and strips namespace prefixes', () => {
		expect(owaFieldUri('item:LastModifiedTime')).toBe('ItemLastModifiedTime');
		expect(owaFieldUri('item:ParentFolderId')).toBe('ItemParentId');
		expect(owaFieldUri('folder:DisplayName')).toBe('FolderDisplayName');
		expect(owaFieldUri('folder:ParentFolderId')).toBe('ParentFolderId');
		expect(owaFieldUri('message:IsRead')).toBe('IsRead');
		expect(owaFieldUri('calendar:Location')).toBe('EnhancedLocation');
	});

	it('builds WCF DataContract JSON payloads for folders, searches, items, and calendar calls', () => {
		const created = request.createFolder('Projects', 'F1');
		expect(created.action).toBe('CreateFolder');
		expect((created.owa.Body as Record<string, unknown>).ParentFolderId).toEqual({
			__type: 'TargetFolderId:#Exchange',
			BaseFolderId: { __type: 'FolderId:#Exchange', Id: 'F1' }
		});

		const search = request.findItems(
			'F1',
			{ query: '"Rest auth" ELAK', from: 'Knapp', subject: 'Fehler', unread: true },
			10,
			25
		);
		expect(search.action).toBe('FindItem');
		const searchBody = search.owa.Body as Record<string, unknown>;
		expect(searchBody.QueryString).toBeUndefined();
		const contains = (Item: Record<string, unknown>, Value: string) => ({
			__type: 'Contains:#Exchange',
			Item,
			Constant: { __type: 'Constant:#Exchange', Value },
			ContainmentMode: 'Substring',
			ContainmentComparison: 'IgnoreCase'
		});
		const field = (FieldURI: string) => ({ __type: 'PropertyUri:#Exchange', FieldURI });
		const tag = (PropertyTag: string) => ({
			__type: 'ExtendedPropertyUri:#Exchange',
			PropertyTag,
			PropertyType: 'String'
		});
		const from = ['0x0042', '0x5D02', '0x0C1A', '0x5D01'].map(tag);
		const anywhere = [field('Subject'), field('Body'), ...from, tag('0x0E04'), tag('0x0E03')];
		const conditions = (searchBody.Restriction as { Item: { __type: string; Items: unknown[] } })
			.Item.Items;
		expect(conditions.slice(0, 4)).toEqual([
			{ __type: 'Or:#Exchange', Items: anywhere.map((path) => contains(path, 'Rest auth')) },
			{ __type: 'Or:#Exchange', Items: anywhere.map((path) => contains(path, 'ELAK')) },
			{ __type: 'Or:#Exchange', Items: from.map((path) => contains(path, 'Knapp')) },
			contains(field('Subject'), 'Fehler')
		]);
		expect(conditions).toHaveLength(5);

		const view = request.calendarView('2026-11-02T00:00:00.000Z', '2026-11-09T00:00:00.000Z', 50);
		expect((view.owa.Body as Record<string, unknown>).Paging).toEqual({
			__type: 'CalendarPageView:#Exchange',
			StartDate: '2026-11-02T00:00:00.000Z',
			EndDate: '2026-11-09T00:00:00.000Z',
			MaxEntriesReturned: 50
		});

		const updateFlags = request.updateItems([
			{ id: 'M1', type: 'MeetingRequest', fields: [request.setIsRead(true)] }
		]);
		const itemChanges = (updateFlags.owa.Body as Record<string, unknown>).ItemChanges as {
			Updates: { Item: { __type: string; IsRead: boolean } }[];
		}[];
		expect(itemChanges[0].Updates[0].Item).toEqual({
			__type: 'MeetingRequestMessageType:#Exchange',
			IsRead: true
		});

		const meetingUpdate = request.updateMeeting(
			{ id: 'C1', changeKey: 'K1' },
			{ location: 'Room 3' }
		);
		const updateBody = meetingUpdate.owa.Body as Record<string, unknown>;
		expect(updateBody.SendCalendarInvitationsOrCancellations).toBe('SendToAllAndSaveCopy');
		expect(updateBody.ItemChanges).toEqual([
			{
				__type: 'ItemChange:#Exchange',
				ItemId: { __type: 'ItemId:#Exchange', Id: 'C1', ChangeKey: 'K1' },
				Updates: [
					{
						__type: 'SetItemField:#Exchange',
						Path: { __type: 'PropertyUri:#Exchange', FieldURI: 'EnhancedLocation' },
						Item: {
							__type: 'CalendarItem:#Exchange',
							Location: { __type: 'EnhancedLocation:#Exchange', DisplayName: 'Room 3' }
						}
					}
				]
			}
		]);

		const avail = request.getUserAvailability(
			['a@example.org'],
			'2026-10-20T00:00:00Z',
			'2026-10-21T00:00:00Z'
		);
		const tz = (avail.owa.Body as Record<string, unknown>).TimeZone as {
			StandardTime: { DayOfWeek: number };
			DaylightTime: { DayOfWeek: number };
		};
		expect(tz.StandardTime.DayOfWeek).toBe(0);
		expect(tz.DaylightTime.DayOfWeek).toBe(0);

		// OWA fails to deserialize GetAttachment with any AttachmentShape.
		const attachments = request.getAttachments(['att1']);
		expect(attachments.owa.Body).toEqual({
			__type: 'GetAttachmentRequest:#Exchange',
			AttachmentIds: [{ __type: 'AttachmentId:#Exchange', Id: 'att1' }]
		});
	});
});

describe('owa client', () => {
	afterEach(() => {
		// Still under the test's fetch stub, which receives the sign-out of a cached session.
		forgetOwaSession('acc-owa');
		forgetOwaSession('acc-owa-item');
		vi.unstubAllGlobals();
	});

	it('signs in through /owa/auth.owa with PBack=0 and follows /owa/ for X-OWA-CANARY', async () => {
		const calls: { url: string; init?: RequestInit }[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string, init?: RequestInit) => {
				calls.push({ url, init });
				if (url.endsWith('/owa/auth.owa')) {
					return responseWithCookies(
						null,
						{ status: 302, headers: { location: 'https://webmail.company.org/owa/' } },
						['cadata=tok1; Path=/; Secure', 'cadataKey=k1; Path=/']
					);
				}
				return responseWithCookies('<html></html>', { status: 200 }, [
					'X-OWA-CANARY=canary-1; Path=/'
				]);
			})
		);

		const session = await signInOwa({
			server: 'webmail.company.org',
			user: 'CORP\\alice',
			pass: 'secret'
		});
		expect(session.canary).toBe('canary-1');
		expect(calls).toHaveLength(2);
		expect(calls[0].url).toBe('https://webmail.company.org/owa/auth.owa');
		expect((calls[0].init?.headers as Record<string, string>).Cookie).toBe('PBack=0');
		expect(String(calls[0].init?.body)).toContain('username=CORP%5Calice');
		expect(calls[1].url).toBe('https://webmail.company.org/owa/');
		expect((calls[1].init?.headers as Record<string, string>).Cookie).toContain('cadata=tok1');
	});

	it('reports why Exchange could not open the mailbox after accepting the password', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) =>
				url.endsWith('/owa/auth.owa')
					? responseWithCookies(null, { status: 302, headers: { location: '/owa/' } }, [
							'cadata=tok; Path=/'
						])
					: responseWithCookies(null, {
							status: 302,
							headers: {
								location:
									'/owa/auth/errorfe.aspx?httpCode=500&owaError=Microsoft.Exchange.Data.Storage.TooManyObjectsOpenedException&inex=Microsoft.Mapi.MapiExceptionSessionLimit'
							}
						})
			)
		);
		await expect(
			signInOwa({ server: 'webmail.company.org', user: 'CORP\\alice', pass: 'secret' })
		).rejects.toThrow(
			'Exchange OWA could not open the mailbox (Microsoft.Mapi.MapiExceptionSessionLimit).'
		);
	});

	it('signs out of connection tests and of forgotten sessions', async () => {
		const signOuts: string[] = [];
		let logins = 0;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string, init?: RequestInit) => {
				if (url.endsWith('/owa/auth.owa')) {
					logins++;
					return responseWithCookies(null, { status: 302, headers: { location: '/owa/' } }, [
						`cadata=tok-${logins}; Path=/`,
						`X-OWA-CANARY=can-${logins}; Path=/`
					]);
				}
				if (url.endsWith('/owa/logoff.owa')) {
					signOuts.push((init?.headers as Record<string, string>).Cookie);
					return new Response(null, {
						status: 302,
						headers: { location: '/owa/auth/logoff.aspx' }
					});
				}
				return Response.json({
					Body: { ResponseMessages: { Items: [{ ResponseClass: 'Success' }] } }
				});
			})
		);
		const target = { server: 'webmail.company.org', user: 'CORP\\alice', pass: 'secret' };
		const payload = request.distinguishedFolders(['inbox']).owa;

		await testOwaOperation(target, 'GetFolder', payload);
		expect(signOuts).toEqual(['cadata=tok-1; X-OWA-CANARY=can-1']);

		await owaOperation('acc-owa', target, 'GetFolder', payload);
		expect(signOuts).toHaveLength(1);
		forgetOwaSession('acc-owa');
		expect(signOuts).toEqual([
			'cadata=tok-1; X-OWA-CANARY=can-1',
			'cadata=tok-2; X-OWA-CANARY=can-2'
		]);
	});

	it('throws OwaSignInError when auth.owa redirects back to logon.aspx', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () =>
				responseWithCookies(null, {
					status: 302,
					headers: { location: '/owa/auth/logon.aspx?reason=2' }
				})
			)
		);
		await expect(
			signInOwa({ server: 'webmail.company.org', user: 'CORP\\alice', pass: 'wrong' })
		).rejects.toThrow(OwaSignInError);
	});

	it('caches sessions, deduplicates concurrent logins, and retries once on 440 or InvalidCanary', async () => {
		let logins = 0;
		let serviceCalls = 0;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				if (url.endsWith('/owa/auth.owa')) {
					logins++;
					return responseWithCookies(null, { status: 302, headers: { location: '/owa/' } }, [
						`cadata=tok-${logins}; Path=/`,
						`X-OWA-CANARY=can-${logins}; Path=/`
					]);
				}
				serviceCalls++;
				if (serviceCalls === 3) {
					return new Response('', { status: 440 });
				}
				return responseWithCookies(
					JSON.stringify({
						Body: {
							ResponseMessages: {
								Items: [{ ResponseClass: 'Success', ResponseCode: 'NoError' }]
							}
						}
					}),
					{ status: 200 },
					serviceCalls === 1 ? ['X-OWA-CANARY=can-rotated; Path=/'] : []
				);
			})
		);

		const target = { server: 'webmail.company.org', user: 'CORP\\alice', pass: 'secret' };
		const probe = request.inboxUnread();
		const [first, second] = await Promise.all([
			owaOperation('acc-owa', target, probe.action, probe.owa),
			owaOperation('acc-owa', target, probe.action, probe.owa)
		]);
		expect(logins).toBe(1);
		expect(list(child(first, 'ResponseMessages')?.ResponseMessage)).toHaveLength(1);
		expect(list(child(second, 'ResponseMessages')?.ResponseMessage)).toHaveLength(1);

		// Third service call gets 440, triggers a single re-login, and succeeds on retry.
		const retried = await owaOperation('acc-owa', target, probe.action, probe.owa);
		expect(logins).toBe(2);
		expect(serviceCalls).toBe(4);
		expect(list(child(retried, 'ResponseMessages')?.ResponseMessage)).toHaveLength(1);
	});

	it('surfaces JsonFaultBody errors cleanly', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				if (url.endsWith('/owa/auth.owa')) {
					return responseWithCookies(null, { status: 302, headers: { location: '/owa/' } }, [
						'cadata=tok; Path=/',
						'X-OWA-CANARY=can; Path=/'
					]);
				}
				return new Response(
					JSON.stringify({
						__type: 'JsonFaultResponse:#Exchange',
						Body: { __type: 'JsonFaultBody:#Exchange', FaultMessage: 'Schema validation failed' }
					}),
					{ status: 500 }
				);
			})
		);
		const probe = request.inboxUnread();
		await expect(
			owaOperation(
				'acc-owa',
				{ server: 'webmail.company.org', user: 'CORP\\alice', pass: 'secret' },
				probe.action,
				probe.owa
			)
		).rejects.toThrow(new MailError('Exchange: Schema validation failed', 502));
	});

	it('downloads file attachments from /owa/service.svc/s/GetFileAttachment and retries on 440', async () => {
		let downloads = 0;
		let logins = 0;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				if (url.endsWith('/owa/auth.owa')) {
					logins++;
					return responseWithCookies(null, { status: 302, headers: { location: '/owa/' } }, [
						`cadata=tok-${logins}; Path=/`,
						`X-OWA-CANARY=can-${logins}; Path=/`
					]);
				}
				downloads++;
				if (downloads === 1) return new Response('', { status: 440 });
				return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
			})
		);

		const bytes = await fetchOwaFileAttachment(makeOwaAccount(), 'att/1+');
		expect(bytes).toEqual(Buffer.from([1, 2, 3, 4]));
		expect(logins).toBe(2);
		expect(downloads).toBe(2);
	});

	it('downloads attached items as .eml, since GetAttachment leaves out their MIME source', async () => {
		const eml = 'Subject: Re: Dienstantritt\r\n\r\nHallo\r\n';
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				if (url.endsWith('/owa/auth.owa')) {
					return responseWithCookies(null, { status: 302, headers: { location: '/owa/' } }, [
						'cadata=tok; Path=/',
						'X-OWA-CANARY=can; Path=/'
					]);
				}
				if (url.includes('action=GetAttachment')) {
					return Response.json({
						Body: {
							ResponseMessages: {
								Items: [
									{
										__type: 'AttachmentInfoResponseMessage:#Exchange',
										ResponseClass: 'Success',
										ResponseCode: 'NoError',
										Attachments: [
											{
												__type: 'ItemAttachment:#Exchange',
												AttachmentId: { Id: 'att-item' },
												Name: 'Re: Dienstantritt',
												EmbeddedItemClass: 'IPM.Note',
												Item: null
											}
										]
									}
								]
							}
						}
					});
				}
				if (url.includes('/s/GetFileAttachment?id=att-item')) return new Response(eml);
				return new Response('', { status: 404 });
			})
		);

		const [attachment] = await getAttachments(makeOwaAccount('acc-owa-item'), [
			partIdOf('att-item')
		]);
		expect(attachment.contentType).toBe('message/rfc822');
		expect(attachment.content.toString()).toBe(eml);
	});
});
