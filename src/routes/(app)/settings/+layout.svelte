<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { scrollEdges } from '#lib/scroll-edges.js';

	let { children } = $props();

	const tabs = [
		{ href: resolve('/(app)/settings/accounts'), label: 'Mail accounts' },
		{ href: resolve('/(app)/settings/connected-apps'), label: 'Connected apps' }
	];
</script>

<div
	class="scroll-edges relative min-h-0 flex-1 overflow-y-auto px-4 after:hidden"
	{@attach scrollEdges}
>
	<div class="mx-auto flex max-w-160 flex-col gap-6 py-6">
		<nav aria-label="Settings" class="flex gap-1">
			{#each tabs as tab (tab.href)}
				{const active = $derived(page.url.pathname.startsWith(tab.href))}
				<a
					href={tab.href}
					aria-current={active ? 'page' : undefined}
					class={[
						'flex h-10 items-center rounded-full px-4 text-sm font-medium pointer-coarse:h-11',
						active
							? 'bg-primary-soft text-primary-soft-foreground'
							: 'text-muted-foreground hover:bg-muted'
					]}
				>
					{tab.label}
				</a>
			{/each}
		</nav>
		{@render children()}
	</div>
</div>
