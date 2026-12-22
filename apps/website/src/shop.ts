import { arm, conveyor } from "./assembly.ts";
import { cake, cakeBox, type Flavor } from "./night/bakery.ts";
import { bot, brush, clamp, ease, gold, ink, jolt, ramp, settle } from "./pixels.ts";

export type Order = { at: number; flavor: Flavor } | undefined;
export const SETTLED = 9999;
const LIGHTS = ["#ffe7a3", "#f3a350", "#6be2e1", "#f585c2"];

export function place(W: number, H: number, compact: boolean) {
	const short = H < (compact ? 380 : 262);
	const belt = H - (compact ? 40 : 34);
	const w = compact ? W - 14 : W < 440 ? W - 128 : Math.min(248, Math.round(W * 0.5));
	const top = compact
		? short
			? 118
			: Math.max(150, belt - 252)
		: Math.max(short ? 47 : 74, belt - 190);
	const x = Math.round((W - w) / 2);
	const base = !compact && short ? 26 : 34;
	return {
		belt,
		w,
		top,
		x,
		base,
		screen: { x: x + 7, y: top + 15, w: w - 14, h: belt - base - top - 18 },
	};
}

const DITTO = 0;
type Seat = [look: number, x: number];
function seats(W: number, compact: boolean): Seat[] {
	if (compact) return [];
	if (W >= 640)
		return [
			[7, 14],
			[DITTO, 74],
			[3, W - 122],
			[5, W - 62],
		];
	return W >= 440
		? [
				[DITTO, 26],
				[5, W - 74],
			]
		: [
				[DITTO, 8],
				[5, W - 56],
			];
}

export function dittoSeat(W: number, H: number, compact: boolean) {
	const { belt, top } = place(W, H, compact);
	if (compact) return { x: Math.round(W / 2), y: top - 25 };
	return { x: seats(W, compact).find(([look]) => look === DITTO)![1] + 24, y: belt - 72 };
}

export const DOCK = 0.72;
const STRIP = 15;
const POPS = [0, 0.05, 0.08, 0.1];

export type Stage = { built: number; printed: number; left: number };

export function sunk(W: number, H: number, compact: boolean, { built, printed, left }: Stage) {
	const { top } = place(W, H, compact);
	return Math.round(
		(1 - ramp(built, 0.18, DOCK)) * (H - top + 4) +
			2 * jolt(built, DOCK) +
			ramp(printed, 0.05, 0.6) * (H - STRIP - top) +
			ramp(left, 0.1, 0.42) * (STRIP + 4),
	);
}

export function receiptPlace(W: number, H: number, compact: boolean) {
	const { x, w, top } = place(W, H, compact);
	const beside = !compact && w >= 200;
	const width = beside ? Math.min(160, w - 62) : w - 12;
	const left = beside ? Math.round((W - width - 54) / 2) : x + 6;
	return {
		beside,
		width,
		left,
		slot: top - 1,
		ditto: beside ? left + width + 30 : left + width - 28,
	};
}

