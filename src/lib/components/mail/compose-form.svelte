<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance, type ActionResult, type SubmitFunction } from '$app/forms';
	import { fromAction } from 'svelte/attachments';
	import { afterNavigate, beforeNavigate, goto, invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import CalendarPlus from '@lucide/svelte/icons/calendar-plus';
	import Paperclip from '@lucide/svelte/icons/paperclip';
	import Send from '@lucide/svelte/icons/send';
	import { isEmail, parseRecipients, recipientText } from '#lib/addresses.js';
	import AccountSwatch from '#lib/components/account-swatch.svelte';
	import TooltipButton from '#lib/components/tooltip-button.svelte';
	import * as Alert from '#lib/components/ui/alert/index.js';
	import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as Select from '#lib/components/ui/select/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import AttachmentChip from '#lib/components/mail/attachment-chip.svelte';
	import HtmlEditor from '#lib/components/mail/html-editor.svelte';
	import RecipientField from '#lib/components/mail/recipient-field.svelte';
	import type {
		AccountSummary,
		AttachmentInfo,
		ComposeMeeting,
		ComposeState,
		MeetingTimes
	} from '#lib/mail-types.js';
	import { followSend, leavingDrafts, takeUnsent } from '#lib/outbox.js';
	import { scrollEdges } from '#lib/scroll-edges.js';

	let { initial: props, accounts }: { initial: ComposeState; accounts: AccountSummary[] } =
		$props();

	// The editor owns its state after loading; the page re-creates it for each new compose URL.
	// `?unsent=` reopens a message whose background send failed.
	const unsent = takeUnsent(page.url.searchParams.get('unsent'));
	const initial = unsent?.state ?? untrack(() => props);
	let accountId = $state(initial.accountId);
	let draftRef = $state(initial.replacesDraftRef);
	let carriedRef = $state(initial.carriedRef);
	let carried = $state<AttachmentInfo[]>(initial.carried);
	let files = $state<File[]>(unsent?.files ?? []);
	let to = $state(initial.to);
	let cc = $state(initial.cc);
	let bcc = $state(initial.bcc);
	let showCopies = $state(Boolean(initial.cc || initial.bcc));
	let dirty = $state(Boolean(unsent));
	// Sending and discarding close the editor, which stays until the page behind it has loaded.
	let pending = $state<'save' | 'close' | null>(null);
	let error = $state<string | null>(null);
	let confirmDiscard = $state(false);
	let fileInput = $state<HTMLInputElement | null>(null);
	let form = $state<HTMLFormElement | null>(null);
	let discardButton = $state<HTMLButtonElement | null>(null);
	let editor = $state<HtmlEditor | null>(null);

	const account = $derived(accounts.find((a) => a.id === accountId));
	const ownDomain = $derived(account?.email.split('@').at(-1) ?? '');

	// A meeting invitation: To are required attendees, Cc optional ones. The form edits the date
	// and times in the browser's time zone and sends them as instants.
	const canMeet = initial.mode === 'new' || initial.mode === 'draft';
	const pad = (n: number) => String(n).padStart(2, '0');
	const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
	const localTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
	/** An instant from local date and time inputs; null while they are incomplete. */
	function instant(date: string, time: string): string | null {
		const value = new Date(`${date}T${time}`);
		return date && time && !Number.isNaN(value.getTime()) ? value.toISOString() : null;
	}
	function nextHour(): ComposeMeeting {
		const now = new Date();
		const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1);
		const end = new Date(start.getTime() + 30 * 60_000);
		return { start: start.toISOString(), end: end.toISOString(), location: '' };
	}
	const firstMeeting = initial.meeting ?? nextHour();
	let meeting = $state(initial.meeting !== null);
	let meetingDate = $state(localDate(new Date(firstMeeting.start)));
	let startTime = $state(localTime(new Date(firstMeeting.start)));
	let endTime = $state(localTime(new Date(firstMeeting.end)));
	const meetingStart = $derived(instant(meetingDate, startTime));
	const meetingEnd = $derived(instant(meetingDate, endTime));
	let times = $state<MeetingTimes | null>(null);
	let finding = $state(false);
	let findError = $state<string | null>(null);

	const heading = $derived(
		meeting
			? initial.mode === 'draft'
				? 'Meeting draft'
				: 'New meeting'
			: { new: 'New message', reply: 'Reply', forward: 'Forward', draft: 'Draft' }[initial.mode]
	);

	// Going back is safe only to a page this document showed. Going back past the page load
	// unloads the document, which cancels a send that is still uploading and drops its toast.
	// Decided by the navigation that opened the editor, not by the URL update after saving. Another
	// editor (one a failed send's "Edit" replaced) is no place to go back to: it may be stale.
	let openedInApp: boolean | null = null;
	afterNavigate(
		({ from }) => (openedInApp ??= from !== null && from.route.id !== '/(app)/compose')
	);

	function leave() {
		dirty = false;
		if (openedInApp) history.back();
		else
			goto(resolve('/(app)/mail/[scope]/[...folder]', { scope: 'all', folder: 'inbox' }), {
				replace: true
			});
	}

	/** Goes back to where the editor was opened from; unsaved changes ask first. */
	function close() {
		if (openedInApp) history.back();
		else {
			const folder = initial.mode === 'draft' ? 'drafts' : 'inbox';
			const scope = initial.mode === 'draft' ? accountId : 'all';
			goto(resolve('/(app)/mail/[scope]/[...folder]', { scope, folder }));
		}
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.defaultPrevented || confirmDiscard || pending) return;
		// Escape in a menu or dialog closes only that.
		if ((event.target as Element | null)?.closest?.('[role="dialog"], [role="menu"]')) return;
		event.preventDefault();
		close();
	}

	/** A new sender brings its own signature. */
	function changeSender() {
		editor?.setSignature(accounts.find((a) => a.id === accountId)?.signature ?? null);
		dirty = true;
	}

	beforeNavigate((navigation) => {
		if (dirty && !confirm('Discard your unsaved changes?')) navigation.cancel();
	});

	function addFiles(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		files = [...files, ...(input.files ?? [])];
		input.value = '';
		dirty = true;
	}

	function failure(result: ActionResult): string {
		if (result.type === 'failure') return String(result.data?.error ?? 'Something went wrong.');
		if (result.type === 'error') return result.error?.message ?? 'Something went wrong.';
		return 'Something went wrong.';
	}

	type ActionData = Record<string, unknown> | undefined;
	const submit: SubmitFunction<ActionData, ActionData> = ({ formData, action, cancel }) => {
		if (pending) {
			cancel();
			return;
		}
		const kind = action.search.includes('discard')
			? 'discard'
			: action.search.includes('save')
				? 'save'
				: 'send';
		const text = (name: string) => String(formData.get(name) ?? '');
		if (kind === 'send' && !text('to').trim()) {
			error = meeting ? 'Add at least one attendee.' : 'Add at least one recipient.';
			cancel();
			return;
		}
		if (kind !== 'discard') {
			const invalid = ['to', 'cc', 'bcc']
				.flatMap((name) => parseRecipients(text(name)))
				.find((recipient) => !isEmail(recipient.address));
			if (invalid) {
				error = `Not a valid email address: ${recipientText(invalid)}`;
				cancel();
				return;
			}
		}
		if (meeting && kind !== 'discard') {
			const problem =
				!meetingStart || !meetingEnd
					? 'Choose a date and times for the meeting.'
					: kind === 'send' && meetingEnd <= meetingStart
						? 'The meeting must end after it starts.'
						: null;
			if (problem) {
				error = problem;
				cancel();
				return;
			}
		}
		formData.delete('files');
		if (!meeting) for (const file of files) formData.append('files', file);
		error = null;

		if (kind === 'save') {
			pending = 'save';
			return async ({ result }) => {
				pending = null;
				if (result.type !== 'success' || !result.data) {
					error = failure(result);
					return;
				}
				draftRef = String(result.data.draftRef);
				carriedRef = draftRef;
				carried = result.data.carried as AttachmentInfo[];
				files = [];
				dirty = false;
				toast.success(
					result.data.previousKept
						? 'Draft saved, but its earlier version could not be deleted.'
						: 'Draft saved'
				);
				// The saved draft replaced the one in the URL; a reload opens the new one. Shallow, so
				// the editor stays.
				goto(resolve(`/(app)/compose?${new URLSearchParams({ draft: draftRef })}`), {
					replace: true,
					shallow: true
				});
			};
		}

		// Sending and discarding finish in the background; the editor closes right away.
		pending = 'close';
		leave();
		if (kind === 'discard') {
			const ref = draftRef;
			if (ref) leavingDrafts.add(ref);
			toast.success('Draft discarded');
			return async ({ result }) => {
				if (result.type === 'success') invalidate('mail:list');
				else {
					if (ref) leavingDrafts.delete(ref);
					toast.error(`The draft was not discarded: ${failure(result)}`);
				}
			};
		}
		const finish = followSend({
			state: {
				...initial,
				accountId,
				to: text('to'),
				cc: text('cc'),
				bcc: text('bcc'),
				subject: text('subject'),
				body: text('body'),
				replacesDraftRef: draftRef,
				carriedRef,
				carried: $state.snapshot(carried),
				meeting:
					meeting && meetingStart && meetingEnd
						? { start: meetingStart, end: meetingEnd, location: text('meetingLocation') }
						: null
			},
			files: [...files]
		});
		return async ({ result }) =>
			result.type === 'success'
				? finish(null, {
						draftKept: result.data?.draftKept === true,
						sentCopyMissing: result.data?.sentCopyMissing === true
					})
				: finish(failure(result));
	};

	/** Busy and free times of the attendees on the meeting's day (Exchange accounts). */
	async function findTimes() {
		if (!form || !meetingStart || !meetingEnd || meetingEnd <= meetingStart) {
			findError = 'Choose a date and times for the meeting first.';
			return;
		}
		const fields = new FormData(form);
		const params = new URLSearchParams({
			account: accountId,
			date: meetingDate,
			duration: String((Date.parse(meetingEnd) - Date.parse(meetingStart)) / 60_000),
			tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
			to: String(fields.get('to') ?? ''),
			cc: String(fields.get('cc') ?? '')
		});
		finding = true;
		findError = null;
		try {
			const response = await fetch(`/api/availability?${params}`);
			if (!response.ok) {
				const body = await response.json().catch(() => null);
				throw new Error(body?.message ?? 'Free times could not be loaded.');
			}
			times = await response.json();
		} catch (e) {
			times = null;
			findError = e instanceof Error ? e.message : 'Free times could not be loaded.';
		} finally {
			finding = false;
		}
	}

	const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
	const span = (range: { start: string; end: string }) =>
		clock.formatRange(new Date(range.start), new Date(range.end));

	/** A free time starts the meeting at its beginning and keeps the meeting's length. */
	function pick(range: { start: string }) {
		if (!meetingStart || !meetingEnd) return;
		const length = Date.parse(meetingEnd) - Date.parse(meetingStart);
		const start = new Date(range.start);
		startTime = localTime(start);
		endTime = localTime(new Date(start.getTime() + length));
		dirty = true;
	}
