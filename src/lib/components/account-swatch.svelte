<script lang="ts">
	import type { AccountColor } from '#lib/mail-types.js';

	let { color, class: className = '' }: { color: AccountColor; class?: string } = $props();
</script>

<!-- `data-accent` sets the --brand-* colors of that accent of the theme for this element. -->
<span
	aria-hidden="true"
	data-accent={color}
	class={[
		'inline-block size-2.5 shrink-0 rounded-[3px] bg-(--brand-light) dark:bg-(--brand-dark)',
		className
	]}
></span>
