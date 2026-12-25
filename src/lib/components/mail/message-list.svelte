<script lang="ts">
	import { flushSync } from 'svelte';
	import type { ResolvedPathname } from '$app/types';
	import Paperclip from '@lucide/svelte/icons/paperclip';
	import Star from '@lucide/svelte/icons/star';
	import AccountSwatch from '#lib/components/account-swatch.svelte';
	import { Checkbox } from '#lib/components/ui/checkbox/index.js';
	import { dateGroup, listDate, senderName } from '#lib/format.js';
	import type { AccountSummary, MessageSummary } from '#lib/mail-types.js';

	let {
		messages,
		accounts,
		openRef,
		selected,
		onselectionchange,
		showAccount,
		showRecipient,
		hrefFor,
		ondragstart,
		ondragend
	}: {
		messages: MessageSummary[];
		accounts: Map<string, AccountSummary>;
		openRef: string | null;
		selected: Set<string>;
		onselectionchange: (next: Set<string>) => void;
		showAccount: boolean;
		/** Sent and Drafts show who a message went to rather than who sent it. */
		showRecipient: boolean;
		hrefFor: (message: MessageSummary) => ResolvedPathname;
		/** Dragging a selected message drags the whole selection. */
		ondragstart: (refs: string[]) => void;
		ondragend: () => void;
	} = $props();

	/** Consecutive messages under one date label, in list order. */
	const groups = $derived.by(() => {
		const now = new Date();
		const result: { label: string; messages: MessageSummary[] }[] = [];
		for (const message of messages) {
			const label = dateGroup(message.date, now);
			const last = result.at(-1);
			if (last?.label === label) last.messages.push(message);
			else result.push({ label, messages: [message] });
		}
		return result;
	});

	let dragImage = $state<HTMLElement | null>(null);
	let dragText = $state('');

	function startDrag(event: DragEvent, message: MessageSummary) {
		const refs = selected.has(message.ref) ? [...selected] : [message.ref];
		const subject = message.subject || '(no subject)';
		if (event.dataTransfer) {
			event.dataTransfer.effectAllowed = 'move';
			event.dataTransfer.setData('text/plain', subject);
			if (dragImage) {
				dragText = refs.length > 1 ? `${refs.length} messages` : subject;
				// The drag image is captured now, so the label must already show its text.
				flushSync();
				// A small label below the pointer instead of the whole row, which hides the folders.
				event.dataTransfer.setDragImage(dragImage, 0, 0);
			}
		}
		ondragstart(refs);
	}

	// The last message clicked; Shift-click extends from here to the clicked message.
	let anchor: string | null = null;
	let shiftHeld = false;

	function select(ref: string, checked: boolean, range: boolean) {
		const from = range && anchor ? messages.findIndex((m) => m.ref === anchor) : -1;
		const to = messages.findIndex((m) => m.ref === ref);
		const refs =
			from === -1 || to === -1
				? [ref]
				: messages.slice(Math.min(from, to), Math.max(from, to) + 1).map((m) => m.ref);
		const kept = [...selected].filter((r) => !refs.includes(r));
		anchor = ref;
		onselectionchange(new Set(checked ? [...kept, ...refs] : kept));
	}

	/** Shift-clicking a message selects the range up to it instead of opening it. */
	function onrowclick(event: MouseEvent, ref: string) {
		if (!event.shiftKey) return;
		event.preventDefault();
		select(ref, true, true);
	}

	function counterpart(message: MessageSummary): string {
		if (!showRecipient) return senderName(message.from);
		const first = message.to[0];
		if (!first) return '(no recipients)';
		const more = message.to.length > 1 ? ` +${message.to.length - 1}` : '';
		return `To: ${first.name || first.address}${more}`;
	}
</script>

<div role="region" aria-label="Messages">
	{#each groups as group, index (group.messages[0].ref)}
		<section aria-labelledby="date-group-{index}" class="pt-2 first:pt-0">
			<!-- Pinned one pixel above the edge: at some scroll positions rounding leaves a gap there,
			     which would show the messages behind. The page color around the band hides them too. -->
			<h2 id="date-group-{index}" class="sticky -top-px z-10 bg-background pt-px pb-1">
				<span class="block rounded-md bg-muted px-3 py-1.5 text-xs font-semibold">
					{group.label}
				</span>
			</h2>
			<ul class="flex flex-col gap-0.5">
				{#each group.messages as message (message.ref)}
					{const account = $derived(accounts.get(message.accountId))}
					{const open = $derived(message.ref === openRef)}
					{const unread = $derived(message.unread && !open)}
					<li
						class={[
							'flex items-stretch rounded-md',
							open || selected.has(message.ref) ? 'bg-selected' : 'hover:bg-muted'
						]}
						draggable="true"
						ondragstart={(event) => startDrag(event, message)}
						{ondragend}
					>
						<div
							class="flex items-start pt-3 pl-3"
							onclickcapture={(event) => (shiftHeld = event.shiftKey)}
							role="presentation"
						>
							<Checkbox
								checked={selected.has(message.ref)}
								onCheckedChange={(checked) => select(message.ref, checked === true, shiftHeld)}
								aria-label="Select message: {message.subject || '(no subject)'}"
							/>
						</div>
						<a
							href={hrefFor(message)}
							class="flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-3 py-2 -outline-offset-2"
							aria-current={open ? 'true' : undefined}
							data-ref={message.ref}
							draggable="false"
							onclick={(event) => onrowclick(event, message.ref)}
							onmousedown={(event) => {
								// Keeps Shift-click from selecting text.
								if (event.shiftKey) event.preventDefault();
							}}
						>
							<div class="flex min-w-0 items-center gap-2">
								{#if unread}
									<span class="size-2 shrink-0 rounded-full bg-foreground" aria-hidden="true"
									></span>
									<span class="sr-only">Unread.</span>
								{/if}
								<span class={['min-w-0 flex-1 truncate text-sm', unread && 'font-semibold']}>
									{counterpart(message)}
								</span>
								{#if message.hasAttachments}
									<Paperclip
										class="size-3.5 shrink-0 text-muted-foreground"
										aria-label="Has attachments"
									/>
								{/if}
								{#if message.starred}
									<Star class="size-3.5 shrink-0 fill-current" aria-label="Starred" />
								{/if}
								<time
									datetime={message.date}
									class="shrink-0 text-xs text-muted-foreground tabular-nums"
								>
									{listDate(message.date)}
								</time>
							</div>
							<div class="flex min-w-0 items-center gap-2">
								<span
									class={[
										'min-w-0 flex-1 truncate text-sm',
										unread ? 'font-medium' : 'text-muted-foreground'
									]}
								>
									{#if message.draft}<span class="font-medium text-foreground">
											Draft ·
										</span>{/if}{message.subject || '(no subject)'}
								</span>
								{#if showAccount && account}
									<span
										class="flex max-w-32 shrink-0 items-center gap-1 text-xs text-muted-foreground"
									>
										<AccountSwatch color={account.color} />
										<span class="truncate">{account.label}</span>
									</span>
								{/if}
							</div>
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/each}
</div>

<!-- Drag image, off screen but rendered, as browsers require. The transparent padding keeps the
label clear of the pointer, so the folder under it stays visible. -->
<div bind:this={dragImage} class="fixed -top-96 left-0 pt-5 pl-4" aria-hidden="true">
	<div class="max-w-64 truncate rounded-md border bg-popover px-3 py-1.5 text-sm">
		{dragText}
	</div>
</div>