</script>

<svelte:head><title>{heading} · Mail</title></svelte:head>
<svelte:window {onkeydown} />

<div
	class="scroll-edges relative min-h-0 flex-1 overflow-y-auto after:hidden sm:px-4"
	{@attach scrollEdges}
>
	<div class="mx-auto max-w-160 bg-card p-4 max-sm:min-h-full sm:my-6 sm:rounded-xl sm:p-6">
		<div class="mb-6 flex items-center gap-2">
			<TooltipButton
				variant="ghost"
				size="icon-sm"
				class="-ml-2"
				tooltip="Back"
				shortcut="Esc"
				onclick={close}
			>
				<ArrowLeft />
				<span class="sr-only">Back</span>
			</TooltipButton>
			<h1 class="text-xl font-semibold">{heading}</h1>
			{#if canMeet && accounts.length}
				<span class="flex-1"></span>
				<Button
					variant="secondary"
					size="sm"
					aria-pressed={meeting}
					onclick={() => {
						meeting = !meeting;
						dirty = true;
					}}
				>
					<CalendarPlus />
					Meeting
				</Button>
			{/if}
		</div>

		{#if !accounts.length}
			<p class="text-sm">
				Add a mail account before writing messages.
				<a class="text-primary-ink hover:underline" href={resolve('/(app)/settings/accounts/new')}>
					Add account
				</a>
			</p>
		{:else}
			<form
				bind:this={form}
				method="POST"
				action="?/send"
				enctype="multipart/form-data"
				{@attach fromAction(enhance, () => submit)}
				oninput={() => (dirty = true)}
				class="flex flex-col gap-4"
			>
				<input type="hidden" name="inReplyTo" value={initial.inReplyTo} />
				<input type="hidden" name="references" value={initial.references} />
				<input type="hidden" name="answersRef" value={initial.answersRef} />
				<input type="hidden" name="replacesDraftRef" value={draftRef} />
				<input type="hidden" name="carriedRef" value={carriedRef} />
				{#each carried as attachment (attachment.partId)}
					<input type="hidden" name="carriedPart" value={attachment.partId} />
				{/each}
				<button
					bind:this={discardButton}
					type="submit"
					formaction="?/discard"
					class="hidden"
					tabindex="-1"
					aria-hidden="true"
				></button>

				<div class="grid gap-2">
					<Label for="from">From</Label>
					<Select.Root
						type="single"
						name="accountId"
						bind:value={accountId}
						onValueChange={changeSender}
					>
						<Select.Trigger
							id="from"
							class="w-full min-w-0 text-left"
							aria-label={account && `From: ${account.displayName}, ${account.email}`}
						>
							{#if account}
								<span class="flex min-w-0 items-center gap-2">
									<AccountSwatch color={account.color} />
									<span class="max-w-1/2 shrink-0 truncate sm:min-w-32">{account.displayName}</span>
									<span class="truncate text-muted-foreground">{account.email}</span>
								</span>
							{/if}
						</Select.Trigger>
						<Select.Content class="w-(--bits-select-anchor-width)">
							<!-- The names and addresses line up with those in the closed field. -->
							{#each accounts as option (option.id)}
								<Select.Item
									value={option.id}
									label="{option.displayName} {option.email}"
									class="[&>span:last-child]:min-w-0 [&>span:last-child]:shrink"
								>
									<span class="flex min-w-0 items-center gap-2">
										<AccountSwatch color={option.color} />
										<!-- On phones the address has its own line, so it is never cut off. -->
										<span class="flex min-w-0 flex-col sm:flex-row sm:gap-2">
											<span class="truncate sm:min-w-32">{option.displayName}</span>
											<span class="truncate text-muted-foreground">{option.email}</span>
										</span>
									</span>
								</Select.Item>
							{/each}
						</Select.Content>
					</Select.Root>
				</div>

				<div class="grid gap-2">
					<div class="flex items-center justify-between">
						<Label for="to">{meeting ? 'Required' : 'To'}</Label>
						{#if !showCopies && !meeting}
							<Button variant="link" size="inline" onclick={() => (showCopies = true)}>
								Cc / Bcc
							</Button>
						{/if}
					</div>
					<RecipientField
						id="to"
						name="to"
						label={meeting ? 'Required' : 'To'}
						bind:value={to}
						{ownDomain}
						onchange={() => (dirty = true)}
					/>
				</div>
				{#if meeting}
					<div class="grid gap-2">
						<Label for="cc">Optional</Label>
						<RecipientField
							id="cc"
							name="cc"
							label="Optional"
							bind:value={cc}
							{ownDomain}
							onchange={() => (dirty = true)}
						/>
					</div>
				{:else if showCopies}
					<div class="grid gap-2">
						<Label for="cc">Cc</Label>
						<RecipientField
							id="cc"
							name="cc"
							label="Cc"
							bind:value={cc}
							{ownDomain}
							onchange={() => (dirty = true)}
						/>
					</div>
					<div class="grid gap-2">
						<Label for="bcc">Bcc</Label>
						<RecipientField
							id="bcc"
							name="bcc"
							label="Bcc"
							bind:value={bcc}
							{ownDomain}
							onchange={() => (dirty = true)}
						/>
					</div>
				{:else}
					<input type="hidden" name="cc" value={cc} />
					<input type="hidden" name="bcc" value={bcc} />
				{/if}

				<div class="grid gap-2">
					<Label for="subject">{meeting ? 'Title' : 'Subject'}</Label>
					<Input id="subject" name="subject" value={initial.subject} />
				</div>

				{#if meeting}
					<input type="hidden" name="meetingStart" value={meetingStart ?? ''} />
					<input type="hidden" name="meetingEnd" value={meetingEnd ?? ''} />
					<div class="grid gap-4 sm:grid-cols-3">
						<div class="grid gap-2">
							<Label for="meeting-date">Date</Label>
							<Input
								id="meeting-date"
								type="date"
								bind:value={meetingDate}
								onchange={() => (times = null)}
							/>
						</div>
						<div class="grid gap-2">
							<Label for="meeting-start">Start</Label>
							<Input id="meeting-start" type="time" step="300" bind:value={startTime} />
						</div>
						<div class="grid gap-2">
							<Label for="meeting-end">End</Label>
							<Input id="meeting-end" type="time" step="300" bind:value={endTime} />
						</div>
					</div>
					<div class="grid gap-2">
						<Label for="meeting-location">Location</Label>
						<Input
							id="meeting-location"
							name="meetingLocation"
							value={initial.meeting?.location ?? ''}
						/>
					</div>
					{#if account?.provider === 'exchange'}
						<div class="flex flex-col gap-3">
							<div>
								<Button variant="soft" disabled={finding} onclick={findTimes}>
									{#if finding}<Spinner aria-label="Loading" />{/if}
									Find a time
								</Button>
							</div>
							{#if findError}
								<p class="text-sm text-destructive">{findError}</p>
							{/if}
							{#if times}
								<div class="flex flex-col gap-2 text-sm">
									<ul class="flex flex-col gap-1">
										{#each times.attendees as attendee (attendee.address)}
											<li class="wrap-anywhere">
												<span class="font-medium">
													{attendee.address.toLowerCase() === account.email.toLowerCase()
														? 'You'
														: attendee.address}:
												</span>
												<span class="text-muted-foreground">
													{#if attendee.busy === null}
														no information
													{:else if !attendee.busy.length}
														free all day
													{:else}
														busy {attendee.busy
															.map((b) => span(b) + (b.tentative ? ' (tentative)' : ''))
															.join(', ')}
													{/if}
												</span>
											</li>
										{/each}
									</ul>
									{#if times.free.length}
										<p class="text-muted-foreground">Free for everyone (click to choose):</p>
										<div class="flex flex-wrap gap-2">
											{#each times.free as range (range.start)}
												{const chosen = $derived(
													meetingStart !== null &&
														Date.parse(meetingStart) === Date.parse(range.start)
												)}
												<Button
													variant="secondary"
													size="sm"
													aria-pressed={chosen}
													onclick={() => pick(range)}
												>
													{span(range)}
												</Button>
											{/each}
										</div>
									{:else}
										<p class="text-muted-foreground">
											No time between 08:00 and 18:00 suits everyone on this day.
										</p>
									{/if}
								</div>
							{/if}
						</div>
					{/if}
				{/if}

				<div class="grid gap-2">
					<Label onclick={() => editor?.focus()}>Message</Label>
					<HtmlEditor
						bind:this={editor}
						name="body"
						value={initial.body}
						label="Message"
						font={account?.font ?? null}
						autofocus={initial.mode !== 'new'}
						onchange={() => (dirty = true)}
						onescape={() => !confirmDiscard && !pending && close()}
					/>
				</div>

				<div class={['flex flex-col gap-2', meeting && 'hidden']}>
					{#if carried.length || files.length}
						<ul class="flex flex-wrap gap-2" aria-label="Attachments">
							{#each carried as attachment (attachment.partId)}
								<AttachmentChip
									source={{ ref: carriedRef, attachment }}
									onremove={() => {
										carried = carried.filter((a) => a !== attachment);
										dirty = true;
									}}
								/>
							{/each}
							{#each files as file, index (index)}
								<AttachmentChip
									source={{ file }}
									onremove={() => (files = files.filter((_, i) => i !== index))}
								/>
							{/each}
						</ul>
					{/if}
					<input
						bind:this={fileInput}
						type="file"
						multiple
						class="sr-only"
						tabindex="-1"
						onchange={addFiles}
					/>
					<div>
						<Button variant="soft" onclick={() => fileInput?.click()}>
							<Paperclip />
							Attach files
						</Button>
					</div>
				</div>

				{#if error}
					<Alert.Root variant="destructive">
						<Alert.Title class="wrap-anywhere">{error}</Alert.Title>
					</Alert.Root>
				{/if}

				<!-- Send comes first in the markup, so that Enter in a field sends instead of saving a draft. -->
				<div class="flex flex-row-reverse flex-wrap items-center gap-2 pt-2">
					<Button type="submit" disabled={pending !== null}>
						<Send />
						{meeting ? 'Send invitation' : 'Send'}
					</Button>
					<Button type="submit" variant="soft" formaction="?/save" disabled={pending !== null}>
						{#if pending === 'save'}<Spinner aria-label="Saving" />{/if}
						Save draft
					</Button>
					<Button
						variant="destructive"
						class="mr-auto"
						disabled={pending !== null}
						onclick={() => (draftRef ? (confirmDiscard = true) : leave())}
					>
						Discard
					</Button>
				</div>
			</form>
		{/if}
	</div>
</div>

<AlertDialog.Root bind:open={confirmDiscard}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Discard this draft?</AlertDialog.Title>
			<AlertDialog.Description>
				The saved draft is deleted from the Drafts folder.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Keep</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive-confirm"
				onclick={() => {
					confirmDiscard = false;
					form?.requestSubmit(discardButton ?? undefined);
				}}
			>
				Discard
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
