<script lang="ts" module>
	import { type VariantProps, tv } from 'tailwind-variants';
	import { cn, type WithElementRef } from '#lib/utils.js';
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';

	export const buttonVariants = tv({
		base: "group/button inline-flex shrink-0 items-center justify-center rounded-full text-sm font-medium whitespace-nowrap select-none disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
		variants: {
			variant: {
				/** The main action, at most one per view. */
				default: 'bg-primary font-semibold text-primary-foreground hover:bg-primary-strong',
				/** Actions beside the main one. */
				soft: 'bg-primary-soft text-primary-soft-foreground hover:bg-primary-soft-strong',
				/** Leads somewhere or back; with `aria-pressed`, one of several choices. */
				secondary:
					'bg-secondary text-secondary-foreground hover:bg-accent aria-[haspopup]:aria-expanded:bg-accent aria-pressed:bg-selected aria-pressed:text-selected-foreground',
				/** Icon buttons, and with `aria-pressed` toggles. */
				ghost:
					'text-muted-foreground hover:bg-muted hover:text-foreground aria-[haspopup]:aria-expanded:bg-muted aria-[haspopup]:aria-expanded:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground',
				destructive:
					'bg-destructive-tag text-destructive-tag-foreground hover:layer-muted aria-[haspopup]:aria-expanded:layer-muted',
				/** Only for the final confirmation. */
				'destructive-confirm':
					'bg-destructive font-semibold text-destructive-foreground hover:layer-muted',
				link: 'text-primary-ink underline-offset-4 hover:underline'
			},
			size: {
				default: 'h-10 gap-2 px-4 pointer-coarse:h-11',
				/** Inside rows and toolbars. */
				sm: 'h-8 gap-1.5 px-3 pointer-coarse:h-11 pointer-coarse:px-4',
				icon: "size-10 pointer-coarse:size-11 [&_svg:not([class*='size-'])]:size-4.5",
				'icon-sm': "size-8 pointer-coarse:size-11 [&_svg:not([class*='size-'])]:size-4.5",
				'icon-xs': 'size-6',
				/** Takes the size of the text around it. */
				inline: ''
			}
		},
		defaultVariants: {
			variant: 'default',
			size: 'default'
		}
	});

	export type ButtonVariant = VariantProps<typeof buttonVariants>['variant'];
	export type ButtonSize = VariantProps<typeof buttonVariants>['size'];

	export type ButtonProps = WithElementRef<HTMLButtonAttributes> &
		WithElementRef<HTMLAnchorAttributes> & {
			variant?: ButtonVariant;
			size?: ButtonSize;
		};
</script>

<script lang="ts">
	let {
		class: className,
		variant = 'default',
		size = 'default',
		ref = $bindable(null),
		href = undefined,
		type = 'button',
		disabled,
		children,
		...restProps
	}: ButtonProps = $props();
</script>

{#if href}
	<a
		bind:this={ref}
		data-slot="button"
		class={cn(buttonVariants({ variant, size }), className)}
		href={disabled ? undefined : href}
		aria-disabled={disabled}
		role={disabled ? 'link' : undefined}
		tabindex={disabled ? -1 : undefined}
		{...restProps}
	>
		{@render children?.()}
	</a>
{:else}
	<button
		bind:this={ref}
		data-slot="button"
		class={cn(buttonVariants({ variant, size }), className)}
		{type}
		{disabled}
		{...restProps}
	>
		{@render children?.()}
	</button>
{/if}
