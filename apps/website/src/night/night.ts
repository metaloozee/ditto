import {
	bot,
	type Brush,
	brush,
	clamp,
	ease,
	girder,
	gold,
	ink,
	jolt,
	mix,
	ramp,
	settle,
} from "../pixels.ts";
import { DOCK } from "../shop.ts";
import { cake, laptop } from "./bakery.ts";
import { loft } from "./loft.ts";

export const LENGTH = 12;
export type Words = readonly [left: number, top: number, right: number, bottom: number];
const { min, max, round, floor, sin, PI } = Math;

function cushion(
	r: Brush,
	x: number,
	y: number,
	w: number,
	h: number,
	steps: number[],
	color: string,
) {
	r(x + steps.length, y, w - 2 * steps.length, h, color);
	for (let i = 0; i < steps.length; i++) {
		const d = steps[i];
		r(x + i, y + d, 1, h - 2 * d, color);
		r(x + w - 1 - i, y + d, 1, h - 2 * d, color);
	}
}

function dream(
	c: CanvasRenderingContext2D,
	x: number,
	y: number,
	t: number,
	wide: boolean,
	asleep: number,
) {
	const pad = wide ? 20 : 0;
	const r = brush(c);
	for (const [dx, dy, w, from] of [
		[-17 - pad, 33 + pad, 5, 0.1],
		[-13 - pad, 26 + pad, 8, 0.35],
	]) {
		if (asleep < from) return;
		cushion(r, x + dx, y + dy, w, w, [2, 1], ink);
		cushion(r, x + dx + 1, y + dy + 1, w - 2, w - 2, [1], "#fff6de");
	}
	const grown = settle(asleep, 0.5, 1);
	if (grown === 0) return;
	c.save();
	c.globalAlpha = grown;
	const size = 0.9 + 0.1 * grown;
	c.translate(x - 13 - pad, y + 26 + pad);
	c.scale(size, size);
	c.translate(-(x - 13 - pad), -(y + 26 + pad));
	const puffs = [
		[0, -8, 17],
		[-17, -5, 15],
		[17, -5, 15],
		[-22, 6, 12],
		[22, 6, 12],
		[-11, 11, 13],
		[11, 11, 13],
		[0, 11, 15],
	];
	for (const [inset, color] of [
		[0, ink],
		[1, "#c3bfd9"],
		[3, "#fffae9"],
	] as const) {
		for (const [dx, dy, radius] of puffs) {
			const a = radius - inset + pad;
			cushion(r, x + dx - a, y + dy - a, 2 * a, 2 * a, [7, 5, 4, 3, 2, 1, 1], color);
		}
		r(x - 20, y - 9, 40, 24, color);
	}
	if (wide) {
		cake((dx, dy, w, h, color) => r(x + dx * 2, y - 35 + dy * 2, w * 2, h * 2, color), 0, 0);
	} else {
		cake(r, x, y - 18);
	}
	c.restore();
	for (let i = 0; i < 3; i++) {
		const f = (t / 3.6 + i / 3) % 1;
		const size = 4 + round(4 * f);
		const left = x - pad - 46 - round(13 * f);
		const top = y + pad + 29 - round(48 * f);
		c.globalAlpha = grown * ease(f / 0.15) * ease((1 - f) / 0.18);
		for (const dy of [0, size]) r(left - 1, top + dy - 1, size + 2, 4, "#493657");
		for (let j = 0; j < size - 1; j++) r(left + size - j - 3, top + j, 4, 3, "#493657");
		r(left, top, size, 2, "#fffbe1");
		r(left, top + size, size, 2, "#fffbe1");
		for (let j = 0; j < size - 1; j++) r(left + size - j - 2, top + 1 + j, 2, 1, "#fffbe1");
	}
	c.globalAlpha = 1;
}

