import { type Brush, brush, ease, girder, ink, steel } from "../pixels.ts";

const { floor, round, min, max } = Math;
const iron = "#292b42";

function tint(a: number, b: number, amount: number) {
	const channel = (shift: number) =>
		round(((a >> shift) & 255) * (1 - amount) + ((b >> shift) & 255) * amount);
	return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

function color(n: number) {
	return "#" + n.toString(16).padStart(6, "0");
}

function disc(r: Brush, x: number, y: number, radius: number, fill: string, crescent = false) {
	for (let i = -radius; i < radius; i++) {
		const half = round(Math.sqrt(radius ** 2 - (i + 0.5) ** 2));
		const bite = crescent
			? round(Math.sqrt(max(0, radius ** 2 - (i + 0.5 + radius * 0.36) ** 2)))
			: 0;
		const end = bite ? min(half, round(radius * 0.54) - bite) : half;
		if (end > -half) r(x - half, y + i, end + half, 1, fill);
	}
}

function heavens(
	c: CanvasRenderingContext2D,
	w: number,
	horizon: number,
	t: number,
	top: number,
	x: number,
	compact: boolean,
	shown: number,
) {
	const r = brush(c);
	const dawn = ease((t - 5.2) / 5.8);
	const light = ease((t - 8.1) / 3.5);
	const high = tint(0x0a0d26, 0x2b4073, dawn);
	const middle = tint(0x232657, tint(0xaa648d, 0xee947c, light), dawn);
	const low = tint(0x56548b, 0xffdf9e, dawn);
	const sky = c.createImageData(w, horizon);
	const pixels = new Uint32Array(sky.data.buffer);
	const bands = Array.from({ length: 17 }, (_, i) => {
		const n = i < 11 ? tint(high, middle, i / 11) : tint(middle, low, (i - 11) / 5);
		return 0xff000000 | ((n & 255) << 16) | (n & 0xff00) | (n >> 16);
	});
	const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
	for (let y = 0; y < horizon; y++) {
		const depth = 16 * (y / horizon) ** 1.8;
		const cover = (shown * 1.7 - (0.7 * y) / horizon) * 16;
		for (let i = 0; i < w; i++) {
			const grain = bayer[(y % 4) * 4 + (i % 4)];
			if (grain < cover) pixels[y * w + i] = bands[floor(depth + grain / 16)];
		}
	}
	c.putImageData(sky, 0, 0);
	const radius = compact ? 15 : min(24, floor((horizon - top) / 5));
	const rise = top + round((horizon - top) * 0.38);
	const set = ease((t - 1) / 7);
	const moon = x - round((compact ? 5 : 13) * set);
	const moonY = rise + round((horizon - rise + radius) * set);
	const lit = ease((shown - 0.35) / 0.4);
	for (let i = 1; i < (w * horizon) / 920; i++) {
		const sx = floor(((i * 0.618034) % 1) * w);
		const sy = floor(((i * i * 0.13739) % 1) * horizon);
		if (sy < top) continue;
		const distance = Math.hypot(sx - moon, sy - moonY);
		c.globalAlpha =
			lit * ease((distance - radius - 2) / 5) * (1 - dawn) * (0.65 + 0.3 * Math.cos(i + 2 * t));
		r(sx, sy, 1, 1, "#fff6d6");
		if (i % 8 === 0) {
			r(sx - 1, sy, 3, 1, "#fff6d6");
			r(sx, sy - 1, 1, 3, "#fff6d6");
		}
	}
	c.globalAlpha = lit;
	disc(r, moon, moonY, radius, "#fff1bf", true);
	const sunrise = ease((t - 7.3) / 4.1);
	const sunY = horizon + radius - round((horizon + radius - rise) * sunrise);
	disc(r, x + round(16 * (1 - sunrise)), sunY, radius, "#fff4b5");
	c.globalAlpha = 1;
}

function district(r: Brush, w: number, horizon: number, bottom: number, t: number) {
	const light = ease((t - 6) / 5);
	const far = color(tint(0x292a52, 0xb06f76, light));
	const near = color(tint(0x1b1e3b, 0x634965, light));
	const trim = color(tint(0x343761, 0x8b5d71, light));
	const glass = color(tint(0x161931, 0x493d5a, light));
	r(0, horizon, w, bottom - horizon, far);
	for (let x = -4, i = 0; x < w; i++) {
		const y = horizon - 4 - ((i * 11) % 14);
		const width = 17 + ((i * 7) % 23);
		r(x, y, width, horizon - y, far);
		if (i % 3 === 1) r(x + 4, y - 8, 4, 8, far);
		x += width;
	}
	for (let x = -24, i = 0; x < w; x += 64, i++) {
		const y = horizon + 21 - ((i * 9) % 19);
		if (i % 3 === 0) {
			r(x + 40, y - 36, 11, 36, near);
			for (const dy of [36, 31, 18]) r(x + 39, y - dy, 13, 2, trim);
		}
		for (let j = 0; j < 8; j++) {
			r(x + 8 * j, y - 2 * j, 8, 2 * j + 1, near);
			r(x + 8 * j, y - 2 * j - 2, 8, 2, trim);
		}
		r(x, y, 64, bottom - y, near);
		for (let row = y + 5; row < bottom; row += 48) {
			r(x + 5, row, 54, 41, glass);
			for (let j = 0; j < 6; j++) {
				const lit = (i + row + j * 7) % 5 === 0;
				r(
					x + 7 + j * 8 + floor(j / 3) * 3,
					row + 2,
					7,
					37,
					lit ? color(tint(0x996658, 0x775569, light)) : near,
				);
			}
			for (let dy = 10; dy < 40; dy += 10) r(x + 5, row + dy, 54, 1, glass);
		}
	}
}

function pillar(r: Brush, x: number, y: number) {
	r(x, 0, 14, y, ink);
	r(x + 1, 0, 12, y, iron);
	r(x + 2, 0, 1, y, steel);
	r(x + 4, 0, 6, y, ink);
	r(x + 5, 0, 4, y, "#633f47");
	r(x + 6, 0, 2, y, "#a4624b");
	for (let i = 11; i < y - 5; i += 37) {
		r(x + 2, i, 10, 5, ink);
		r(x + 3, i + 1, 8, 2, steel);
		r(x + 4, i + 1, 3, 1, "#8383a0");
	}
}

export type Parting = { sky: number; town: number; floor: number; beams: number };

export function loft(
	c: CanvasRenderingContext2D,
	w: number,
	ground: number,
	t: number,
	top: number,
	compact: boolean,
	{ sky, town, floor: sunk, beams }: Parting,
) {
	const r = brush(c);
	const horizon = ground - (compact ? 32 : 60);
	const sill = ground - 8;
	const bottom = c.canvas.height;
	if (sky > 0) {
		const skyline = min(bottom, horizon + round(town));
		heavens(c, w, skyline, t, top, compact ? w - 40 : round(w * 0.46), compact, sky);
	}
	c.save();
	c.translate(0, round(town));
	district(r, w, horizon, bottom, t);
	c.restore();
	c.save();
	c.translate(0, round(sunk));
	r(0, sill, w, bottom - sill, iron);
	for (let row = sill + 16; row < bottom; row += 14) {
		r(0, row, w, 1, "#1d1f35");
		for (let x = (row * 5) % 83; x < w; x += 83) {
			r(x, row + 1, 1, 13, "#1d1f35");
			r(x + 3, row + 3, 6, 1, "#33344d");
			r(x + 23, row + 9, 16, 1, "#33344d");
		}
	}
	girder(r, 0, sill, w);
	c.restore();
	c.save();
	c.translate(0, -round(beams));
	if (!compact) {
		const side = max(0, floor((w - 360) / 7));
		for (const x of [side, w - side - 14]) {
			pillar(r, x, sill);
			const edge = x === side ? 0 : x + 14;
			for (let y = 8; y < sill; y += 38) {
				r(edge, y, side, 3, ink);
				r(edge, y, side, 1, steel);
			}
			for (let i = 0; i < 9; i++) {
				const len = (9 - i) * 4;
				const start = x === side ? x + 14 : x - len;
				r(start, 7 + i * 4, len, 4, ink);
				r(start + (x === side ? 0 : 3), 7 + i * 4, len - 3, 2, steel);
			}
		}
	}
	girder(r, 0, 0, w);
	c.restore();
}
