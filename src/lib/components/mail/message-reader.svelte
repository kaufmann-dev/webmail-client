<script lang="ts">
	import { resolve } from '$app/paths';
	import type { ResolvedPathname } from '$app/types';
	import Archive from '@lucide/svelte/icons/archive';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Forward from '@lucide/svelte/icons/forward';
	import Inbox from '@lucide/svelte/icons/inbox';
	import Mail from '@lucide/svelte/icons/mail';
	import Reply from '@lucide/svelte/icons/reply';
	import ReplyAll from '@lucide/svelte/icons/reply-all';
	import ShieldAlert from '@lucide/svelte/icons/shield-alert';
	import Star from '@lucide/svelte/icons/star';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import AccountSwatch from '#lib/components/account-swatch.svelte';
	import AttachmentChip from '#lib/components/mail/attachment-chip.svelte';
	import InvitationCard from '#lib/components/mail/invitation-card.svelte';
	import MessageBody from '#lib/components/mail/message-body.svelte';
	import MoveMenu from '#lib/components/mail/move-menu.svelte';
	import TooltipButton from '#lib/components/tooltip-button.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import { formatAddress, longDate, senderName } from '#lib/format.js';
	import type {
		AccountSummary,
		FolderRole,
		InvitationResponse,
		MessageDetail,
		MessageSummary
	} from '#lib/mail-types.js';
	import type { MoveDestination } from '#lib/move-targets.js';
	import { scrollEdges } from '#lib/scroll-edges.js';

	let {
		message,
		account,
		destinations,
		role,
		closeHref,
		hrefFor,
		onaction,
		onrespond,
		ondeleteforever
	}: {
		/** A listed summary shows the header and toolbar while the full message loads. */
		message: MessageSummary | MessageDetail;
		/** Passed in views of several accounts only; a single account's view already names it. */
		account: AccountSummary | undefined;
		destinations: MoveDestination[];
		/** Role of the folder being viewed, which decides Trash vs. Delete forever and Spam vs. Not spam. */
		role: FolderRole | null;
		closeHref: ResolvedPathname;
		hrefFor: (message: MessageSummary) => ResolvedPathname;
		onaction: (action: 'flag' | 'move', fields: Record<string, string>) => void;
		/** Answers the message's invitation; resolves to an error message or null. */
		onrespond: (response: InvitationResponse) => Promise<string | null>;
		ondeleteforever: () => void;
	} = $props();

	const detail = $derived('html' in message ? message : null);
	// A label that is one of the recipients' addresses already names the account.
	const namedAccount = $derived.by(() => {
		const label = account?.label.toLowerCase();
		const recipients = [...message.to, ...(detail?.cc ?? []), ...(detail?.bcc ?? [])];
		return recipients.some((r) => r.address.toLowerCase() === label) ? undefined : account;
	});
	// Remote images load at once, except in Spam, where loading them confirms the address to spammers.
	let loadRemote = $state(false);
	const allowRemote = $derived(role !== 'spam' || loadRemote);
	let thread = $state<MessageSummary[] | null>(null);
	let threadState = $state<'idle' | 'loading' | 'error'>('idle');

	const compose = (params: Record<string, string>) =>
		resolve(`/(app)/compose?${new URLSearchParams(params)}`);

	async function loadThread() {
		threadState = 'loading';
		try {
			const response = await fetch(`/api/messages/${message.ref}/thread`);
			if (!response.ok) throw new Error(await response.text());
			thread = await response.json();
			threadState = 'idle';
		} catch {
			threadState = 'error';
		}
	}
</script>

