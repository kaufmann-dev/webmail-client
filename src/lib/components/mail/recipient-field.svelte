<script lang="ts">
	import { tick, untrack } from 'svelte';
	import X from '@lucide/svelte/icons/x';
	import {
		formatRecipients,
		isComplete,
		isEmail,
		parseRecipients,
		recipientText,
		uniqueRecipients
	} from '#lib/addresses.js';
	import TooltipButton from '#lib/components/tooltip-button.svelte';
	import type { Address } from '#lib/mail-types.js';

	let {
		id,
		name,
		label,
		value = $bindable(),
		ownDomain,
		onchange
	}: {
		id: string;
		name: string;
		label: string;
		/** The recipients as text (`formatRecipients`), including what is still being typed. */
		value: string;
		/** The sender's domain; recipients elsewhere show theirs. */
		ownDomain: string;
		/** Called for changes that fire no input event. */
		onchange: () => void;
	} = $props();

	let people = $state.raw(untrack(() => uniqueRecipients(parseRecipients(value))));
	let text = $state('');
	/** Where the text input sits among the chips: at the end, or in place of the edited one. */
	let position = $state(untrack(() => people.length));
	let editing: Address | null = null;
	let field = $state<HTMLElement | null>(null);
	let input = $state<HTMLInputElement | null>(null);

	// Leaving the field by clicking adds the chip once the click is over: a chip that moves the page
	// in between would make the click miss its button.
	let pointerDown = false;
	let commitAfterClick = false;

	const merged = () =>
		uniqueRecipients([
			...people.slice(0, position),
			...parseRecipients(text),
			...people.slice(position)
		]);

	function update() {
		value = formatRecipients(merged());
	}

	/** Turns the typed text into chips. */
	function commit() {
		people = merged();
		position = people.length;
		text = '';
		editing = null;
		update();
	}

	async function focusInput() {
		await tick();
		input?.focus();
	}

	async function edit(person: Address) {
		commit();
		position = people.indexOf(person);
		people = people.filter((p) => p !== person);
		text = recipientText(person);
		editing = person;
		update();
		await focusInput();
		input?.select();
	}

	function remove(person: Address) {
		if (people.indexOf(person) < position) position -= 1;
		people = people.filter((p) => p !== person);
		update();
		onchange();
		focusInput();
	}

	const chips = () => [...(field?.querySelectorAll<HTMLElement>('[data-recipient]') ?? [])];

	function oninput() {
		const separator = text.at(-1);
		if ((separator === ',' || separator === ';') && isComplete(text.slice(0, -1))) commit();
		else update();
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.isComposing) return;
		if (event.key === 'Enter') {
			// Never submits the form.
			event.preventDefault();
			if (text) commit();
		} else if (event.key === 'Escape' && editing) {
			event.preventDefault();
			text = recipientText(editing);
			commit();
		} else if (
			(event.key === 'Backspace' || event.key === 'ArrowLeft') &&
			!text &&
			!event.repeat &&
			position > 0
		) {
			event.preventDefault();
			chips()[position - 1]?.focus();
		}
	}

	function onChipKeydown(event: KeyboardEvent, person: Address) {
		if (event.key === 'Backspace' || event.key === 'Delete') {
			event.preventDefault();
			if (!event.repeat) remove(person);
		} else if (event.key === 'Escape') {
			event.preventDefault();
			input?.focus();
		} else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
			event.preventDefault();
			const all = chips();
			const next =
				all.indexOf(event.currentTarget as HTMLElement) + (event.key === 'ArrowLeft' ? -1 : 1);
			if (next >= all.length) input?.focus();
			else all[next]?.focus();
		}
	}

	function onpaste(event: ClipboardEvent & { currentTarget: HTMLInputElement }) {
		const pasted = event.clipboardData?.getData('text/plain').trim() ?? '';
		const { selectionStart, selectionEnd } = event.currentTarget;
		const combined =
			text.slice(0, selectionStart ?? text.length) + pasted + text.slice(selectionEnd ?? undefined);
		// Anything else is pasted as text to go on typing.
		if (!/[\r\n]/.test(pasted) && !isComplete(combined)) return;
		event.preventDefault();
		text = combined;
		commit();
		onchange();
	}

	function onblur() {
		if (pointerDown) commitAfterClick = true;
		else if (text || editing) commit();
	}

	function onpointerup() {
		pointerDown = false;
		if (!commitAfterClick) return;
		commitAfterClick = false;
		setTimeout(() => {
			if (document.activeElement !== input && (text || editing)) commit();
		});
	}

	/** A click beside the chips goes to the text input. */
	function onpointerdown(event: PointerEvent) {
		if (event.target !== event.currentTarget) return;
		event.preventDefault();
		input?.focus();
	}
