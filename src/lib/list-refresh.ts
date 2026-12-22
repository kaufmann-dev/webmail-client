import type { ListFilter, MessagePage, MessageSummary } from './mail-types';

const time = (message: MessageSummary) => Date.parse(message.date) || 0;

/**
 * The messages to show when a new list of the view on screen arrives (a refresh, or its late
 * stage): its first page; the shown messages of accounts it still waits for, until they answer;
 * after "Load more" (`keepBelow`), the shown messages below its first page, so the place in the
 * list stays; and the `open` message, which a filtered view keeps while it is read.
 *
 * What is below the page goes by place in the list, not by date: over IMAP a message moved into a
 * folder is listed by its arrival there but keeps its older date.
 */
export function refreshedMessages(
	next: MessagePage,
	shown: MessageSummary[],
	keepBelow: boolean,
	open: string | null
): MessageSummary[] {
	const pending = new Set(next.pending);
	const fresh = new Set(next.messages.map((m) => m.ref));
	const end = shown.findLastIndex((m) => fresh.has(m.ref)) + 1;
	const below = keepBelow && next.nextCursor !== null ? shown.slice(end) : [];
	const kept = (below.length ? shown.slice(0, end) : shown).filter(
		(m) => !fresh.has(m.ref) && (m.ref === open || pending.has(m.accountId))
	);
	if (!below.length && !kept.length) return next.messages;
	const messages = [...next.messages, ...below];
	for (const message of kept) {
		const older = messages.findIndex((m) => time(m) < time(message));
		messages.splice(older < 0 ? messages.length : older, 0, message);
	}
	return messages;
}

/**
 * The messages as displayed, so each date header appears once. Only for display: paging and
 * `refreshedMessages` need the server's order.
 */
export function newestFirst(messages: MessageSummary[]): MessageSummary[] {
	return messages.toSorted((a, b) => time(b) - time(a));
}

/** Whether a message belongs in a list with `filter`, given its current flags. */
export function matchesFilter(message: MessageSummary, filter: ListFilter): boolean {
	if (filter === 'unread') return message.unread;
	if (filter === 'starred') return message.starred;
	return true;
}

interface Mailboxes {
	unread: Record<string, number | null>;
	folders: Record<string, unknown[]>;
}

/**
 * Folders and unread counts to show when new ones arrive: accounts the new ones leave out (slow to
 * answer this time) keep what was shown for them, as long as they still exist.
 */
export function keptMailboxes<T extends Mailboxes>(
	next: T,
	shown: T | null,
	accountIds: string[]
): T {
	if (!shown) return next;
	const missing = accountIds.filter((id) => !(id in next.folders) && id in shown.folders);
	if (!missing.length) return next;
	return {
		...next,
		unread: { ...next.unread, ...Object.fromEntries(missing.map((id) => [id, shown.unread[id]])) },
		folders: {
			...next.folders,
			...Object.fromEntries(missing.map((id) => [id, shown.folders[id]]))
		}
	};
}