function sleeper(r: Brush, x: number, y: number) {
	const hair = "#44253a";
	const curls = "#793a40";
	const skin = "#f7a46e";
	const peach = "#ffbf84";
	cushion(r, x - 32, y + 2, 65, 26, [6, 4, 2, 2, 1, 1], ink);
	cushion(r, x - 31, y + 3, 63, 24, [5, 3, 2, 1, 1], "#aaa9d1");
	cushion(r, x - 30, y + 3, 61, 20, [4, 2, 1, 1], "#e6dfef");
	for (const [dx, dy, w, h] of [
		[-26, -23, 22, 21],
		[-21, -20, 42, 39],
		[-24, -10, 46, 26],
	]) {
		cushion(r, x + dx, y + dy, w, h, [8, 6, 4, 3, 2, 2, 1, 1], ink);
		cushion(r, x + dx + 1, y + dy + 1, w - 2, h - 2, [7, 5, 3, 2, 2, 1, 1], hair);
	}
	cushion(r, x - 23, y - 21, 14, 10, [4, 2, 1, 1], curls);
	r(x - 19, y - 20, 6, 2, "#b05740");
	r(x - 22, y - 17, 3, 2, "#b05740");
	cushion(r, x - 16, y - 12, 36, 31, [8, 5, 4, 3, 2, 1, 1, 1], ink);
	cushion(r, x - 15, y - 11, 34, 29, [7, 4, 3, 2, 1, 1, 1], skin);
	cushion(r, x - 11, y - 9, 30, 24, [6, 4, 2, 1, 1, 1], peach);
	cushion(r, x - 20, y + 1, 8, 10, [3, 1, 1], hair);
	cushion(r, x - 19, y + 2, 7, 8, [2, 1], skin);
	r(x - 17, y + 5, 3, 2, "#dc6b52");
	for (const [dx, dy, w] of [
		[-18, -14, 10],
		[-13, -17, 14],
		[-3, -18, 14],
		[7, -15, 10],
	]) {
		cushion(r, x + dx, y + dy, w, 12, [4, 2, 1, 1], hair);
		cushion(r, x + dx + 1, y + dy + 1, w - 2, 7, [2, 1], curls);
		r(x + dx + 3, y + dy + 2, 4, 1, "#ab5241");
	}
	for (const dx of [-9, 5]) {
		r(x + dx + 1, y - 2, 5, 1, "#a94b3c");
		r(x + dx, y + 2, 7, 2, ink);
		r(x + dx - 1, y + 1, 2, 2, ink);
		r(x + dx + 6, y + 1, 2, 2, ink);
		r(x + dx - 1, y + 6, 7, 3, "#fa8262");
	}
	r(x + 1, y + 5, 2, 2, "#e78257");
	r(x, y + 10, 5, 2, hair);
	r(x + 4, y + 9, 2, 1, hair);
}

function bed(
	c: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	t: number,
	short: boolean,
	wide: boolean,
	asleep: number,
) {
	const r = brush(c);
	const breath = round(1 - Math.cos((t * PI) / 2));
	const top = y - 27 - breath;
	const feet = short ? 11 : 24;
	r(x, y - 38, w, short ? 46 : 51, ink);
	r(x + 2, y - 36, w - 4, short ? 41 : 44, "#704149");
	r(x + 2, y - 35, w - 4, 3, "#b76345");
	r(x + 2, y - 17, w - 4, 19, "#d89b69");
	for (const dx of [0, w - 10]) {
		const post = dx ? y - 35 : y - 55;
		r(x + dx, post, 10, y + feet - post, ink);
		r(x + dx + 1, post + 1, 8, y + feet - 3 - post, "#894538");
		r(x + dx + 2, post + 2, 3, y + feet - 6 - post, "#ca7246");
		r(x + dx + 1, post + 8, 8, 3, gold);
		cushion(r, x + dx - 1, post - 5, 12, 10, [3, 1, 1], ink);
		cushion(r, x + dx, post - 4, 10, 8, [2, 1], gold);
		r(x + dx + 2, post - 3, 4, 2, "#ffe199");
	}
	r(x + 10, y - 18, w - 20, 19, ink);
	r(x + 11, y - 17, w - 22, 16, "#938aac");
	r(x + 11, y - 16, w - 22, 7, "#ebdced");
	sleeper(r, x + 43, y - 44);
	const l = x + 32;
	const right = x + w - 10;
	cushion(r, l, top, right - l, y + 6 - top, [6, 4, 2, 2, 1, 1], ink);
	cushion(r, l + 1, top + 1, right - l - 2, y + 4 - top, [5, 3, 2, 1, 1], "#383774");
	r(l + 3, top + 5, right - l - 6, 17, "#5454ae");
	for (let i = l + 7; i < right - 8; i += 20) {
		const sy = top + 13 + ((i - l - 7) % 40 ? 5 : 0);
		r(i, sy - 2, 1, 5, "#d9cdff");
		r(i - 2, sy, 5, 1, "#d9cdff");
		r(i + 4, sy + 7, 2, 2, "#9693ee");
	}
	r(l + 3, top + 3, right - l - 6, 6, ink);
	r(l + 3, top + 2, right - l - 6, 5, "#9494ec");
	r(l + 5, top + 2, right - l - 10, 2, "#c1bfff");
	cushion(r, l + 22, top - 3, 14, 10, [3, 1, 1], ink);
	cushion(r, l + 23, top - 2, 12, 8, [2, 1], "#ffb477");
	for (const dx of [26, 30]) r(l + dx, top + 3, 1, 3, "#db7650");
	dream(c, x + (wide ? 100 : 80), y - (wide ? 132 : short ? 102 : 109) - breath, t, wide, asleep);
}

