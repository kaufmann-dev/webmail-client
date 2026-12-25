<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { enhance } from '$app/forms';
	import { fromAction } from 'svelte/attachments';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Plus from '@lucide/svelte/icons/plus';
	import AccountConnection from '#lib/components/account-connection.svelte';
	import AccountSwatch from '#lib/components/account-swatch.svelte';
	import HtmlEditor from '#lib/components/mail/html-editor.svelte';
	import TooltipButton from '#lib/components/tooltip-button.svelte';
	import * as Alert from '#lib/components/ui/alert/index.js';
	import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { NativeSelect, NativeSelectOption } from '#lib/components/ui/native-select/index.js';
	import * as Select from '#lib/components/ui/select/index.js';
	import { postAction } from '#lib/form-action.js';
	import { isMailFont, MAIL_FONTS, type MailFont } from '#lib/html.js';
	import {
		ACCOUNT_COLORS,
		PROVIDER_LABELS,
		REPLY_STYLE_LABELS,
		REPLY_STYLES,
		type AccountColor,
		type AccountSummary
	} from '#lib/mail-types.js';

	let { data, form } = $props();

	let removing = $state<AccountSummary | null>(null);
	// Fonts chosen but not yet saved, so the signature editor shows them.
	let fonts = $state<Record<string, MailFont | null>>({});
	// The same for colors, so the closed menu shows the chosen one.
	let colors = $state<Record<string, AccountColor>>({});
	// Removing and reordering show at once and are saved in the background.
	const removed = new SvelteSet<string>();
	let localOrder = $state<string[] | null>(null);
	let queuedMoves = 0;
	let moves = Promise.resolve();

	const accounts = $derived.by(() => {
		const byId = new Map(data.accounts.map((a) => [a.id, a]));
		const ordered = localOrder ? localOrder.flatMap((id) => byId.get(id) ?? []) : data.accounts;
		return ordered.filter((a) => !removed.has(a.id));
	});

	const connected = $derived(page.url.searchParams.get('connected'));
	const actionUrl = (name: string) => `${resolve('/(app)/settings/accounts')}?/${name}`;

	/** Saves moves one after another, so each applies to the order the one before left. */
	function moveAccount(id: string, direction: 'up' | 'down') {
		const order = accounts.map((a) => a.id);
		const from = order.indexOf(id);
		const to = from + (direction === 'up' ? -1 : 1);
		if (from < 0 || to < 0 || to >= order.length) return;
		[order[from], order[to]] = [order[to], order[from]];
		localOrder = order;
		queuedMoves++;
		moves = moves.then(async () => {
			const { error } = await postAction(actionUrl('move'), { id, direction });
			if (error) toast.error(error);
			if (--queuedMoves > 0 && !error) return;
			await invalidateAll();
			if (queuedMoves === 0) localOrder = null;
		});
	}

	async function removeAccount(id: string) {
		removed.add(id);
		const { error } = await postAction(actionUrl('delete'), { id });
		if (error) {
			removed.delete(id);
			toast.error(error);
		}
		await invalidateAll();
	}
</script>

<svelte:head><title>Mail accounts · Mail</title></svelte:head>

