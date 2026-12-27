export const HELD_MS = 1500;

const CATCH_UP_MS = { running: 400, ended: 100 };
const SLOWEST_PER_MS = { running: 0.06, ended: 0.4 };

export function typedTo(
	from: number,
	length: number,
	elapsedMs: number,
	pace: "running" | "ended",
): number {
	const perMs = Math.max(SLOWEST_PER_MS[pace], (length - from) / CATCH_UP_MS[pace]);
	return Math.min(length, from + perMs * elapsedMs);
}

export function cutAt(text: string, length: number): string {
	const end = Math.floor(length);
	const splitsAPair = /[\uD800-\uDBFF]/.test(text.charAt(end - 1));
	return text.slice(0, splitsAPair && end < text.length ? end - 1 : end);
}