function keys(r: Brush, x: number, y: number) {
	r(x - 18, y - 6, 36, 6, ink);
	r(x - 17, y - 5, 34, 4, "#5e6284");
	for (let i = -15; i < 16; i += 4) r(x + i, y - 5, 3, 2, "#d5cfde");
}

function typist(
	c: CanvasRenderingContext2D,
	sheet: CanvasImageSource,
	x: number,
	y: number,
	t: number,
	biscuit: boolean,
) {
	const r = brush(c);
	const start = biscuit ? 4.88 : 0;
	const end = biscuit ? 7.85 : 4.7;
	const working = ease((t - start) / 0.32) * ease((end - t) / 0.3);
	const test = biscuit ? 0 : ease((t - 10.1) / 0.25) - ease((t - 10.35) / 0.24);
	const tap = working * sin(2 * PI * 3 * t) + test;
	const cheer = (t - 11.24 - (biscuit ? 0.19 : 0)) / 0.55;
	const hop = round(3 * sin(PI * clamp(cheer)));
	const mood = cheer >= 0 ? 1 : biscuit && t >= 4.3 && t < 5.16 ? 2 : 0;
	bot(c, sheet, biscuit ? 8 : 0, mood, x - 24, y - 49 - hop + round(Math.abs(tap)));
	keys(r, x, y);
	for (const side of [-1, 1]) {
		const left = x + 10 * side - 5;
		if (side * tap > 0.5) r(left + 3, y - 2, 4, 1, "#ffde87");
		const top = y - 11 - hop + round(2 * side * tap);
		cushion(r, left, top, 10, 9, [2, 1], ink);
		cushion(r, left + 1, top + 1, 8, 7, [1], biscuit ? "#eb9645" : "#3872d5");
		r(left + 2, top + 1, 6, 2, biscuit ? "#ffdf7e" : "#90caff");
		r(left + 2, top + 6, 6, 2, "#fff0da");
	}
}

function desk(r: Brush, x: number, y: number, w: number, h: number) {
	r(x + 3, y, w - 6, h - y, ink);
	r(x + 4, y + 6, w - 8, h - y - 6, "#303145");
	for (let i = x + 9; i < x + w - 31; i += 36) {
		r(i - 2, y + 7, 1, h - y - 7, ink);
		for (let j = 0; j < 4; j++) r(i + 5, y + 14 + 3 * j, 22, 1, ink);
	}
	girder(r, x, y, w);
	r(x, y, 1, 7, ink);
	r(x + w - 1, y, 1, 7, ink);
	r(x + 1, y + 1, w - 2, 1, "#bd8366");
	if (h - y > 37) girder(r, x + 4, y + 32, w - 8);
}

export type Box = { x: number; y: number; w: number; h: number };
export type Journey = {
	enter: number;
	leave: number;
	lead: { x: number; y: number };
	seat: { x: number; y: number };
	screen: Box;
	bar: number;
};
const LAND = 0.74;

function plan(W: number, H: number, compact: boolean, words: Words) {
	const top = Math.ceil(words[3]) + 6;
	const wide = !compact && W >= 584 && H - top >= 258;
	const base = H - round(H * (compact ? 0.082 : wide ? 0.22 : 0.16));
	const ground = compact ? max(top + 127, base - round(H * 0.28)) : base;
	const bedWidth = compact ? 126 : min(194, max(126, round(W * 0.33)));
	const deskWidth = compact ? W : wide ? 328 : min(284, round(W * 0.54) + 23);
	const gap = compact ? 0 : round((W - bedWidth - deskWidth) / 3);
	const left = compact ? 0 : W - gap - deskWidth;
	const center = left + floor(deskWidth / 2);
	const offset = wide ? 132 : min(104, floor(deskWidth / 2) - (compact ? 25 : 30));
	const width = compact ? 84 : wide ? 184 : min(136, 2 * (offset - 32));
	const height = compact ? 78 : wide ? 144 : min(100, base - top - 44, round(width * 0.32) + 56);
	return { top, wide, base, ground, bedWidth, deskWidth, gap, left, center, offset, width, height };
}

function walkingDitto(
	c: CanvasRenderingContext2D,
	sheet: CanvasImageSource,
	x: number,
	y: number,
	size: number,
	mood: number,
	squash: number,
) {
	const w = round(size + 6 * squash);
	const h = round(size - 6 * squash);
	for (const row of [1, mood * 50 + 51])
		c.drawImage(sheet, 1, row, 48, 48, round(x - w / 2), round(y + size / 2 - h), w, h);
}

const shot = typeof document === "undefined" ? undefined : document.createElement("canvas");

