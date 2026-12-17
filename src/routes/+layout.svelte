<script lang="ts">
	import './layout.css';
	import { ModeWatcher } from 'mode-watcher';
	import favicon from '#lib/assets/favicon.svg';
	import { Toaster } from '#lib/components/ui/sonner/index.js';
	import * as Tooltip from '#lib/components/ui/tooltip/index.js';

	let { children } = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>Mail</title>
</svelte:head>

<ModeWatcher />
<Toaster />
<!-- Focus that returns to a button after a tap, such as when a drawer closes, shows no tooltip. -->
<Tooltip.Provider ignoreNonKeyboardFocus>
	{@render children()}
</Tooltip.Provider>
