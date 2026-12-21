/** Runs a change that makes a bubble larger and eases it to its new size. */
export function grow(message: HTMLElement, change: () => void) {
	const bubble = message.querySelector<HTMLElement>(".bubble")!;
	const size = () => ({ width: `${bubble.offsetWidth}px`, height: `${bubble.offsetHeight}px` });
	const before = size();
	change();
	const after = size();
	if (before.width === after.width && before.height === after.height) return;
	bubble.animate([before, after], { duration: 250, easing: "ease-out" });
}