export function drawNight(
	c: CanvasRenderingContext2D,
	W: number,
	H: number,
	time: number,
	sheet: CanvasImageSource,
	narrow: boolean,
	words: Words,
	{ enter, leave, lead, seat, screen, bar }: Journey,
) {
	const compact = narrow || W < 340;
	const { top, wide, base, ground, bedWidth, deskWidth, gap, left, center, offset, width, height } =
		plan(W, H, compact, words);
	const t = mix(min(LENGTH, max(0, time)), LENGTH, ramp(leave, 0, 0.28));
	const layer = (dx: number, dy: number, paint: () => void) => {
		c.save();
		c.translate(round(dx), round(dy));
		paint();
		c.restore();
	};
	const camera = 1 - ramp(enter, 0.06, LAND) + ramp(leave, 0.1, 0.55);
	const thud = 2 * jolt(enter, LAND);

	c.clearRect(0, 0, W, H);
	c.save();
	c.imageSmoothingEnabled = false;
	loft(c, W, ground, t, top, compact, {
		sky: ramp(enter, 0.03, 0.5) * (1 - ramp(leave, 0.25, 0.6)),
		town: camera * H * 0.6,
		floor: camera * H * 0.7,
		beams: camera * H,
	});
	const aside = compact ? 1 - ramp(enter, 0.42, LAND) + ramp(leave, 0.05, 0.4) : camera * 0.12;
	layer(-aside * W * 1.05, compact ? 0 : camera * H * 0.95, () =>
		bed(
			c,
			compact ? 5 : gap,
			ground,
			bedWidth,
			t,
			ground - top < 139,
			wide,
			clamp((enter - 0.8) / 0.18),
		),
	);

	const home = { x: center - offset, y: base - 25 };
	const go = ramp(enter, 0.04, LAND);
	const out = ramp(leave, 0.14, DOCK + 0.06);
	const seated = go === 1 && out === 0;
	const lid = settle(enter, LAND, LAND + 0.13);
	const picture = shot!;
	picture.width = width + 6;
	picture.height = height;
	laptop(picture.getContext("2d")!, width / 2 + 3, height, width, height, t);
	const corner = center - width / 2 - 3;

	layer(0, camera * H * 0.9 + thud, () => {
		layer(0, (1 - settle(enter, LAND + 0.07, LAND + 0.2)) * 60, () =>
			typist(c, sheet, center + offset, base, t, true),
		);
		if (seated) typist(c, sheet, home.x, base, t, false);
		else keys(brush(c), home.x, base);
		const tall = round((height - 6) * lid);
		if (tall > 0)
			c.drawImage(picture, 0, 0, width + 6, height - 6, corner, base - 6 - tall, width + 6, tall);
		c.drawImage(picture, 0, height - 6, width + 6, 6, corner, base - 6, width + 6, 6);
		if (leave > 0.12)
			brush(c)(center - width / 2 + 4, base - height + 4, width - 8, height - 13, "#15172e");
		desk(brush(c), left, base, deskWidth, H * 2);
	});

	const walk = () => {
		if (seated) return;
		walkingDitto(
			c,
			sheet,
			mix(mix(lead.x, home.x, go), seat.x, out),
			mix(mix(lead.y, home.y, go), seat.y, out) - 30 * sin(PI * out) - 18 * sin(PI * go),
			mix(96, 48, go),
			leave > 0 ? 1 : 0,
			jolt(leave, DOCK + 0.06),
		);
	};
	if (compact) walk();
	if (leave > 0.12 && leave < 0.9) {
		const from = { x: center - width / 2 + 4, y: base - height + 4, w: width - 8, h: height - 13 };
		const fly = ramp(leave, 0.12, DOCK);
		const x = round(mix(from.x, screen.x, fly));
		const y = round(mix(from.y, screen.y, fly) - 16 * sin(PI * fly) + 2 * jolt(leave, DOCK));
		const w = round(mix(from.w, screen.w, fly));
		const h = round(mix(from.h, screen.h, fly));
		const zoom = min(w / from.w, h / from.h);
		const header = mix((9 * (width >= 128 ? 2 : 1) + 3) * zoom, bar, ramp(leave, 0.45, DOCK));
		const r = brush(c);
		if (fly < 1) r(x - 2, y - 2, w + 4, h + 4, ink);
		r(x, y, w, h, "#fff0d6");
		r(x, y, w, round(header), "#ffd59d");
		c.globalAlpha = 1 - ramp(leave, 0.8, 0.88);
		c.drawImage(
			picture,
			7,
			4,
			from.w,
			from.h,
			round(x + (w - from.w * zoom) / 2),
			y,
			round(from.w * zoom),
			round(from.h * zoom),
		);
		c.globalAlpha = 1;
	}
	if (!compact) walk();
	c.restore();
}