export function drawShop(
	c: CanvasRenderingContext2D,
	wall: HTMLCanvasElement,
	W: number,
	H: number,
	stage: Stage,
	sheet: CanvasImageSource,
	compact: boolean,
	order: Order,
	now: number,
) {
	const { built, printed, left } = stage;
	const P = place(W, H, compact),
		r = brush(c),
		{ belt, w, top, base, x } = P;
	c.clearRect(0, 0, W, H);
	if (left >= 0.42) return;
	const down = sunk(W, H, compact, stage);
	c.globalAlpha = 1 - ramp(printed, 0.05, 0.5);
	if (printed < 0.5)
		c.drawImage(
			wall,
			0,
			Math.round(ramp(printed, 0.05, 0.6) * H * 0.35 - (1 - ramp(built, 0.18, DOCK)) * 50),
		);
	c.globalAlpha = 1;
	c.save();
	c.translate(0, down);
	const pop = (i: number) =>
		settle(built, DOCK + 0.02 + POPS[i], DOCK + 0.16 + POPS[i]) * (1 - ramp(printed, 0, 0.18));
	const dittoIsAway = built < 1 || printed > 0;
	const since = order ? now - order.at : Infinity,
		cheer = since < 2600;
	conveyor(r, W, H, belt);
	const crew = seats(W, compact);
	const faces = (list: [number, number][], floor: number) => {
		c.save();
		c.beginPath();
		c.rect(0, 0, W, floor);
		c.clip();
		list.forEach(([look, bx], i) => {
			if (dittoIsAway && look === DITTO) return;
			const beat = cheer ? Math.round(Math.abs(Math.sin(now / 130 + i)) * 4) : 0;
			bot(c, sheet, look, cheer ? 2 : 1, bx, floor - 48 * (look === DITTO ? 1 : pop(i)) - beat);
		});
		c.restore();
	};
	faces(crew, belt - 48);

	r(0, belt + 1, W, 8, "#464760");
	for (let i = -1; i < W / 12 + 1; i++) {
		const bx = i * 12;
		r(bx, belt + 1, 11, 2, "#77798b");
		r(bx + 1, belt + 4, 10, 4, "#303145");
	}

	if (compact)
		faces(
			[
				[5, P.x + 14],
				[DITTO, Math.round(W / 2) - 24],
				[3, P.x + w - 62],
			],
			top - 1,
		);
	else if (W >= 440)
		for (const flip of [false, true]) {
			c.save();
			if (flip) {
				c.translate(W, 0);
				c.scale(-1, 1);
			}
			const at = P.x - 28,
				reach = Math.round(9 + 9 * settle(built, DOCK, DOCK + 0.14));
			arm(r, at, belt - 64, reach);
			c.restore();
		}

	r(x - 1, top + 3, w + 2, belt - top - 3, ink);
	r(x + 3, top - 1, w - 6, belt - top, ink);
	r(x, top + 4, w, belt - top - 5, "#464760");
	r(x + 4, top, w - 8, 6, "#464760");
	r(x, top + 4, 2, belt - top - 5, "#77798b");
	r(x + 4, top, w - 8, 1, "#77798b");
	for (const e of [x + 3, x + w - 5]) {
		r(e, top + 17, 2, belt - base - top - 20, "#2f55c8");
		for (let i = 0; i < 6; i++) r(e, top + 22 + i * 4, 2, 1, "#9fbdff");
	}
	r(x + 5, top + 3, w - 10, 9, ink);
	const n = Math.floor((w - 16) / 7),
		step = Math.floor(now / (cheer ? 90 : 320)),
		lit = ((built - DOCK) / 0.12) * n;
	for (let i = 0; i < n; i++) {
		const bx = x + 9 + (i * (w - 20)) / (n - 1);
		r(bx - 1, top + 5, 4, 5, "#303145");
		r(
			bx,
			top + 6,
			2,
			3,
			i < lit && (i + step) % 4 < 3 ? LIGHTS[cheer ? (i + step) % 4 : 0] : "#604048",
		);
	}
	const s = P.screen;
	r(s.x - 1, s.y - 1, s.w + 2, s.h + 2, ink);
	r(s.x, s.y, s.w, s.h, "#15172e");
	if (built < 1) {
		r(s.x + 8, s.y + 8, 20, 1, "#303145");
		r(s.x + 8, s.y + 8, 1, 12, "#303145");
	}

	const by = belt - base;
	r(x + 2, by + 1, w - 4, 1, "#77798b");
	r(x + 2, by + 2, w - 4, base - 4, "#303145");
	const mid = Math.round(x + w / 2);
	for (const side of [x + 9, x + w - 45])
		for (let i = 0; i < 4; i++) r(side, by + 8 + i * 5, 36, 2, ink);
	for (const side of [x + 5, x + w - 7])
		for (const y of [by + 5, belt - 6]) r(side, y, 2, 2, "#77798b");
	const open = cheer ? ease(since / 200) - ease((since - 1300) / 300) : 0;
	r(mid - 25, by + 3, 50, base - 3, ink);
	r(mid - 24, by + 4, 48, base - 5, "#b65b35");
	r(mid - 24, by + 4, 48, 1, gold);
	r(mid - 20, by + 8, 40, base - 9, ink);
	r(mid - 19, by + 9, 38, base - 11, "#5a2c22");
	const flick = Math.floor(now / 170);
	for (let i = 0; i < 9; i++) {
		const h = 3 + ((i * 7 + flick * 5) % 6);
		r(mid - 18 + i * 4, belt - 2 - h, 4, h, "#f3a350");
		r(mid - 17 + i * 4, belt - 2 - Math.ceil(h / 2), 2, Math.ceil(h / 2), "#ffe7a3");
	}

	const target = compact ? W - 36 : W >= 440 ? W - 64 : W - 40;
	if (order) {
		const out = ease((since - 180) / 300),
			go = ease((since - 480) / 1000),
			lx = mid - 14 + (target - mid + 14) * go;
		if (since > 180) {
			c.save();
			c.globalAlpha = clamp(out * 2);
			if (go < 1) cake(r, lx + 14, belt - 33, 34, order.flavor);
			else cakeBox(r, lx + 14, belt - 33);
			c.restore();
		}
	}
	if (open > 0) {
		const h = Math.round((base - 11) * (1 - open));
		if (h > 0) {
			r(mid - 19, by + 9, 38, h, "#464760");
		}
	} else {
		r(mid - 19, by + 9, 38, 9, "#464760");
		r(mid - 10, by + 12, 20, 2, "#77798b");
	}

	if (cheer && since < 1300)
		for (let i = 0; i < 80; i++) {
			const dice = (n: number) => {
				const v = Math.sin((i + 1) * 127.1 + n * 311.7) * 43758.5453;
				return v - Math.floor(v);
			};
			const sec = since / 1000,
				side = i % 2 ? 1 : -1,
				far = 10 + dice(1) * (compact ? 14 : 100),
				up = 20 + dice(2) * 70;
			const cx = (side > 0 ? x + w - 4 : x + 4) + side * far * (1 - Math.exp(-sec * 3)),
				cy = top + 14 - up * sec + 75 * sec * sec;
			c.globalAlpha = clamp((1.3 - sec) * 2.5);
			r(
				cx,
				cy,
				2 + (i % 3 ? 0 : 1),
				2,
				["#6f97ff", "#75d78d", "#f585c2", "#f5b54a", "#c3a0fa"][i % 5],
			);
		}
	c.globalAlpha = 1;
	c.restore();
}

export function drawCake(canvas: HTMLCanvasElement, flavor: Flavor) {
	canvas.width = 64;
	canvas.height = 40;
	const r = brush(canvas.getContext("2d")!);
	const [a, b] = {
		cherry: ["#ffdcc0", "#ffd0b0"],
		lemon: ["#fff0b8", "#ffe79a"],
		chocolate: ["#ead8c8", "#dfc8b4"],
	}[flavor];
	for (let y = 0; y < 40; y += 4)
		for (let x = 0; x < 64; x += 4) r(x, y, 4, 4, (x + y) % 8 ? a : b);
	cake(r, 32, 3, 34, flavor);
}
