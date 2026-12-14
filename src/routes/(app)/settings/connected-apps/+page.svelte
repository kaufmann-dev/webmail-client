<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { SvelteSet } from 'svelte/reactivity';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import AccessGrantFields from '#lib/components/access-grant-fields.svelte';
	import CopyField from '#lib/components/copy-field.svelte';
	import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { postAction } from '#lib/form-action.js';

	let { data } = $props();

	let revoking = $state<{ clientId: string; name: string } | null>(null);
	// A revoked app disappears at once; revoking finishes in the background.
	const revoked = new SvelteSet<string>();
	const saving = new SvelteSet<string>();
	const apps = $derived(data.apps.filter((app) => !revoked.has(app.clientId)));
	const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
	const claudeCode = $derived(`claude mcp add -s user --transport http mail ${data.mcpUrl}`);
	const codex = $derived(`codex mcp add mail --url ${data.mcpUrl}`);
	const agy = $derived(`agy mcp add mail ${data.mcpUrl}`);

	async function revoke(clientId: string) {
		if (revoked.has(clientId)) return;
		revoked.add(clientId);
		const { error } = await postAction(`${resolve('/(app)/settings/connected-apps')}?/revoke`, {
			clientId
		});
		if (error) {
			revoked.delete(clientId);
			toast.error(error);
		}
		await invalidateAll();
	}
</script>

<svelte:head><title>Connected apps · Mail</title></svelte:head>

<section class="flex flex-col gap-4" aria-labelledby="connect">
	<div class="flex flex-col gap-1">
		<h1 id="connect" class="text-xl font-semibold">Connect an app</h1>
		<p class="text-sm text-muted-foreground">
			Add this URL as a remote MCP server (Streamable HTTP). The app opens a browser window where
			you sign in with Pocket ID and choose the mail accounts it may use. No API key is needed.
		</p>
	</div>
	<CopyField value={data.mcpUrl} label="MCP URL" />
	<dl class="flex flex-col gap-4 text-sm">
		<div class="flex flex-col gap-2">
			<dt class="font-medium">Claude Code</dt>
			<dd class="flex flex-col gap-2">
				<CopyField value={claudeCode} label="Claude Code command" />
				<span class="text-muted-foreground">
					Then run <code>/mcp</code> and choose Authenticate.
				</span>
			</dd>
		</div>
		<div class="flex flex-col gap-2">
			<dt class="font-medium">Codex</dt>
			<dd class="flex flex-col gap-2">
				<CopyField value={codex} label="Codex command" />
				<span class="text-muted-foreground">Then run <code>codex mcp login mail</code>.</span>
			</dd>
		</div>
		<div class="flex flex-col gap-2">
			<dt class="font-medium">Antigravity CLI (<code>agy</code>)</dt>
			<dd class="flex flex-col gap-2">
				<CopyField value={agy} label="Antigravity CLI command" />
				<span class="text-muted-foreground">
					Then run <code>/mcp</code>, select the server, and choose Authenticate.
				</span>
			</dd>
		</div>
	</dl>
</section>

<section class="flex flex-col gap-4" aria-labelledby="apps">
	<div class="flex flex-col gap-1">
		<h2 id="apps" class="text-xl font-semibold">Connected apps</h2>
		<p class="text-sm text-muted-foreground">
			Each app can only use the mail accounts you allow here. Changes apply to its next request.
		</p>
	</div>

	{#each apps as app (app.clientId)}
		{@const allowed = data.accounts.filter((account) => app.access[account.id]).length}
		<details class="group rounded-lg border">
			<summary
				class="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 p-4 [&::-webkit-details-marker]:hidden"
			>
				<h3 class="min-w-0 truncate font-medium">{app.name}</h3>
				<span class="text-sm text-muted-foreground">
					{allowed
						? `${allowed} of ${data.accounts.length} ${data.accounts.length === 1 ? 'account' : 'accounts'}`
						: 'No accounts'}
				</span>
				<span class="flex-1"></span>
				<span class="text-xs text-muted-foreground">
					Authorized {longDate.format(app.grantedAt)}
				</span>
				<ChevronDown
					class="size-4 shrink-0 text-muted-foreground group-open:rotate-180"
					aria-hidden="true"
				/>
			</summary>
			<form
				method="POST"
				action="?/save"
				class="flex flex-col gap-3 px-4 pb-4"
				use:enhance={() => {
					saving.add(app.clientId);
					return async ({ result, update }) => {
						saving.delete(app.clientId);
						if (result.type === 'success') {
							toast.success(`Saved access for ${app.name}`);
						} else if (result.type === 'failure') {
							toast.error(
								typeof result.data?.error === 'string'
									? result.data.error
									: `Could not save access for ${app.name}.`
							);
						} else if (result.type === 'error') {
							toast.error(result.error?.message || `Could not save access for ${app.name}.`);
						}
						await update({ reset: false });
					};
				}}
			>
				<input type="hidden" name="clientId" value={app.clientId} />
				{#if data.accounts.length}
					<AccessGrantFields accounts={data.accounts} access={app.access} idPrefix={app.clientId} />
				{:else}
					<p class="text-sm text-muted-foreground">Add a mail account first.</p>
				{/if}
				<div class="flex flex-wrap gap-2">
					<Button
						type="submit"
						size="sm"
						disabled={!data.accounts.length || saving.has(app.clientId)}
					>
						Save access
					</Button>
					<span class="flex-1"></span>
					<Button
						variant="ghost"
						size="sm"
						class="text-destructive"
						onclick={() => (revoking = { clientId: app.clientId, name: app.name })}
					>
						Revoke
					</Button>
				</div>
			</form>
		</details>
	{:else}
		<div class="flex flex-col gap-2 rounded-lg border p-4 text-sm">
			<p class="font-medium">No apps connected yet</p>
			<p class="text-muted-foreground">Connect one with the steps above.</p>
		</div>
	{/each}
</section>

<AlertDialog.Root
	open={revoking !== null}
	onOpenChange={(open) => {
		if (!open) revoking = null;
	}}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title class="wrap-anywhere">Revoke {revoking?.name}?</AlertDialog.Title>
			<AlertDialog.Description>
				It loses access to all mail accounts and has to be authorized again.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
			<AlertDialog.Action
				class="bg-destructive text-white hover:bg-destructive/90"
				onclick={() => {
					if (revoking) revoke(revoking.clientId);
					revoking = null;
				}}
			>
				Revoke
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
