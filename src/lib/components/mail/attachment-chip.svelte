<script lang="ts">
	import { resolve } from '$app/paths';
	import Download from '@lucide/svelte/icons/download';
	import X from '@lucide/svelte/icons/x';
	import { viewType } from '#lib/attachment-view.js';
	import TooltipButton from '#lib/components/tooltip-button.svelte';
	import { fileSize } from '#lib/format.js';
	import type { AttachmentInfo } from '#lib/mail-types.js';

	let {
		source,
		onremove
	}: {
		/** An attachment of a stored message, or a file that is not saved anywhere yet. */
		source: { ref: string; attachment: AttachmentInfo } | { file: File };
		onremove?: () => void;
	} = $props();

	const local = $derived('file' in source ? source.file : null);
	const info = $derived(
		'file' in source
			? { filename: source.file.name, contentType: source.file.type, size: source.file.size }
			: source.attachment
	);
	const href = $derived(
		'file' in source
			? undefined
			: resolve('/api/messages/[ref]/attachments/[part]', {
					ref: source.ref,
					part: source.attachment.partId
				})
	);
	const type = $derived(viewType(info.filename, info.contentType));

	/**
	 * A blob URL runs in the app's origin, so the file opens as the type it may be shown as, never as
	 * its own. The tab has loaded it long before the URL is revoked.
	 */
	function openLocal() {
		if (!local || !type) return;
		const charset = type === 'text/plain' ? ';charset=utf-8' : '';
		const url = URL.createObjectURL(new Blob([local], { type: type + charset }));
		window.open(url, '_blank', 'noopener');
		setTimeout(() => URL.revokeObjectURL(url), 60_000);
	}

	const linkClass = 'flex min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-muted';
</script>

{#snippet label()}
	<span class="min-w-0 truncate">{info.filename}</span>
	<span class="shrink-0 text-xs text-muted-foreground">{fileSize(info.size)}</span>
{/snippet}

<li class="flex max-w-80 items-center gap-0.5 rounded-md border p-0.5 text-sm">
	{#if href && type}
		<a {href} target="_blank" class={linkClass}>
			{@render label()}
			<span class="sr-only">(opens in a new tab)</span>
		</a>
		<TooltipButton
			{href}
			download={info.filename}
			variant="ghost"
			size="icon-sm"
			tooltip="Download"
		>
			<Download />
			<span class="sr-only">Download {info.filename}</span>
		</TooltipButton>
	{:else if href}
		<a {href} download={info.filename} class={linkClass}>
			{@render label()}
			<Download class="size-4 shrink-0" />
			<span class="sr-only">(download)</span>
		</a>
	{:else if type}
		<button type="button" class={linkClass} onclick={openLocal}>
			{@render label()}
			<span class="sr-only">(opens in a new tab)</span>
		</button>
	{:else}
		<span class="flex min-w-0 items-center gap-2 px-2 py-1">{@render label()}</span>
	{/if}
	{#if onremove}
		<TooltipButton variant="ghost" size="icon-sm" tooltip="Remove" onclick={onremove}>
			<X />
			<span class="sr-only">Remove {info.filename}</span>
		</TooltipButton>
	{/if}
</li>
