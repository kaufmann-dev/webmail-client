/**
 * Marks a scroll area with `data-above` and `data-below` while content is hidden there; the
 * `scroll-edges` class draws the lines.
 */
export function scrollEdges(area: HTMLElement) {
	const update = () => {
		area.toggleAttribute('data-above', area.scrollTop > 0);
		// Fractional sizes can leave less than a pixel at the end.
		const below = area.scrollHeight - area.clientHeight - area.scrollTop;
		area.toggleAttribute('data-below', below > 1);
	};
	const sizes = new ResizeObserver(update);
	const observe = () => {
		sizes.disconnect();
		sizes.observe(area);
		for (const child of area.children) sizes.observe(child);
	};
	const children = new MutationObserver(observe);
	children.observe(area, { childList: true });
	area.addEventListener('scroll', update, { passive: true });
	observe();
	return () => {
		sizes.disconnect();
		children.disconnect();
		area.removeEventListener('scroll', update);
	};
}
