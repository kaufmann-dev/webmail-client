<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { toggleMode } from 'mode-watcher';
	import CircleUser from '@lucide/svelte/icons/circle-user';
	import LogOut from '@lucide/svelte/icons/log-out';
	import PenSquare from '@lucide/svelte/icons/pen-square';
	import SunMoon from '@lucide/svelte/icons/sun-moon';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
	import { authClient } from '#lib/auth-client.js';

	let { user }: { user: { name: string; email: string } } = $props();

	const links = [
		{
			href: resolve('/(app)/mail/[scope]/[...folder]', { scope: 'all', folder: 'inbox' }),
			match: '/mail',
			label: 'Mail'
		},
		{ href: resolve('/(app)/settings/accounts'), match: '/settings', label: 'Settings' }
	];

	async function signOut() {
		// Ends the local session, then Pocket ID's session (RP-initiated logout) when available.
		const { data } = await authClient.signOut({ callbackURL: '/login', disableRedirect: true });
		window.location.assign(data?.url ?? '/login');
	}
</script>

<header>
	<div class="mx-auto flex h-16 max-w-[1600px] items-center gap-2 px-4">
		<nav class="flex min-w-0 flex-1 items-center gap-1" aria-label="Main">
			{#each links as link (link.match)}
				{const active = $derived(page.url.pathname.startsWith(link.match))}
				<a
					href={link.href}
					aria-current={active ? 'page' : undefined}
					class={[
						'flex h-10 items-center rounded-full px-4 text-sm whitespace-nowrap pointer-coarse:h-11',
						active ? 'bg-muted font-semibold' : 'font-medium text-muted-foreground hover:bg-muted'
					]}
				>
					{link.label}
				</a>
			{/each}
		</nav>
		<!-- Settings and the editor have a main action of their own. -->
		<Button
			href={resolve('/(app)/compose')}
			variant={page.url.pathname.startsWith('/mail') ? 'default' : 'soft'}
			class="max-sm:size-11 max-sm:px-0"
		>
			<PenSquare />
			<span class="hidden sm:inline">Compose</span>
			<span class="sr-only sm:hidden">Compose</span>
		</Button>
		<DropdownMenu.Root>
			<DropdownMenu.Trigger>
				{#snippet child({ props })}
					<Button
						{...props}
						variant="ghost"
						class="max-w-48 min-w-0 max-md:size-10 max-md:px-0 pointer-coarse:max-md:size-11"
						aria-label="Account menu"
					>
						<CircleUser class="size-4.5" />
						<span class="hidden truncate md:inline">{user.name || user.email}</span>
					</Button>
				{/snippet}
			</DropdownMenu.Trigger>
			<DropdownMenu.Content
				align="end"
				class="w-max max-w-[calc(100vw-2rem)] min-w-(--bits-dropdown-menu-anchor-width)"
			>
				<DropdownMenu.Label class="truncate">
					{user.email}
				</DropdownMenu.Label>
				<DropdownMenu.Separator />
				<DropdownMenu.Item onSelect={toggleMode}>
					<SunMoon />
					Toggle theme
				</DropdownMenu.Item>
				<DropdownMenu.Item onSelect={signOut}>
					<LogOut />
					Sign out
				</DropdownMenu.Item>
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	</div>
</header>
