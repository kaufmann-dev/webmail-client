<script lang="ts">
	import { tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { fromAction } from 'svelte/attachments';
	import { toast } from 'svelte-sonner';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { NativeSelect, NativeSelectOption } from '#lib/components/ui/native-select/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import {
		EXCHANGE_TRANSPORTS,
		EXCHANGE_TRANSPORT_LABELS,
		type AccountDetails,
		type ExchangeTransport
	} from '#lib/mail-types.js';

	let {
		account,
		error
	}: {
		account: AccountDetails;
		error?: string;
	} = $props();

	const AUTH_LABELS = {
		'app-password': 'App password',
		password: 'Password',
		oauth: 'Microsoft OAuth 2.0'
	} as const;

	let saving = $state(false);
	// svelte-ignore state_referenced_locally
	let transport = $state<ExchangeTransport>(
		account.connection.protocol === 'exchange' ? account.connection.transport : 'ews'
	);
	// svelte-ignore state_referenced_locally
	let server = $state(account.connection.protocol === 'exchange' ? account.connection.server : '');
	// svelte-ignore state_referenced_locally
	let username = $state(
		account.connection.protocol === 'exchange' ? (account.connection.username ?? '') : ''
	);
	let password = $state('');
</script>

<details class="group">
	<summary
		class="flex h-10 cursor-pointer list-none items-center justify-between gap-3 px-4 text-sm -outline-offset-2 hover:bg-muted pointer-coarse:h-11 [&::-webkit-details-marker]:hidden"
	>
		<span class="font-medium">Connection</span>
		<ChevronDown
			class="size-4 shrink-0 text-muted-foreground group-open:rotate-180"
			aria-hidden="true"
		/>
	</summary>
	<div class="flex flex-col gap-6 p-4 pt-3">
		<dl class="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2 text-sm sm:gap-x-6">
			{#if account.connection.protocol === 'exchange'}
				<dt class="text-muted-foreground">Protocol</dt>
				<dd class="min-w-0">{EXCHANGE_TRANSPORT_LABELS[account.connection.transport]}</dd>
				<dt class="text-muted-foreground">Endpoint</dt>
				<dd class="min-w-0 font-mono wrap-anywhere">{account.connection.endpoint}</dd>
				<dt class="text-muted-foreground">Authentication</dt>
				<dd class="min-w-0">
					{account.connection.transport === 'owa' ? 'Forms sign-in (HTTPS)' : 'Basic (HTTPS)'}
				</dd>
			{:else}
				<dt class="text-muted-foreground">Protocol</dt>
				<dd class="min-w-0">IMAP / SMTP</dd>
				<dt class="text-muted-foreground">IMAP</dt>
				<dd class="min-w-0 wrap-anywhere">
					<span class="font-mono">
						{account.connection.imap.host}:{account.connection.imap.port}
					</span>
					<span class="text-muted-foreground">
						· {account.connection.imap.secure ? 'TLS' : 'STARTTLS'}
					</span>
				</dd>
				<dt class="text-muted-foreground">SMTP</dt>
				<dd class="min-w-0 wrap-anywhere">
					<span class="font-mono">
						{account.connection.smtp.host}:{account.connection.smtp.port}
					</span>
					<span class="text-muted-foreground">
						· {account.connection.smtp.secure ? 'TLS' : 'STARTTLS'}
					</span>
				</dd>
				<dt class="text-muted-foreground">User name</dt>
				<dd class="min-w-0 font-mono wrap-anywhere">{account.connection.username}</dd>
				<dt class="text-muted-foreground">Authentication</dt>
				<dd class="min-w-0">{AUTH_LABELS[account.connection.auth]}</dd>
			{/if}
		</dl>

		<div>
			{#if account.provider === 'microsoft'}
				<Button
					href="/accounts/microsoft/connect?email={encodeURIComponent(account.email)}"
					variant="secondary"
					data-sveltekit-reload
				>
					Reconnect with Microsoft
				</Button>
			{:else}
				<form
					method="POST"
					action="?/updateConnection"
					class="grid gap-4"
					{@attach fromAction(enhance, () => () => {
						saving = true;
						return async ({ result, update }) => {
							try {
								await update({ reset: false });
								if (result.type === 'success') {
									await tick();
									password = '';
									if (account.connection.protocol === 'exchange') {
										transport = account.connection.transport;
										server = account.connection.server;
										username = account.connection.username ?? '';
									}
									toast.success('Connection saved');
								}
							} finally {
								saving = false;
							}
						};
					})}
				>
					<input type="hidden" name="id" value={account.id} />
					<input type="hidden" name="provider" value={account.provider} />
					{#if account.connection.protocol === 'exchange'}
						<div class="grid gap-4 sm:grid-cols-2">
							<div class="grid gap-2">
								<Label for="transport-{account.id}">Protocol</Label>
								<NativeSelect
									id="transport-{account.id}"
									name="transport"
									bind:value={transport}
									class="w-full"
								>
									{#each EXCHANGE_TRANSPORTS as option (option)}
										<NativeSelectOption value={option}>
											{EXCHANGE_TRANSPORT_LABELS[option]}
										</NativeSelectOption>
									{/each}
								</NativeSelect>
							</div>
							<div class="grid gap-2">
								<Label for="server-{account.id}">Server</Label>
								<Input
									id="server-{account.id}"
									name="server"
									bind:value={server}
									required
									autocomplete="off"
									placeholder="webmail.example.org"
								/>
							</div>
						</div>
						<div class="grid gap-2">
							<Label for="username-{account.id}">User name</Label>
							<Input
								id="username-{account.id}"
								name="username"
								bind:value={username}
								autocomplete="off"
								placeholder="DOMAIN\user"
								aria-describedby="username-hint-{account.id}"
							/>
							<p
								id="username-hint-{account.id}"
								class="text-xs wrap-anywhere text-muted-foreground"
							>
								Leave empty to sign in with {account.email}.
							</p>
						</div>
					{/if}
					<div class="grid gap-2">
						<Label for="password-{account.id}">
							{account.provider === 'gmail' ? 'New app password' : 'New password'}
						</Label>
						<Input
							id="password-{account.id}"
							name="password"
							type="password"
							bind:value={password}
							required={account.connection.protocol !== 'exchange'}
							autocomplete="new-password"
							placeholder={account.connection.protocol === 'exchange'
								? 'Leave empty to keep the current one'
								: account.provider === 'gmail'
									? 'Enter a new app password'
									: 'Enter a new password'}
						/>
					</div>
					{#if error}
						<p class="text-sm wrap-anywhere text-destructive" role="alert">{error}</p>
					{/if}
					<div class="flex justify-end">
						<Button type="submit" variant="soft" disabled={saving}>
							{#if saving}<Spinner aria-label="Testing connection" />{/if}
							Test and save
						</Button>
					</div>
				</form>
			{/if}
		</div>
	</div>
</details>
