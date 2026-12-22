export const ink = "#121321";
export const steel = "#464760";
export const face = "#303145";
export const rim = "#77798b";
export const gold = "#f3a350";

export function brush(ctx: CanvasRenderingContext2D) {
	return (x: number, y: number, w: number, h: number, color: string) => {
		ctx.fillStyle = color;
		ctx.fillRect(Math.round(x), Math.round(y), w, h);
	};
}

export type Brush = ReturnType<typeof brush>;

export function girder(rect: Brush, x: number, y: number, width: number) {
	rect(x, y, width, 7, ink);
	rect(x, y + 1, width, 4, face);
	rect(x, y + 1, width, 1, steel);
	for (let i = x + 2; i < x + width - 1; i += 10) rect(i, y + 3, 1, 1, rim);
}

export const clamp = (n: number) => Math.max(0, Math.min(1, n));
export const ease = (n: number) => (1 - Math.cos(Math.PI * clamp(n))) / 2;

export const ramp = (n: number, from: number, to: number) => ease((n - from) / (to - from));
export const settle = (n: number, from: number, to: number) =>
	1 - (1 - clamp((n - from) / (to - from))) ** 3;
export const mix = (a: number, b: number, share: number) => a + (b - a) * share;
export const jolt = (n: number, at: number) => Math.sin(Math.PI * clamp((n - at) / 0.07));

export function bot(
	ctx: CanvasRenderingContext2D,
	sheet: CanvasImageSource,
	look: number,
	mood: number,
	x: number,
	y: number,
) {
	for (const row of [1, mood * 50 + 51]) {
		ctx.drawImage(sheet, look * 50 + 1, row, 48, 48, Math.round(x), Math.round(y), 48, 48);
	}
}
