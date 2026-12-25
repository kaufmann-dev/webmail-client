<script lang="ts">
	import { enhance } from '$app/forms';
	import { fromAction } from 'svelte/attachments';
	import * as Alert from '#lib/components/ui/alert/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { NativeSelect, NativeSelectOption } from '#lib/components/ui/native-select/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import {
		EXCHANGE_TRANSPORTS,
		EXCHANGE_TRANSPORT_LABELS,
		PROVIDER_LABELS,
		type Provider
	} from '#lib/mail-types.js';

	let { data, form } = $props();

	// svelte-ignore state_referenced_locally
	let provider = $state<Provider>((form?.provider as Provider) || 'gmail');
	let pending = $state(false);

	const HELP: Record<Provider, string> = {
		gmail:
			'Use a Google app password, not your Google password. It requires 2-Step Verification: Google Account → Security → App passwords.',
		purelymail:
			'Use your Purelymail password, or an app password if two-factor authentication is on.',
		microsoft:
			'Sign in with Microsoft. Your organization may require an administrator to approve this app.',
		exchange:
			"Your organization's Exchange server (Outlook on the web). Connects via EWS or OWA with your user name and password."
	};
</script>

<svelte:head><title>Add account · Mail</title></svelte:head>

<section class="flex flex-col gap-6 rounded-xl bg-card p-4 sm:p-6">
	<h1 class="text-xl font-semibold">Add account</h1>

	<fieldset class="flex flex-col gap-2">
		<legend class="mb-2 text-sm font-medium">Provider</legend>
		<div class="flex flex-wrap gap-2">
			{#each ['gmail', 'purelymail', 'microsoft', 'exchange'] as const as option (option)}
				<label
					class={[
						'flex h-10 cursor-pointer items-center gap-2 rounded-full px-4 text-sm font-medium pointer-coarse:h-11',
						provider === option ? 'bg-selected' : 'bg-muted hover:bg-accent'
					]}
				>
					<input type="radio" name="provider-choice" value={option} bind:group={provider} />
					{PROVIDER_LABELS[option]}
				</label>
			{/each}
		</div>
		<p class="text-xs text-muted-foreground">{HELP[provider]}</p>
	</fieldset>

	{#if provider === 'microsoft'}
		{#if !data.microsoftAvailable}
			<Alert.Root>
				<Alert.Title>Microsoft accounts are not set up on this server</Alert.Title>
				<Alert.Description>
					Set MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET for an Entra app registration (see the
					README).
				</Alert.Description>
			</Alert.Root>
		{:else}
			<form
				method="GET"
				action="/accounts/microsoft/connect"
				data-sveltekit-reload
				class="flex flex-col gap-4"
			>
				<div class="grid gap-2">
					<Label for="ms-email">Email address</Label>
					<Input id="ms-email" name="email" type="email" required autocomplete="email" />
				</div>
				{#if data.microsoftError}
					<p class="text-sm wrap-anywhere text-destructive" role="alert">{data.microsoftError}</p>
				{/if}
				<div class="flex justify-end"><Button type="submit">Continue with Microsoft</Button></div>
			</form>
		{/if}
	{:else}
		<form
			method="POST"
			action="?/create"
			class="flex flex-col gap-4"
			{@attach fromAction(enhance, () => () => {
				pending = true;
				return async ({ update }) => {
					await update({ reset: false });
					pending = false;
				};
			})}
		>
			<input type="hidden" name="provider" value={provider} />
			<div class="grid gap-2">
				<Label for="email">Email address</Label>
				<Input
					id="email"
					name="email"
					type="email"
					required
					autocomplete="email"
					value={form?.email ?? ''}
				/>
			</div>
			<div class="grid gap-2">
				<Label for="displayName">Sender name</Label>
				<Input
					id="displayName"
					name="displayName"
					autocomplete="name"
					value={form?.displayName ?? ''}
				/>
			</div>
			{#if provider === 'exchange'}
				<div class="grid gap-2">
					<Label for="transport">Protocol</Label>
					<NativeSelect
						id="transport"
						name="transport"
						value={form?.transport ?? 'ews'}
						class="w-full"
					>
						{#each EXCHANGE_TRANSPORTS as option (option)}
							<NativeSelectOption value={option}>
								{EXCHANGE_TRANSPORT_LABELS[option]}
							</NativeSelectOption>
						{/each}
					</NativeSelect>
					<p class="text-xs text-muted-foreground">
						Use OWA if your organization blocks /EWS/Exchange.asmx.
					</p>
				</div>
				<div class="grid gap-2">
					<Label for="server">Server</Label>
					<Input
						id="server"
						name="server"
						required
						autocomplete="off"
						placeholder="webmail.example.org"
						value={form?.server ?? ''}
					/>
				</div>
				<div class="grid gap-2">
					<Label for="username">User name</Label>
					<Input
						id="username"
						name="username"
						autocomplete="username"
						placeholder="DOMAIN\user"
						value={form?.username ?? ''}
					/>
					<p class="text-xs text-muted-foreground">Leave empty to sign in with the address.</p>
				</div>
			{/if}
			<div class="grid gap-2">
				<Label for="password">{provider === 'gmail' ? 'App password' : 'Password'}</Label>
				<Input id="password" name="password" type="password" required autocomplete="off" />
			</div>
			{#if form?.error}
				<Alert.Root variant="destructive">
					<Alert.Title class="wrap-anywhere">{form.error}</Alert.Title>
				</Alert.Root>
			{/if}
			<div class="flex justify-end">
				<Button type="submit" disabled={pending}>
					{#if pending}<Spinner aria-label="Testing connection" />{/if}
					Test and add
				</Button>
			</div>
		</form>
	{/if}
</section>
