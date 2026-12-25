<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { afterNavigate, goto, invalidate, preloadData } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { ResolvedPathname } from '$app/types';
	import { navigating, page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import Archive from '@lucide/svelte/icons/archive';
	import Inbox from '@lucide/svelte/icons/inbox';
	import Mail from '@lucide/svelte/icons/mail';
	import MailOpen from '@lucide/svelte/icons/mail-open';
	import Menu from '@lucide/svelte/icons/menu';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Search from '@lucide/svelte/icons/search';
	import ShieldAlert from '@lucide/svelte/icons/shield-alert';
	import Star from '@lucide/svelte/icons/star';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import X from '@lucide/svelte/icons/x';
	import FolderDialog, { type FolderRequest } from '#lib/components/mail/folder-dialog.svelte';
	import MailSidebar from '#lib/components/mail/mail-sidebar.svelte';
	import MessageList from '#lib/components/mail/message-list.svelte';
	import MessageReader from '#lib/components/mail/message-reader.svelte';
	import MoveMenu from '#lib/components/mail/move-menu.svelte';
	import TooltipButton from '#lib/components/tooltip-button.svelte';
	import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Checkbox } from '#lib/components/ui/checkbox/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Kbd } from '#lib/components/ui/kbd/index.js';
	import * as Sheet from '#lib/components/ui/sheet/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import { isWithin, movedPath, renamedPath } from '#lib/folder-tree.js';
	import { postAction } from '#lib/form-action.js';
	import { scrollEdges } from '#lib/scroll-edges.js';
	import {
		narrowedScope,
		scopeIds,
		singleAccount,
		switchedFolder,
		viewedRole
	} from '#lib/mail-scope.js';
	import {
		FOLDER_ROLE_LABELS,
		LIST_FILTERS,
		type MessageDetail,
		type MessagePage,
		type MessageSummary
	} from '#lib/mail-types.js';
	import {
		keptMailboxes,
		matchesFilter,
		newestFirst,
		refreshedMessages
	} from '#lib/list-refresh.js';
	import { mailActions, type Change, type Flags } from '#lib/mail-actions.svelte.js';
	import { canMoveTo, moveDestinations, type MoveDestination } from '#lib/move-targets.js';
	import { leavingDrafts } from '#lib/outbox.js';
	import { streamed } from '#lib/streamed.svelte.js';
	import type { PageData } from './$types';

	let { data } = $props();

	type Mailboxes = Awaited<PageData['mailboxes']>;

	// Held as stable references: opening a message replaces `data` but not these. The first page
	// streams them in; accounts that answered late replace them once they arrive.
	const listData = $derived(streamed(data.list));
	const lateListData = $derived(streamed(data.lateList));
	const list = $derived(lateListData.current ?? listData.current);
	const mailboxesData = $derived(streamed(data.mailboxes));
	const lateMailboxesData = $derived(streamed(data.lateMailboxes));
	// What the sidebar showed last: new mailboxes that leave out a slow account keep its folders
	// and count until it answers. Plain, so updating it triggers nothing.
	let shownMailboxes: Mailboxes | null = null;
	const mailboxes = $derived.by(() => {
		const next = lateMailboxesData.current ?? mailboxesData.current;
		if (!next) return null;
		shownMailboxes = keptMailboxes(
			next,
			shownMailboxes,
			data.accounts.map((a) => a.id)
		);
		return shownMailboxes;
	});
	const folders = $derived(mailboxes?.folders ?? {});
	const serverUnread = $derived(mailboxes?.unread ?? {});
	const opened = $derived(data.message);

	const accountsById = $derived(new Map(data.accounts.map((a) => [a.id, a])));
	const role = $derived(viewedRole(data.scope, data.folder, folders));
	const title = $derived.by(() => {
		const folderName = role
			? FOLDER_ROLE_LABELS[role]
			: (folders[data.scope]?.find((f) => f.path === data.folder)?.name ?? data.folder);
		const ids = scopeIds(data.scope);
		const scopeName = !ids
			? 'All accounts'
			: ids.length > 1
				? `${ids.length} accounts`
				: accountsById.get(ids[0])?.label;
		return `${folderName} · ${scopeName ?? ''}`;
	});

	// While another folder or filter loads, it is highlighted already.
	const target = $derived(navigating.to?.route.id === page.route.id ? navigating.to : null);
	const activeScope = $derived(target?.params?.scope ?? data.scope);
	const activeFolder = $derived(target ? target.params?.folder || 'inbox' : data.folder);
	const activeFilter = $derived.by(() => {
		if (!target) return data.filter;
		const filter = target.url.searchParams.get('filter');
		return LIST_FILTERS.find((f) => f === filter) ?? 'all';
	});
	// Narrowing the accounts of the same view hides the others' messages at once while it loads.
	const narrowedTo = $derived.by(() => {
		if (!target || activeFolder !== data.folder || activeFilter !== data.filter) return null;
		if ((target.url.searchParams.get('q')?.trim() ?? '') !== data.query) return null;
		return narrowedScope(data.scope, activeScope, data.accounts);
	});
	const shownAccount = (accountId: string) => !narrowedTo || narrowedTo.has(accountId);
	// Folders still on their way: an account the first stage left out, until the late stage arrives.
	const foldersLoading = $derived.by(() => {
		const id = singleAccount(activeScope);
		return !mailboxes || (id !== null && !(id in folders) && !lateMailboxesData.done);
	});

	// The selection survives refreshes of the same list and resets in another folder, filter, or search.
	const listKey = $derived(JSON.stringify([data.scope, data.folder, data.filter, data.query]));

	const openRef = $derived(page.url.searchParams.get('m'));
	// A message being put away disappears before the navigation that closes it finishes.
	let closing = $state<string | null>(null);
	const shownRef = $derived(openRef === closing ? null : openRef);

	// The list shown last (after changes, in the server's order), for new lists of the same view; see
	// `refreshedMessages`.
	// Plain, so updating them triggers nothing.
	let shownKey = '';
	let shownMessages: MessageSummary[] = [];
	let shownCursor: string | null = null;
	let shownWaiting: string[] = [];
	/** "Load more" ran in this view; refreshes keep the pages it added. */
	let extended = false;

	interface ListView {
		messages: MessageSummary[];
		cursor: string | null;
		/** Accounts still loading that have nothing on screen yet. */
		waiting: string[];
	}

	// A new list from the server replaces the view; "Load more" appends locally. A new list of the
	// same view (a refresh, or its late stage) keeps what accounts it still waits for showed and,
	// after "Load more", the pages below its first one.
	let listView = $derived.by((): ListView => {
		if (!list) return { messages: [], cursor: null, waiting: [] };
		if (listKey !== shownKey) {
			return { messages: list.messages, cursor: list.nextCursor, waiting: list.pending };
		}
		const keepBelow = extended && list.nextCursor !== null;
		// A filtered view keeps the open message while it is read, though it no longer matches.
		const open = untrack(() => (data.filter === 'all' ? null : openRef));
		return {
			messages: refreshedMessages(list, shownMessages, extended, open),
			cursor: keepBelow ? shownCursor : list.nextCursor,
			waiting: list.pending.filter((id) => shownWaiting.includes(id))
		};
	});
	const loaded = $derived(listView.messages);
	const cursor = $derived(listView.cursor);
	let picked = $derived.by(() => {
		void listKey;
		return new Set<string>();
	});
	let loadingMore = $state(false);
	let sidebarOpen = $state(false);
	let shortcutsOpen = $state(false);
	let confirmDelete = $state<string[] | null>(null);
	let folderRequest = $state<FolderRequest | null>(null);
	let searchInput = $state<HTMLInputElement | null>(null);

	type MailAction = 'flag' | 'move' | 'delete';

	// The open message's detail is not reloaded, so the changes it may predate stay applied until
	// another message opens: those not yet settled when it opened, and those made while it is open.
	let openChanges = $derived.by(() => {
		void opened;
		return untrack(() => {
			const ref = page.url.searchParams.get('m');
			return ref ? unsettled(data.listedAt).filter((c) => c.refs.has(ref)) : [];
		});
	});

	function refresh(...ids: string[]) {
		for (const id of ids) invalidate(id);
	}

	let refreshing = $state(false);

	/** The refresh button: reloads the list and counts like the focus refresh, showing progress. */
	async function refreshNow() {
		if (refreshing) return;
		refreshing = true;
		try {
			await Promise.all([invalidate('mail:list'), invalidate('mail:counts')]);
		} finally {
			refreshing = false;
		}
	}

	const FOLDER_ACTIONS = {
		create: 'createFolder',
		rename: 'renameFolder',
		move: 'moveFolder',
		delete: 'deleteFolder'
	} as const;

	/** The open folder's path after `request`; the inbox when it was deleted or cannot be known. */
	function followedFolder(
		request: Exclude<FolderRequest, { kind: 'create' }>,
		value: string
	): string {
		const moved =
			request.kind === 'rename'
				? renamedPath(request.folder, value)
				: request.kind === 'move'
					? movedPath(request.folder, value || null, folders[request.accountId] ?? [])
					: null;
		return moved === null ? 'inbox' : moved + data.folder.slice(request.folder.path.length);
	}

	/**
	 * Runs a folder change; a renamed, moved, or deleted open folder is followed or left for the
	 * inbox. `value` is the new name, or the destination path when moving.
	 */
	async function changeFolder(request: FolderRequest, value: string) {
		folderRequest = null;
		const path = request.kind === 'create' ? (request.parent?.path ?? '') : request.folder.path;
		const { error } = await postAction(`${basePath}?/${FOLDER_ACTIONS[request.kind]}`, {
			account: request.accountId,
			path,
			...(request.kind === 'move' ? { parent: value } : { name: value })
		});
		if (error) {
			toast.error(error);
			return;
		}
		if (
			request.kind !== 'create' &&
			data.scope === request.accountId &&
			isWithin(data.folder, request.folder, folders[data.scope] ?? [])
		) {
			const folder = followedFolder(request, value);
			await goto(resolve('/(app)/mail/[scope]/[...folder]', { scope: data.scope, folder }), {
				replace: true
			});
		}
		refresh('mail:counts');
	}

	/** Changes that data loaded from `since` on may not show yet. */
	function unsettled(since: number) {
		return mailActions.changes.filter((c) => c.done === null || c.done >= since);
	}

	function withFlags<T extends MessageSummary>(message: T, applied: Change[]): T {
		let result = message;
		for (const change of applied) {
			if (change.refs.has(message.ref)) result = { ...result, ...change.flags };
		}
		return result;
	}

	const messages = $derived.by(() => {
		const applied = unsettled(data.listedAt);
		const gone = new Set(applied.flatMap((c) => [...c.removed]));
		const shown = loaded
			.filter((m) => !gone.has(m.ref) && !leavingDrafts.has(m.ref) && shownAccount(m.accountId))
			.map((m) => withFlags(m, applied))
			// Messages that stop matching the filter (read in Unread) leave once they are not open.
			.filter((m) => m.ref === shownRef || matchesFilter(m, data.filter));
		if (shownKey !== listKey) extended = false;
		shownKey = listKey;
		shownMessages = shown;
		shownCursor = listView.cursor;
		shownWaiting = listView.waiting;
		return newestFirst(shown);
	});

	const unread = $derived.by(() => {
		const counts = { ...serverUnread };
		for (const change of unsettled(data.countedAt)) {
			for (const [id, delta] of Object.entries(change.unread)) {
				const count = counts[id];
				if (count != null) counts[id] = Math.max(0, count + delta);
			}
		}
		return counts;
	});

	const shownSummary = $derived(messages.find((m) => m.ref === shownRef));
	// While narrowed accounts load, links already lead to the narrowed view, so following one does
	// not cancel the narrowing.
	const baseParams = $derived({
		scope: narrowedTo ? activeScope : data.scope,
		folder: data.folder
	});
	const basePath = $derived(resolve('/(app)/mail/[scope]/[...folder]', baseParams));
	const viewParams = $derived(
		narrowedTo && target ? target.url.searchParams : page.url.searchParams
	);

	function urlWith(updates: Record<string, string | null>): ResolvedPathname {
		const entries = Object.entries({
			...Object.fromEntries(viewParams),
			...updates
		}).filter((entry): entry is [string, string] => entry[1] !== null);
		const query = new URLSearchParams(entries).toString();
		return query ? resolve(`/(app)/mail/[scope]/[...folder]?${query}`, baseParams) : basePath;
	}

	/** Drafts open in the editor; other messages open in the reader. */
	const hrefFor = (message: MessageSummary) =>
		message.draft
			? resolve(`/(app)/compose?${new URLSearchParams({ draft: message.ref })}`)
			: urlWith({ m: message.ref });
	const closeHref = $derived(urlWith({ m: null }));

	async function loadMore() {
		if (!cursor) return;
		const base = list;
		loadingMore = true;
		const params = new URLSearchParams({
			scope: data.scope,
			folder: data.folder,
			filter: data.filter,
			cursor,
			...(data.query ? { q: data.query } : {})
		});
		try {
			const response = await fetch(`/api/messages?${params}`);
			if (!response.ok) throw new Error(await response.text());
			const next: MessagePage = await response.json();
			// A fresh list arrived meanwhile and starts over from the newest messages.
			if (list !== base) return;
			// Exchange searches page by position, so mail that arrived meanwhile can repeat rows.
			const shown = new Set(loaded.map((m) => m.ref));
			listView = {
				...listView,
				messages: [...loaded, ...next.messages.filter((m) => !shown.has(m.ref))],
				cursor: next.nextCursor
			};
			extended = true;
			for (const failure of next.errors) toast.error(failure.message);
		} catch {
			toast.error('Could not load more messages.');
		} finally {
			loadingMore = false;
		}
	}

	/** Gmail archives outside Inbox, Spam, and Trash by removing the Inbox label: the message stays. */
	function staysWhenArchived(message: MessageSummary): boolean {
		return (
			accountsById.get(message.accountId)?.provider === 'gmail' &&
			role !== 'inbox' &&
			role !== 'spam' &&
			role !== 'trash'
		);
	}

	/** Shows an action at once, runs it in the background, and undoes it if the server fails. */
	async function act(action: MailAction, refs: string[], fields: Record<string, string> = {}) {
		if (!refs.length) return;
		const targets = new Set(refs);
		const listed = messages.filter((m) => targets.has(m.ref));
		const staying = new Set(
			action === 'move' && fields.target === 'archive'
				? listed.filter(staysWhenArchived).map((m) => m.ref)
				: []
		);
		const removed = new Set(action === 'flag' ? [] : refs.filter((ref) => !staying.has(ref)));
		const flags: Flags = {};
		if (fields.seen) flags.unread = fields.seen === 'false';
		if (fields.flagged) flags.starred = fields.flagged === 'true';
		const unreadDelta: Record<string, number> = {};
		for (const message of listed) {
			let delta = 0;
			if (role === 'inbox') {
				const after = !removed.has(message.ref) && (flags.unread ?? message.unread);
				if (after !== message.unread) delta = after ? 1 : -1;
			} else if (action === 'move' && fields.target === 'inbox' && message.unread) delta = 1;
			if (delta) unreadDelta[message.accountId] = (unreadDelta[message.accountId] ?? 0) + delta;
		}
		const change: Change = { refs: targets, removed, flags, unread: unreadDelta, done: null };
		const oldest = Math.min(data.listedAt, data.countedAt);
		mailActions.changes = [
			...mailActions.changes.filter((c) => c.done === null || c.done >= oldest),
			change
		];
		if (removed.size) picked = new Set([...picked].filter((ref) => !removed.has(ref)));
		if (shownRef && targets.has(shownRef)) {
			if (!removed.has(shownRef)) openChanges = [...openChanges, change];
			// Moving, deleting, or marking unread puts the open message away.
			if (removed.has(shownRef) || flags.unread) {
				closing = shownRef;
				goto(closeHref, { replace: true, reset: false });
			}
		}
		if (staying.size) toast.success('Archived');

		const url = `${basePath}?/${action}`;
		const sent = mailActions.queue.then(() => postAction(url, { ...fields, ref: refs }));
		mailActions.queue = sent;
		const outcome = await sent;
		if (outcome.error !== null) {
			toast.error(outcome.error);
			mailActions.changes = mailActions.changes.filter((c) => c !== change);
			openChanges = openChanges.filter((c) => c !== change);
			refresh('mail:list', 'mail:counts');
			return;
		}
		change.done = Number(outcome.data.at);
		mailActions.changes = [...mailActions.changes];
		// Flag changes show in the list and counts already; the next scheduled refresh confirms them.
		if (removed.size) refresh('mail:list', 'mail:counts');
		else if (action !== 'flag') refresh('mail:counts');
	}

	/** Opening a message marks it read, in the background like any other action. */
	function markOpenedRead() {
		const ref = openRef;
		if (!ref) return;
		const listed = messages.find((m) => m.ref === ref);
		if (listed) {
			if (listed.unread) act('flag', [ref], { seen: 'true' });
			return;
		}
		opened?.then(
			(result) => {
				if (result.detail?.unread && openRef === ref) act('flag', [ref], { seen: 'true' });
			},
			() => {}
		);
	}

	/** The message below the open one loads ahead, so reading on (`j`) shows it at once. */
	function preloadNext() {
		const index = openRef ? messages.findIndex((m) => m.ref === openRef) : -1;
		const next = index >= 0 ? messages[index + 1] : undefined;
		if (next) preloadData(hrefFor(next)).catch(() => {});
	}

	afterNavigate(() => {
		closing = null;
		markOpenedRead();
		preloadNext();
	});

	// Messages that left the list (moved elsewhere, or beyond the first page after a refresh) drop out.
	const selected = $derived(new Set(messages.filter((m) => picked.has(m.ref)).map((m) => m.ref)));
	const selectedRefs = $derived([...selected]);
	const selectedMessages = $derived(messages.filter((m) => selected.has(m.ref)));
	const allSelected = $derived(messages.length > 0 && selected.size === messages.length);
	const allStarred = $derived(selectedMessages.every((m) => m.starred));

	const view = $derived({ role, folder: data.folder });
	const accountsOf = (refs: Iterable<string>) => {
		const wanted = new Set(refs);
		return new Set(messages.filter((m) => wanted.has(m.ref)).map((m) => m.accountId));
	};
	const selectedDestinations = $derived(moveDestinations(folders, accountsOf(selected), view));

	// Messages dragged onto a sidebar folder move there.
	let dragging = $state<string[] | null>(null);
	const dropAccepts = $derived.by(() => {
		if (!dragging) return null;
		const accountIds = accountsOf(dragging);
		return (destination: MoveDestination) => canMoveTo(destination, accountIds, view);
	});

	function dropOn(destination: MoveDestination) {
		const refs = dragging ?? [];
		// The dragged rows disappear at once, so their dragend may never fire.
		dragging = null;
		act('move', refs, { target: destination.key });
	}

	function openIndex(index: number) {
		const message = messages[index];
		if (message) goto(hrefFor(message), { reset: false });
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const target = event.target as HTMLElement;
		if (
			target.closest('input, textarea, select, [contenteditable], [role="dialog"], [role="menu"]')
		) {
			return;
		}
		const current = messages.findIndex((m) => m.ref === shownRef);
		const compose = (params: Record<string, string>) =>
			goto(resolve(`/(app)/compose?${new URLSearchParams(params)}`));
		if (/^[0-9]$/.test(event.key)) {
			// 0 shows all accounts; 1 to 9 show the accounts in their Settings order.
			const index = Number(event.key);
			const scope = index === 0 ? 'all' : data.accounts[index - 1]?.id;
			if (!scope || scope === data.scope) return;
			event.preventDefault();
			const folder = switchedFolder(role, scope, folders);
			goto(resolve('/(app)/mail/[scope]/[...folder]', { scope, folder }));
			return;
		}
		switch (event.key) {
			case 'j':
				openIndex(current + 1);
				break;
			case 'k':
				openIndex(Math.max(current - 1, 0));
				break;
			case 'c':
				goto(resolve('/(app)/compose'));
				break;
			case '/':
				searchInput?.focus();
				break;
			case '?':
				shortcutsOpen = true;
				break;
			case 'r':
				if (shownRef) compose({ reply: shownRef });
				break;
			case 'a':
				if (shownRef) compose({ reply: shownRef, all: '1' });
				break;
			case 'f':
				if (shownRef) compose({ forward: shownRef });
				break;
			case 'e':
				if (shownRef && role !== 'archive') act('move', [shownRef], { target: 'archive' });
				break;
			case '#':
				if (shownRef && role !== 'trash') act('move', [shownRef], { target: 'trash' });
				break;
			case 'u':
				if (shownRef) act('flag', [shownRef], { seen: 'false' });
				break;
			default:
				return;
		}
		event.preventDefault();
	}

	onMount(() => {
		// New mail: refresh while the tab is visible, and when it regains focus, but not when focus
		// only comes back from the message frame.
		const onRefresh = () => {
			if (document.visibilityState === 'visible') refresh('mail:list', 'mail:counts');
		};
		let inFrame = false;
		const onBlur = () => (inFrame = document.activeElement instanceof HTMLIFrameElement);
		const onFocus = () => {
			if (!inFrame) onRefresh();
			inFrame = false;
		};
		const timer = setInterval(onRefresh, 60_000);
		window.addEventListener('blur', onBlur);
		window.addEventListener('focus', onFocus);
		return () => {
			clearInterval(timer);
			window.removeEventListener('blur', onBlur);
			window.removeEventListener('focus', onFocus);
		};
	});

	const shortcuts = [
		['j / k', 'Next / previous message'],
		['r', 'Reply'],
		['a', 'Reply all'],
		['f', 'Forward'],
		['e', 'Archive'],
		['#', 'Move to trash'],
		['u', 'Mark unread'],
		['c', 'Compose'],
		['0', 'All accounts'],
		['1 – 9', 'Account 1 to 9'],
		['/', 'Search'],
		['?', 'Show shortcuts']
	];