<!-- The three ways to answer: in the toolbar, and on phones in a row of their own at the bottom. -->
{#snippet answers(inToolbar: boolean)}
	{const size = $derived(inToolbar ? 'sm' : 'default')}
	{const button = $derived(
		inToolbar ? '@max-2xl:size-8 @max-2xl:px-0 pointer-coarse:@max-2xl:size-11' : 'flex-1 px-2'
	)}
	{const text = $derived(inToolbar ? '@max-2xl:sr-only' : '')}
	<TooltipButton
		href={compose({ reply: message.ref })}
		variant="soft"
		{size}
		class={button}
		tooltip="Reply"
		shortcut="r"
	>
		<Reply />
		<span class={text}>Reply</span>
	</TooltipButton>
	<TooltipButton
		href={compose({ reply: message.ref, all: '1' })}
		variant="secondary"
		{size}
		class={button}
		tooltip="Reply all"
		shortcut="a"
	>
		<ReplyAll />
		<span class={text}>Reply all</span>
	</TooltipButton>
	<TooltipButton
		href={compose({ forward: message.ref })}
		variant="secondary"
		{size}
		class={button}
		tooltip="Forward"
		shortcut="f"
	>
		<Forward />
		<span class={text}>Forward</span>
	</TooltipButton>
{/snippet}

<article class="@container flex min-h-0 flex-1 flex-col" aria-label="Message">
	<div class="flex flex-wrap items-center gap-0.5 p-4 max-sm:px-2 max-sm:py-1">
		<TooltipButton
			href={closeHref}
			variant="ghost"
			size="icon-sm"
			class="max-sm:mr-auto lg:hidden"
			tooltip="Back"
		>
			<ArrowLeft />
			<span class="sr-only">Back</span>
		</TooltipButton>
		<div class="flex items-center gap-1 max-sm:hidden">
			{@render answers(true)}
		</div>
		<span class="mx-2 h-5 w-px bg-border max-sm:hidden" aria-hidden="true"></span>
		{#if role !== 'archive'}
			<TooltipButton
				variant="ghost"
				size="icon-sm"
				tooltip="Archive"
				shortcut="e"
				onclick={() => onaction('move', { target: 'archive' })}
			>
				<Archive />
				<span class="sr-only">Archive</span>
			</TooltipButton>
		{/if}
		<TooltipButton
			variant="ghost"
			size="icon-sm"
			tooltip="Mark unread"
			shortcut="u"
			onclick={() => onaction('flag', { seen: 'false' })}
		>
			<Mail />
			<span class="sr-only">Mark unread</span>
		</TooltipButton>
		<TooltipButton
			variant="ghost"
			size="icon-sm"
			tooltip={message.starred ? 'Unstar' : 'Star'}
			aria-pressed={message.starred}
			onclick={() => onaction('flag', { flagged: String(!message.starred) })}
		>
			<Star class={message.starred ? 'fill-current' : ''} />
			<span class="sr-only">{message.starred ? 'Unstar' : 'Star'}</span>
		</TooltipButton>
		<MoveMenu {destinations} onmove={(target) => onaction('move', { target })} />
		{#if role === 'spam'}
			<TooltipButton
				variant="ghost"
				size="icon-sm"
				tooltip="Not spam"
				onclick={() => onaction('move', { target: 'inbox' })}
			>
				<Inbox />
				<span class="sr-only">Not spam</span>
			</TooltipButton>
		{:else}
			<TooltipButton
				variant="ghost"
				size="icon-sm"
				tooltip="Report spam"
				onclick={() => onaction('move', { target: 'spam' })}
			>
				<ShieldAlert />
				<span class="sr-only">Report spam</span>
			</TooltipButton>
		{/if}
		{#if role === 'trash' || role === 'spam'}
			<TooltipButton
				variant="ghost"
				size="icon-sm"
				class="hover:text-destructive sm:ml-auto"
				tooltip="Delete forever"
				onclick={ondeleteforever}
			>
				<Trash2 />
				<span class="sr-only">Delete forever</span>
			</TooltipButton>
		{:else}
			<TooltipButton
				variant="ghost"
				size="icon-sm"
				class="sm:ml-auto"
				tooltip="Move to trash"
				shortcut="#"
				onclick={() => onaction('move', { target: 'trash' })}
			>
				<Trash2 />
				<span class="sr-only">Move to trash</span>
			</TooltipButton>
		{/if}
	</div>

	<div
		class="scroll-edges relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 [--edge-gap:1rem] sm:after:hidden"
		{@attach scrollEdges}
	>
		<header class="flex flex-col gap-2">
			<h1 class="text-xl font-semibold break-words">{message.subject || '(no subject)'}</h1>
			<div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs">
				<div class="flex min-w-0 flex-col gap-0.5">
					<span class="text-sm font-medium break-words">
						{senderName(message.from)}
						{#if message.from?.name}
							<span class="text-xs font-normal text-muted-foreground">
								&lt;{message.from.address}&gt;
							</span>
						{/if}
					</span>
					{#if message.to.length}
						<span class="break-words text-muted-foreground">
							To: {message.to.map(formatAddress).join(', ')}
						</span>
					{/if}
					{#if detail?.cc.length}
						<span class="break-words text-muted-foreground">
							Cc: {detail.cc.map(formatAddress).join(', ')}
						</span>
					{/if}
					{#if detail?.bcc.length}
						<span class="break-words text-muted-foreground">
							Bcc: {detail.bcc.map(formatAddress).join(', ')}
						</span>
					{/if}
				</div>
				<div class="flex flex-col items-end gap-0.5 text-muted-foreground">
					<time datetime={message.date}>{longDate(message.date)}</time>
					{#if namedAccount}
						<span class="flex items-center gap-1">
							<AccountSwatch color={namedAccount.color} />
							{namedAccount.label}
						</span>
					{/if}
				</div>
			</div>
		</header>

		{#if detail}
			{#if detail.hasRemoteImages && !allowRemote}
				<div class="flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm">
					<span class="flex-1">
						Remote images are blocked in Spam to keep senders from tracking you.
					</span>
					<Button variant="secondary" size="sm" onclick={() => (loadRemote = true)}>
						Load images
					</Button>
				</div>
			{/if}

			{#if detail.invitation}
				<InvitationCard invitation={detail.invitation} {onrespond} />
			{/if}

			<!-- An invitation or answer without a note shows only its card, not an empty frame. -->
			{#if !detail.invitation || detail.text}
				<MessageBody html={detail.html} {allowRemote} />
			{/if}

			{#if detail.attachments.length}
				<section aria-labelledby="attachments-heading" class="flex flex-col gap-2">
					<h2 id="attachments-heading" class="text-sm font-semibold">
						{detail.attachments.length} attachment{detail.attachments.length === 1 ? '' : 's'}
					</h2>
					<ul class="flex flex-wrap gap-2">
						{#each detail.attachments as attachment (attachment.partId)}
							<AttachmentChip source={{ ref: message.ref, attachment }} />
						{/each}
					</ul>
				</section>
			{/if}

			<section aria-label="Conversation" class="flex flex-col gap-2 pb-4">
				{#if thread}
					<h2 class="text-sm font-semibold">Conversation ({thread.length})</h2>
					<ol class="-mx-3 flex flex-col gap-0.5">
						{#each thread as item (item.ref)}
							<li>
								<a
									href={hrefFor(item)}
									class={[
										'flex h-8 min-w-0 items-center gap-2 rounded-md px-3 text-sm pointer-coarse:h-11',
										item.messageId === message.messageId
											? 'bg-muted font-semibold'
											: 'hover:bg-muted'
									]}
								>
									<span class="min-w-0 flex-1 truncate">
										{senderName(item.from)}: {item.subject}
									</span>
									<time
										datetime={item.date}
										class="shrink-0 text-xs font-normal text-muted-foreground tabular-nums"
									>
										{longDate(item.date)}
									</time>
								</a>
							</li>
						{/each}
					</ol>
				{:else}
					<div class="flex items-center gap-2">
						<Button
							variant="secondary"
							size="sm"
							onclick={loadThread}
							disabled={threadState === 'loading'}
						>
							{#if threadState === 'loading'}<Spinner aria-label="Loading conversation" />{/if}
							Show conversation
						</Button>
						{#if threadState === 'error'}
							<span class="text-sm text-destructive">The conversation could not be loaded.</span>
						{/if}
					</div>
				{/if}
			</section>
		{:else}
			<Spinner aria-label="Loading message" class="mx-auto" />
		{/if}
	</div>

	<div class="flex gap-2 px-4 py-2 sm:hidden">
		{@render answers(false)}
	</div>
</article>