<section class="flex flex-col gap-4">
	<div class="flex flex-wrap items-center justify-between gap-2">
		<h1 class="text-xl font-semibold">Mail accounts</h1>
		<Button href={resolve('/(app)/settings/accounts/new')}>
			<Plus />
			Add account
		</Button>
	</div>

	{#if connected}
		<Alert.Root variant="success">
			<Alert.Title>Account connected</Alert.Title>
		</Alert.Root>
	{/if}

	<div class="flex flex-col gap-2">
		{#each accounts as account, index (account.id)}
			<article
				class="flex flex-col overflow-hidden rounded-lg bg-card"
				aria-labelledby="account-{account.id}"
			>
				<div class="flex items-center gap-3 p-4">
					<AccountSwatch color={account.color} class="size-3" />
					<div class="flex min-w-0 flex-1 flex-col">
						<h2 id="account-{account.id}" class="truncate text-sm font-medium">{account.label}</h2>
						<span class="truncate text-xs text-muted-foreground">
							{account.email} · {PROVIDER_LABELS[account.provider]}
						</span>
					</div>
					<div class="flex gap-0.5">
						<TooltipButton
							tooltip="Move up"
							variant="ghost"
							size="icon-sm"
							disabled={index === 0}
							aria-label="Move {account.label} up"
							onclick={() => moveAccount(account.id, 'up')}
						>
							<ArrowUp />
						</TooltipButton>
						<TooltipButton
							tooltip="Move down"
							variant="ghost"
							size="icon-sm"
							disabled={index === accounts.length - 1}
							aria-label="Move {account.label} down"
							onclick={() => moveAccount(account.id, 'down')}
						>
							<ArrowDown />
						</TooltipButton>
					</div>
				</div>
				{#if account.lastError}
					<div
						class="mx-4 mb-3 flex flex-wrap items-center gap-2 rounded-md bg-destructive-tag px-3 py-2 text-sm text-destructive-tag-foreground"
					>
						<span class="min-w-0 flex-1 wrap-anywhere">{account.lastError}</span>
						{#if account.provider === 'microsoft'}
							<Button
								href="/accounts/microsoft/connect?email={encodeURIComponent(account.email)}"
								size="sm"
								variant="secondary"
								data-sveltekit-reload
							>
								Reconnect
							</Button>
						{/if}
					</div>
				{/if}
				<details class="group">
					<summary
						class="flex h-10 cursor-pointer list-none items-center justify-between gap-3 px-4 text-sm -outline-offset-2 hover:bg-muted pointer-coarse:h-11 [&::-webkit-details-marker]:hidden"
					>
						<span class="font-medium">General</span>
						<ChevronDown
							class="size-4 shrink-0 text-muted-foreground group-open:rotate-180"
							aria-hidden="true"
						/>
					</summary>
					<form
						method="POST"
						action="?/update"
						class="grid gap-4 p-4 pt-3"
						{@attach fromAction(enhance, () => () => async ({ result, update }) => {
							if (result.type === 'success') toast.success('Account saved');
							await update({ reset: false });
						})}
					>
						<input type="hidden" name="id" value={account.id} />
						<div class="grid gap-4 sm:grid-cols-2">
							<div class="grid gap-2">
								<Label for="label-{account.id}">Label</Label>
								<Input id="label-{account.id}" name="label" value={account.label} />
							</div>
							<div class="grid gap-2">
								<Label for="name-{account.id}">Sender name</Label>
								<Input id="name-{account.id}" name="displayName" value={account.displayName} />
							</div>
						</div>
						<div class="grid gap-4 sm:grid-cols-3">
							<div class="grid gap-2">
								<Label for="color-{account.id}">Color</Label>
								<Select.Root
									type="single"
									name="color"
									bind:value={
										() => colors[account.id] ?? account.color,
										(value) => (colors[account.id] = value as AccountColor)
									}
								>
									{const chosen = $derived(colors[account.id] ?? account.color)}
									<Select.Trigger
										id="color-{account.id}"
										class="w-full min-w-0 capitalize"
										aria-label="Color: {chosen}"
									>
										<span class="flex items-center gap-2">
											<AccountSwatch color={chosen} />{chosen}
										</span>
									</Select.Trigger>
									<Select.Content class="w-(--bits-select-anchor-width)">
										{#each ACCOUNT_COLORS as color (color)}
											<Select.Item value={color} label={color} class="capitalize">
												<span class="flex items-center gap-2">
													<AccountSwatch {color} />{color}
												</span>
											</Select.Item>
										{/each}
									</Select.Content>
								</Select.Root>
							</div>
							<div class="grid gap-2">
								<Label for="font-{account.id}">Font</Label>
								<NativeSelect
									id="font-{account.id}"
									name="font"
									value={account.font ?? ''}
									onchange={(event) => {
										const value = event.currentTarget.value;
										fonts[account.id] = isMailFont(value) ? value : null;
									}}
									class="w-full"
								>
									<NativeSelectOption value="">Default (no font)</NativeSelectOption>
									{#each Object.entries(MAIL_FONTS) as [key, font] (key)}
										<NativeSelectOption value={key}>{font.label}</NativeSelectOption>
									{/each}
								</NativeSelect>
							</div>
							<div class="grid gap-2">
								<Label for="reply-style-{account.id}">Reply style</Label>
								<NativeSelect
									id="reply-style-{account.id}"
									name="replyStyle"
									value={account.replyStyle}
									class="w-full"
								>
									{#each REPLY_STYLES as style (style)}
										<NativeSelectOption value={style}>
											{REPLY_STYLE_LABELS[style]}
										</NativeSelectOption>
									{/each}
								</NativeSelect>
							</div>
						</div>
						<div class="grid gap-2">
							<Label>Signature</Label>
							<HtmlEditor
								name="signature"
								value={account.signature ?? ''}
								label="Signature for {account.email}"
								font={account.id in fonts ? fonts[account.id] : account.font}
								minHeight={120}
							/>
						</div>
						{#if form?.id === account.id && form?.section === 'general' && form?.error}
							<p class="text-sm wrap-anywhere text-destructive" role="alert">{form.error}</p>
						{/if}
						<div class="flex justify-end gap-2">
							<Button variant="destructive" onclick={() => (removing = account)}>
								Remove account
							</Button>
							<Button type="submit" variant="soft">Save</Button>
						</div>
					</form>
				</details>
				<AccountConnection
					{account}
					error={form?.id === account.id && form?.section === 'connection' ? form.error : undefined}
				/>
			</article>
		{:else}
			<div class="flex flex-col gap-1 rounded-lg border border-dashed p-4 text-sm">
				<p class="font-medium">No mail accounts yet</p>
				<p class="text-muted-foreground">
					Add your Gmail, Purelymail, Microsoft 365, or Exchange accounts.
				</p>
			</div>
		{/each}
	</div>
</section>

<AlertDialog.Root
	open={removing !== null}
	onOpenChange={(open) => {
		if (!open) removing = null;
	}}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title class="wrap-anywhere">Remove {removing?.email}?</AlertDialog.Title>
			<AlertDialog.Description>
				The app forgets its credentials and AI apps lose access to it. No mail is deleted from the
				mailbox.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive-confirm"
				onclick={() => {
					if (removing) removeAccount(removing.id);
					removing = null;
				}}
			>
				Remove
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