</script>

<svelte:window
	onpointerdowncapture={() => (pointerDown = true)}
	{onpointerup}
	onpointercancel={onpointerup}
/>

{#snippet chip(person: Address)}
	{const valid = $derived(isEmail(person.address))}
	{const named = $derived(valid && person.name !== '' && person.name !== person.address)}
	{const domain = $derived(person.address.slice(person.address.lastIndexOf('@') + 1))}
	<span
		class={[
			'flex max-w-full min-w-0 items-center rounded-xl border bg-background',
			!valid && 'border-destructive'
		]}
	>
		<TooltipButton
			variant="ghost"
			size="xs"
			class="h-5.5 min-w-0 shrink gap-1 rounded-xl pr-1 pl-2 text-sm font-normal"
			tooltip={valid ? person.address : 'Not a valid email address'}
			tabindex={-1}
			data-recipient
			onclick={() => edit(person)}
			onkeydown={(event: KeyboardEvent) => onChipKeydown(event, person)}
		>
			<span class="sr-only">Edit</span>
			<span class="truncate">
				{named ? person.name : valid ? person.address : recipientText(person)}
			</span>
			{#if named && domain.toLowerCase() !== ownDomain.toLowerCase()}
				<span class="max-w-40 shrink-0 truncate text-muted-foreground">· {domain}</span>
			{/if}
			{#if !valid}<span class="sr-only">(not a valid email address)</span>{/if}
		</TooltipButton>
		<TooltipButton
			variant="ghost"
			size="icon-xs"
			class="size-5.5 rounded-xl"
			tooltip="Remove"
			tabindex={-1}
			onclick={() => remove(person)}
		>
			<X />
			<span class="sr-only">Remove {person.name || person.address}</span>
		</TooltipButton>
	</span>
{/snippet}

<div
	bind:this={field}
	role="group"
	aria-label={label}
	class="relative flex min-h-8 w-full min-w-0 cursor-text flex-wrap items-center gap-1 rounded-2xl border border-transparent bg-accent px-1 py-0.5 has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-3 has-[input:focus-visible]:ring-ring/30"
	{onpointerdown}
>
	{#each people.slice(0, position) as person (person)}
		{@render chip(person)}
	{/each}
	<input
		bind:this={input}
		bind:value={text}
		{id}
		type="text"
		autocomplete="email"
		autocapitalize="off"
		spellcheck="false"
		placeholder={people.length ? '' : 'name@example.com'}
		aria-describedby="{id}-hint"
		data-inner-input
		class={[
			'h-6 flex-1 bg-transparent px-1.5 text-base outline-none placeholder:text-muted-foreground md:text-sm',
			// Empty, it fits beside the chips instead of taking a row of its own.
			text || !people.length ? 'min-w-40' : 'min-w-4'
		]}
		{oninput}
		{onkeydown}
		{onpaste}
		{onblur}
	/>
	{#each people.slice(position) as person (person)}
		{@render chip(person)}
	{/each}
	<span id="{id}-hint" class="sr-only">
		Press Enter to add a recipient, or the left arrow key to reach the ones added.
	</span>
</div>
<input type="hidden" {name} {value} />