</script>

<svelte:window {onkeydown} />
<svelte:head><title>{title} · Mail</title></svelte:head>

{#snippet sidebar(onnavigate?: () => void)}
	<MailSidebar
		accounts={data.accounts}
		{folders}
		loading={foldersLoading}
		{unread}
		scope={activeScope}
		folder={activeFolder}
		{onnavigate}
		accepts={dropAccepts}
		ondrop={dropOn}
		onfolder={(request) => {
			sidebarOpen = false;
			folderRequest = request;
		}}
	/>
{/snippet}

{#snippet reader(message: MessageSummary | MessageDetail)}
	<MessageReader
		{message}
		account={singleAccount(data.scope) ? undefined : accountsById.get(message.accountId)}
		destinations={moveDestinations(folders, new Set([message.accountId]), view)}
		{role}
		{closeHref}
		{hrefFor}
		onaction={(action, fields) => act(action, [message.ref], fields)}
		onrespond={async (response) => {
			const { error } = await postAction(`${basePath}?/respond`, { ref: message.ref, response });
			// Exchange usually moves an answered request to Deleted Items.
			if (!error) refresh('mail:list', 'mail:counts');
			return error;
		}}
		ondeleteforever={() => (confirmDelete = [message.ref])}
	/>
{/snippet}

{#snippet unavailable(error: string)}
	<div class="flex flex-col items-start gap-3 p-6">
		<p class="text-sm wrap-anywhere">{error}</p>
		<Button href={closeHref} variant="secondary">Back to the list</Button>
	</div>
{/snippet}

<div
	class="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[14rem_minmax(20rem,26rem)_minmax(0,1fr)] lg:gap-4 lg:px-4 lg:pb-4"
>
	<aside
		class="scroll-edges relative hidden min-h-0 overflow-y-auto after:hidden lg:block"
		{@attach scrollEdges}
	>
		{@render sidebar()}
	</aside>

	<section
		aria-label="Message list"
		class={['min-h-0 min-w-0 flex-col max-lg:px-4', shownRef ? 'hidden lg:flex' : 'flex']}
	>
		<div class="flex flex-col gap-2 pb-2">
			<div class="flex h-10 items-center gap-2">
				<TooltipButton
					tooltip="Mailboxes"
					variant="ghost"
					size="icon-sm"
					class="-ml-2 lg:hidden"
					aria-label="Mailboxes"
					onclick={() => (sidebarOpen = true)}
				>
					<Menu />
				</TooltipButton>
				<h1 class="min-w-0 flex-1 truncate text-base font-semibold">{title}</h1>
				{#if navigating.to}
					<Spinner aria-label="Loading" />
				{/if}
				<TooltipButton
					tooltip="Refresh"
					variant="ghost"
					size="icon-sm"
					aria-label="Refresh"
					disabled={refreshing}
					onclick={refreshNow}
				>
					{#if refreshing}<Spinner aria-label="Refreshing" />{:else}<RefreshCw />{/if}
				</TooltipButton>
			</div>
			<form
				method="GET"
				action={basePath}
				class="flex h-10 items-center rounded-full bg-input px-1 pointer-coarse:h-11 pointer-coarse:px-0"
				role="search"
			>
				{#if data.filter !== 'all'}<input type="hidden" name="filter" value={data.filter} />{/if}
				<TooltipButton
					tooltip="Search"
					type="submit"
					variant="ghost"
					size="icon-sm"
					aria-label="Search"
				>
					<Search />
				</TooltipButton>
				<Input
					bind:ref={searchInput}
					type="search"
					name="q"
					value={data.query}
					placeholder="Search this folder"
					aria-label="Search this folder"
					data-inner-input
					class="flex-1 bg-transparent px-1"
				/>
				{#if data.query}
					<TooltipButton
						tooltip="Clear search"
						href={urlWith({ q: null, m: null })}
						variant="ghost"
						size="icon-sm"
						aria-label="Clear search"
					>
						<X />
					</TooltipButton>
				{/if}
			</form>
			<div class="@container flex min-h-8 items-center gap-3 pl-3">
				<Checkbox
					checked={allSelected}
					indeterminate={selected.size > 0 && !allSelected}
					onCheckedChange={(checked) =>
						(picked = checked ? new Set(messages.map((m) => m.ref)) : new Set())}
					aria-label="Select all messages"
					disabled={!messages.length}
				/>
				{#if selected.size}
					<span class="text-xs whitespace-nowrap tabular-nums">
						{selected.size}&nbsp;<span class="@max-sm:sr-only">selected</span>
					</span>
					<!-- On phones the buttons share the row, so none wraps. -->
					<div
						class="flex min-w-0 gap-0.5 max-sm:flex-1 max-sm:*:w-auto max-sm:*:shrink max-sm:*:grow"
					>
						<TooltipButton
							variant="ghost"
							size="icon-sm"
							tooltip="Mark read"
							onclick={() => act('flag', selectedRefs, { seen: 'true' })}
						>
							<MailOpen /><span class="sr-only">Mark read</span>
						</TooltipButton>
						<TooltipButton
							variant="ghost"
							size="icon-sm"
							tooltip="Mark unread"
							onclick={() => act('flag', selectedRefs, { seen: 'false' })}
						>
							<Mail /><span class="sr-only">Mark unread</span>
						</TooltipButton>
						<TooltipButton
							variant="ghost"
							size="icon-sm"
							tooltip={allStarred ? 'Unstar' : 'Star'}
							aria-pressed={allStarred}
							onclick={() => act('flag', selectedRefs, { flagged: String(!allStarred) })}
						>
							<Star class={allStarred ? 'fill-current' : ''} /><span class="sr-only">
								{allStarred ? 'Unstar' : 'Star'}
							</span>
						</TooltipButton>
						{#if role !== 'archive'}
							<TooltipButton
								variant="ghost"
								size="icon-sm"
								tooltip="Archive"
								onclick={() => act('move', selectedRefs, { target: 'archive' })}
							>
								<Archive /><span class="sr-only">Archive</span>
							</TooltipButton>
						{/if}
						<MoveMenu
							destinations={selectedDestinations}
							onmove={(target) => act('move', selectedRefs, { target })}
						/>
						{#if role === 'spam'}
							<TooltipButton
								variant="ghost"
								size="icon-sm"
								tooltip="Not spam"
								onclick={() => act('move', selectedRefs, { target: 'inbox' })}
							>
								<Inbox /><span class="sr-only">Not spam</span>
							</TooltipButton>
						{:else}
							<TooltipButton
								variant="ghost"
								size="icon-sm"
								tooltip="Report spam"
								onclick={() => act('move', selectedRefs, { target: 'spam' })}
							>
								<ShieldAlert /><span class="sr-only">Report spam</span>
							</TooltipButton>
						{/if}
						{#if role === 'trash' || role === 'spam'}
							<TooltipButton
								variant="ghost"
								size="icon-sm"
								class="hover:text-destructive"
								tooltip="Delete forever"
								onclick={() => (confirmDelete = selectedRefs)}
							>
								<Trash2 /><span class="sr-only">Delete forever</span>
							</TooltipButton>
						{:else}
							<TooltipButton
								variant="ghost"
								size="icon-sm"
								tooltip="Move to trash"
								onclick={() => act('move', selectedRefs, { target: 'trash' })}
							>
								<Trash2 /><span class="sr-only">Move to trash</span>
							</TooltipButton>
						{/if}
					</div>
				{:else}
					<nav aria-label="Filter" class="flex gap-1">
						{#each LIST_FILTERS as filter (filter)}
							<a
								href={urlWith({ filter: filter === 'all' ? null : filter, m: null })}
								aria-current={activeFilter === filter ? 'page' : undefined}
								class={[
									'flex h-8 items-center rounded-full px-3 text-sm font-medium capitalize pointer-coarse:h-11 pointer-coarse:px-4',
									activeFilter === filter
										? 'bg-primary-soft text-primary-soft-foreground'
										: 'text-muted-foreground hover:bg-muted'
								]}
							>
								{filter}
							</a>
						{/each}
					</nav>
				{/if}
			</div>
		</div>

		<!-- `isolate` keeps the pinned date headers below the scrollbar, which iOS draws over the list. -->
		<div
			class="relative isolate min-h-0 flex-1 overflow-y-auto max-lg:-mx-4 max-lg:px-4 max-lg:pb-4"
		>
			{#each (list?.errors ?? []).filter( (f) => shownAccount(f.accountId) ) as failure (failure.accountId)}
				<p
					class="mb-2 rounded-md bg-destructive-tag px-3 py-2 text-sm wrap-anywhere text-destructive-tag-foreground"
					role="status"
				>
					{failure.message}
				</p>
			{/each}
			{#each listView.waiting.filter(shownAccount) as accountId (accountId)}
				<p class="mb-2 rounded-md bg-muted px-3 py-2 text-sm wrap-anywhere" role="status">
					Waiting for {accountsById.get(accountId)?.email ?? 'an account'}…
				</p>
			{/each}
			{#if !data.accounts.length}
				<div class="flex flex-col items-start gap-3 rounded-lg border border-dashed p-6">
					<p class="text-sm font-medium">No mail accounts yet</p>
					<p class="text-sm text-muted-foreground">
						Connect Gmail, Purelymail, Microsoft 365, or Exchange accounts to read them here.
					</p>
					<Button href={resolve('/(app)/settings/accounts/new')}>Add account</Button>
				</div>
			{:else if listData.failed}
				<p class="rounded-lg border border-dashed p-6 text-sm">The messages could not be loaded.</p>
			{:else if !list || (!messages.length && (narrowedTo || listView.waiting.some(shownAccount)))}
				<div class="flex p-6"><Spinner aria-label="Loading messages" class="m-auto" /></div>
			{:else if !messages.length}
				<p class="rounded-lg border border-dashed p-6 text-sm wrap-anywhere text-muted-foreground">
					{data.query
						? `No messages match “${data.query}”.`
						: data.filter !== 'all'
							? `No ${data.filter} messages here.`
							: 'This folder is empty.'}
				</p>
			{:else}
				<MessageList
					{messages}
					accounts={accountsById}
					openRef={shownRef}
					{selected}
					onselectionchange={(next) => (picked = next)}
					showAccount={!singleAccount(data.scope)}
					showRecipient={role === 'sent' || role === 'drafts'}
					{hrefFor}
					ondragstart={(refs) => (dragging = refs)}
					ondragend={() => (dragging = null)}
				/>
				{#if cursor && !narrowedTo}
					<div class="pt-3">
						<Button variant="soft" class="w-full" onclick={loadMore} disabled={loadingMore}>
							{#if loadingMore}<Spinner aria-label="Loading more messages" />{/if}
							Load more
						</Button>
					</div>
				{/if}
			{/if}
		</div>
	</section>

	<section
		aria-label="Reading pane"
		class={[
			'min-h-0 min-w-0 flex-col lg:rounded-lg',
			shownRef ? 'flex bg-card' : 'hidden border border-dashed lg:flex'
		]}
	>
		{#if shownRef && opened}
			<!-- The listed summary stands in until the body arrives. -->
			{#await opened}
				{#if shownSummary}
					{@render reader(shownSummary)}
				{:else}
					<Spinner aria-label="Loading message" class="m-auto" />
				{/if}
			{:then result}
				{#if result.detail}
					{#key result.detail.ref}
						{@render reader(withFlags(result.detail, openChanges))}
					{/key}
				{:else}
					{@render unavailable(result.error)}
				{/if}
			{:catch}
				{@render unavailable('The message could not be loaded.')}
			{/await}
		{:else}
			<p class="m-auto p-6 text-sm text-muted-foreground">
				Select a message to read it. Press <Kbd>?</Kbd> for keyboard shortcuts.
			</p>
		{/if}
	</section>
</div>

<Sheet.Root bind:open={sidebarOpen}>
	<Sheet.Content side="left" class="w-72 overflow-y-auto">
		<Sheet.Header>
			<Sheet.Title>Mailboxes</Sheet.Title>
		</Sheet.Header>
		{@render sidebar(() => (sidebarOpen = false))}
	</Sheet.Content>
</Sheet.Root>

<AlertDialog.Root
	open={confirmDelete !== null}
	onOpenChange={(open) => {
		if (!open) confirmDelete = null;
	}}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				Delete {confirmDelete?.length === 1 ? 'this message' : `${confirmDelete?.length} messages`} forever?
			</AlertDialog.Title>
			<AlertDialog.Description>This cannot be undone.</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive-confirm"
				onclick={() => {
					const refs = confirmDelete ?? [];
					confirmDelete = null;
					act('delete', refs);
				}}
			>
				Delete forever
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<FolderDialog
	request={folderRequest}
	folders={folderRequest ? (folders[folderRequest.accountId] ?? []) : []}
	gmail={folderRequest ? accountsById.get(folderRequest.accountId)?.provider === 'gmail' : false}
	onsubmit={changeFolder}
	onclose={() => (folderRequest = null)}
/>

<Dialog.Root bind:open={shortcutsOpen}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>Keyboard shortcuts</Dialog.Title>
		</Dialog.Header>
		<div class="scroll-edges relative min-h-0 overflow-y-auto" {@attach scrollEdges}>
			<dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
				{#each shortcuts as [key, label] (key)}
					<dt><Kbd>{key}</Kbd></dt>
					<dd>{label}</dd>
				{/each}
			</dl>
		</div>
	</Dialog.Content>
</Dialog.Root>
