export type Box = { left: number; top: number; right: number; bottom: number };
/** All in art pixels, from the top left of the section. */
export type Scene = {
	width: number;
	height: number;
	ground: number;
	words: Box;
	factory: Box;
	hall: Box;
	chimney: Box;
};
export type District = {
	paintStill(context: CanvasRenderingContext2D, scale: number): void;
	paintWork(context: CanvasRenderingContext2D, scale: number, time: number): void;
};

const { round, floor, ceil, min, max } = Math;
const ease = (value: number) => {
	const t = max(0, min(1, value));
	return t * t * (3 - 2 * t);
};

function brush(c: CanvasRenderingContext2D, scale: number) {
	const edge = (n: number) => round(n * scale);
	function rect(color: string, x: number, y: number, w: number, h: number) {
		if (w <= 0 || h <= 0) return;
		c.fillStyle = color;
		c.fillRect(edge(x), edge(y), edge(x + w) - edge(x), edge(y + h) - edge(y));
	}
	function clip(x: number, y: number, w: number, h: number) {
		c.save();
		c.beginPath();
		c.rect(edge(x), edge(y), edge(x + w) - edge(x), edge(y + h) - edge(y));
		c.clip();
	}
	return { rect, clip, c };
}
type Brush = ReturnType<typeof brush>;
type Rect = Brush["rect"];
type Work = (brush: Brush, time: number) => void;

const far = {
	wall: "#1d1e28",
	brick: "#22222f",
	roof: "#222435",
	trim: "#2b2d41",
	dark: "#181922",
	lamp: "#362c2a",
	smoke: "#2f2f34",
};
const middle = {
	wall: "#1e1f2d",
	brick: "#232434",
	roof: "#242636",
	trim: "#2c2f44",
	dark: "#181824",
	lamp: "#47372c",
	smoke: "#2d2d33",
};
const near = {
	wall: "#1e202d",
	brick: "#222333",
	roof: "#252638",
	trim: "#2b2d45",
	dark: "#161722",
	lamp: "#403027",
	smoke: "#2c2c31",
};
type Paint = typeof near;

const steel = "#353850";
const ink = "#161620";
const shade = "#1d1e2c";
const brass = "#523d2a";
const bronze = "#2f2524";

function masonry(r: Rect, p: Paint, x: number, y: number, w: number, bottom: number) {
	r(p.wall, x, y, w, bottom - y);
	for (let row = y + 2; row < bottom - 1; row += 21) {
		for (let col = x; col < x + w; col += 30) {
			for (const [dx, dy] of [
				[2, 0],
				[7, 0],
				[21, 6],
				[5, 12],
				[16, 16],
				[21, 16],
			] as const) {
				if (col + dx + 4 <= x + w && row + dy + 2 <= bottom) r(p.brick, col + dx, row + dy, 4, 2);
			}
		}
	}
}

function teeth(r: Rect, p: Paint, x: number, y: number, w: number, count: number) {
	for (let i = 0; i < count * 8; i++) {
		const a = round((i * w) / (count * 8));
		const b = round(((i + 1) * w) / (count * 8));
		const h = 2 + (i % 8) * 2;
		r(p.roof, x + a, y - h, b - a, h);
		r(p.trim, x + a, y - h, b - a, 2);
	}
}

function cap(r: Rect, p: Paint, x: number, y: number, w: number) {
	r(p.roof, x + 6, y - 9, w - 12, 6);
	r(p.trim, x + 6, y - 9, w - 12, 2);
	r(p.trim, x - 2, y - 3, w + 4, 3);
}

function stack(r: Rect, p: Paint, x: number, y: number, base: number, w: number) {
	r(p.roof, x, y, w, base - y);
	r(p.trim, x, y, w, 3);
	r(p.dark, x, y + 3, w, 1);
	r(p.wall, x, y + 8, w, 3);
}

function steam(p: Paint, x: number, y: number, rise: number, period: number, offset: number): Work {
	return ({ rect, c }, time) => {
		c.save();
		for (let i = 0; i < 4; i++) {
			const age = ((time + offset) / period + i / 4) % 1;
			const size = 3 + round(age * 4);
			const cx = x - age * age * rise * 0.62;
			const top = y - 1 - age * rise - size;
			c.globalAlpha = ease(age * 6) * (1 - ease(age)) * 0.82;
			rect(p.smoke, cx - size, top + 1, size * 2, size);
			rect(p.smoke, cx - size + 1, top, size * 2 - 2, 1);
			rect(p.smoke, cx - size + 1, top + size + 1, size * 2 - 2, 1);
		}
		c.restore();
	};
}

function panes(r: Rect, x: number, y: number, size: number, fill: string) {
	const bar = size > 28 ? 2 : 1;
	const side = floor((size - bar) / 2);
	for (const dx of [0, size - side]) {
		for (const dy of [0, size - side]) r(fill, x + dx, y + dy, side, side);
	}
}

function windowBay(r: Rect, p: Paint, x: number, y: number, size: number, lit: boolean) {
	r(p.trim, x - 2, y - 2, size + 4, size + 5);
	panes(r, x, y, size, lit ? p.lamp : p.dark);
}

function wing(
	r: Rect,
	p: Paint,
	x: number,
	y: number,
	w: number,
	bottom: number,
	bays: number,
	lit: number,
) {
	masonry(r, p, x, y, w, bottom);
	teeth(r, p, x, y, w, bays);
	const bay = w / bays;
	const size = min(36, floor(bay) - 10);
	for (let i = 0; i < bays; i++) {
		const left = x + round(bay * (i + 0.5) - size / 2);
		windowBay(r, p, left, y + 7, size, i === lit);
	}
}

function tank(r: Rect, x: number, base: number) {
	const y = base - 42;
	for (const dx of [-12, 9]) r(near.trim, x + dx, y + 25, 3, 17);
	for (let i = 0; i < 7; i++) {
		r(near.roof, x - 10 + 3 * i, base - 2 * i - 2, 4, 2);
		r(near.roof, x + 6 - 3 * i, base - 2 * i - 2, 4, 2);
	}
	r(near.wall, x - 15, y + 4, 30, 23);
	r(near.roof, x - 12, y + 4, 15, 23);
	for (const dy of [7, 20, 26]) r(near.trim, x - 16, y + dy, 32, 2);
	for (let i = 0; i < 6; i++) r(near.trim, x - 3 - i * 3, y - 2 + i, i * 6 + 6, 1);
	r(near.roof, x - 18, y + 4, 36, 2);
	r(near.trim, x - 13, base - 2, 5, 2);
	r(near.trim, x + 8, base - 2, 5, 2);
}

function shutter(r: Rect, x: number, ground: number) {
	r(near.trim, x, ground - 39, 40, 39);
	r(near.dark, x + 2, ground - 37, 36, 37);
	for (let i = 0; i < 8; i++) r(steel, x + 2, ground - 37 + i * 4, 36, 3);
	r(near.lamp, x + 2, ground - 4, 36, 4);
}

function workshop(r: Rect, x: number, top: number, w: number, bottom: number) {
	const h = bottom - top;
	r(near.trim, x - 2, top - 2, w + 4, h + 5);
	r(ink, x, top, w, h);
	r("#272128", x + 4, top + 3, w - 8, h - 4);
	for (let i = 0; i < 8; i++) {
		const left = x + 6 + round((i * (w - 10)) / 8);
		const right = x + 4 + round(((i + 1) * (w - 10)) / 8);
		r("#2f2525", left, top + 6, right - left, 9);
		r("#3d2e27", left, top + 17, right - left, h - 19);
	}
	for (const post of [x, x + w - 5]) {
		r(shade, post, top + 2, 5, h - 2);
		r(near.roof, post, top + 2, 2, h - 2);
	}
}

function stripes(r: Rect, x: number, y: number, count: number) {
	r(bronze, x, y, count * 6 + 2, 4);
	for (let i = 0; i < count; i++) {
		r(brass, x + i * 6 + 3, y, 3, 1);
		r(brass, x + i * 6 + 2, y + 1, 3, 2);
		r(brass, x + i * 6 + 1, y + 3, 3, 1);
	}
}

function conveyor(r: Rect, x: number, y: number, w: number) {
	r(ink, x, y, w, 7);
	r(steel, x, y, w, 1);
	r(near.roof, x + 1, y + 2, w - 2, 4);
	for (let i = 2; i < w - 2; i += 6) r(near.trim, x + i, y + 3, 2, 2);
}

function tread(b: Brush, x: number, y: number, w: number, moved: number) {
	b.clip(x, y, w, 1);
	for (let i = (moved % 6) - 6; i < w; i += 6) b.rect(shade, x + i, y, 1, 1);
	b.c.restore();
}

function tunnel(r: Rect, x: number, y: number) {
	r(near.trim, x - 1, y - 22, 10, 22);
	r(near.roof, x - 1, y - 20, 10, 20);
	r(ink, x, y - 19, 8, 19);
	r(steel, x - 1, y - 22, 10, 1);
}

function shadow(b: Brush, x: number, y: number) {
	b.c.save();
	b.c.globalAlpha = 0.48;
	b.rect(ink, x, y - 19, 6, 19);
	b.c.restore();
}

function crate(r: Rect, cx: number, bottom: number, done: boolean) {
	const x = cx - 8;
	const y = bottom - 16;
	const edge = done ? "#325741" : "#44444e";
	const light = done ? "#447652" : "#56565f";
	r(ink, x + 1, y, 14, 16);
	r(ink, x, y + 1, 16, 14);
	r(edge, x + 1, y + 1, 14, 14);
	r(light, x + 1, y + 1, 14, 1);
	r(done ? "#1e342a" : "#282831", x + 2, y + 2, 12, 12);
	if (done) {
		for (let i = 0; i < 6; i++) r(light, x + 6 + i, y + 9 - i, 2, 2);
		r(light, x + 4, y + 7, 2, 2);
		r(light, x + 5, y + 8, 2, 2);
	} else {
		r(edge, x + 6, y + 2, 4, 3);
		r(light, x + 5, y + 8, 6, 2);
	}
}

function pressBay(r: Rect, center: number, y: number) {
	const x = center - 52;
	workshop(r, x, y - 38, 104, y + 7);
	for (const post of [center - 16, center + 12]) {
		r(ink, post, y - 38, 4, 38);
		r(near.roof, post + 1, y - 38, 2, 38);
	}
	r(ink, center - 18, y - 38, 36, 6);
	r(near.trim, center - 17, y - 38, 34, 4);
	r(near.roof, center - 9, y - 37, 18, 5);
	for (const pin of [center - 15, center + 13]) r(steel, pin, y - 37, 2, 2);
	r(ink, center - 6, y - 36, 12, 3);
	for (let i = -4; i <= 4; i += 4) r(shade, center + i - 1, y - 35, 2, 1);
	tunnel(r, x, y);
	tunnel(r, x + 96, y);
	conveyor(r, x, y, 104);
}

function stamping(center: number, y: number): Work {
	return (b, time) => {
		const r = b.rect;
		const t = ((time + 1320) % 2600) / 2600;
		const move = ease(t / 0.48);
		const fall = ease((t - 0.52) / 0.11) - ease((t - 0.71) / 0.19);
		const bottom = y - 25 + fall * 9;
		tread(b, center - 52, y, 104, move * 30);
		b.clip(center - 52, y - 19, 104, 19);
		// The belt advances one pitch. Slot -1 is the next crate under the die.
		for (let i = -2; i <= 1; i++) {
			crate(r, center + (i + move) * 30, y, i >= 0 || (i === -1 && t >= 0.63));
		}
		b.c.restore();
		shadow(b, center - 52, y);
		shadow(b, center + 46, y);
		r(ink, center - 6, y - 32, 12, bottom - y + 27);
		r(near.trim, center - 5, y - 32, 10, bottom - y + 27);
		r(steel, center - 4, y - 32, 3, bottom - y + 27);
		r(ink, center - 12, bottom - 7, 24, 7);
		stripes(r, center - 10, bottom - 6, 3);
		r(steel, center - 10, bottom - 2, 20, 1);
		b.c.save();
		for (let i = 0; i < 3; i++) {
			b.c.globalAlpha = ease((t - 0.23 - i * 0.1) / 0.06) - ease((t - 0.8) / 0.12);
			r(t >= 0.63 ? "#447652" : brass, center - 5 + i * 4, y - 35, 2, 1);
		}
		b.c.restore();
		if (t >= 0.63 && t < 0.82) {
			const spread = ease((t - 0.63) / 0.19);
			b.c.save();
			b.c.globalAlpha = 1 - spread;
			for (const side of [-1, 1]) {
				r("#487954", center + side * (10 + 5 * spread) - 1, y - 14 - 4 * spread, 2, 2);
				r("#487954", center + side * (10 + 6 * spread) - 1, y - 13 + spread * 5, 2, 1);
			}
			b.c.restore();
		}
	};
}

function craneBay(r: Rect, x: number, y: number) {
	workshop(r, x, y - 46, 104, y + 14);
	r(near.roof, x + 3, y - 45, 98, 4);
	r(steel, x + 3, y - 42, 98, 1);
	r(ink, x + 3, y - 41, 98, 1);
	tunnel(r, x, y);
	conveyor(r, x, y, 55);
	for (const post of [x + 6, x + 47]) r(shade, post, y + 7, 5, 7);
	r(ink, x + 64, y + 1, 32, 13);
	r(near.roof, x + 66, y + 5, 28, 9);
	r(ink, x + 73, y + 8, 14, 4);
	r(near.trim, x + 74, y + 9, 12, 2);
	stripes(r, x + 67, y + 2, 4);
}

function loading(x: number, y: number): Work {
	return (b, time) => {
		const r = b.rect;
		const t = ((time + 1530) % 3500) / 3500;
		const slide = ease((t - 0.28) / 0.24) - ease((t - 0.69) / 0.29);
		const lift = ease((t - 0.13) / 0.17) - ease((t - 0.51) / 0.1);
		const grip = ease((t - 0.07) / 0.06) - ease((t - 0.59) / 0.06);
		const cx = x + 43 + slide * 37;
		const returning = ease((t - 0.64) / 0.1) + 1 - ease(t / 0.08);
		const bottom = y - 16 - lift * 12 - 10 * returning;
		const move = ease((t - 0.33) / 0.48);
		tread(b, x, y, 55, 30 * move);
		b.clip(x, y - 32, 104, 33);
		// The leading crate travels with the jaws. Its replacement arrives before the loop wraps.
		crate(r, x + 13 + 30 * move, y, true);
		if (move > 0.3) crate(r, x - 17 + 30 * move, y, true);
		if (t < 0.78) crate(r, cx, y - lift * 12 + 19 * ease((t - 0.62) / 0.15), true);
		b.c.restore();
		shadow(b, x, y);
		if (t > 0.72 && t < 0.94) {
			b.c.save();
			b.c.globalAlpha = ease((t - 0.72) / 0.03) - ease((t - 0.81) / 0.13);
			r("#447652", x + 74, y + 9, 12, 2);
			b.c.restore();
		}
		for (const cable of [cx - 5, cx + 4]) r(ink, cable, y - 40, 1, bottom - y + 36);
		r(ink, cx - 10, y - 45, 20, 7);
		r(near.trim, cx - 9, y - 44, 18, 4);
		r(steel, cx - 6, y - 43, 12, 1);
		r(ink, cx - 10, bottom - 6, 20, 6);
		stripes(r, cx - 7, bottom - 5, 2);
		for (const jaw of [cx - 11 - 3 * (1 - grip), cx + 8 + 3 * (1 - grip)]) {
			r(ink, jaw, bottom - 3, 3, 10);
			r(brass, jaw + 1, bottom - 2, 1, 8);
			r(ink, jaw < cx ? jaw : jaw - 3, bottom - 3, 6, 2);
		}
	};
}

function shifts(p: Paint, x: number, y: number, size: number, delay: number): Work {
	return ({ c, rect }, time) => {
		const t = (time + delay) % 9400;
		const light = ease(t / 420) - ease((t - 4820) / 640);
		if (!light) return;
		c.save();
		c.globalAlpha = light;
		panes(rect, x, y, size, p.lamp);
		c.restore();
	};
}

function pipe(r: Rect, x: number, y: number, bottom: number) {
	r(shade, x + 1, y + 2, 8, bottom - y - 2);
	r(near.roof, x, y, 7, bottom - y);
	r(near.trim, x + 1, y, 2, bottom - y);
	for (let ring = y; ring < bottom - 4; ring += 22) {
		r(shade, x - 1, ring, 9, 4);
		r(near.trim, x - 1, ring, 9, 2);
	}
}

function lowerFloor(r: Rect, x: number, y: number, w: number, ground: number) {
	r(near.roof, x, y, w, 3);
	r(shade, x, y + 3, w, 1);
	for (let top = y + 12; top + 37 < ground; top += 44) {
		for (const dx of [8, 48]) windowBay(r, near, x + dx, top, 30, false);
	}
	pipe(r, x + w - 22, y + 4, ground);
	pipe(r, x + w - 12, y + 4, ground);
}

type Layers = { still: ((r: Rect) => void)[]; work: Work[] };

function foundry({ still, work }: Layers, inset: number, end: number, y: number, ground: number) {
	const width = end - inset >= 153 ? 116 : end - inset;
	const press = inset + floor(width / 2);
	const stackY = max(9, min(y - 80, max(36, y - 94)));
	const stackX = press - 14;
	still.push((r) => {
		if (inset) {
			wing(r, middle, 0, y - 31, inset, ground, round(inset / 45), -1);
			pipe(r, 8, y + 21, ground);
			pipe(r, 19, y + 21, ground);
			r(middle.trim, 0, y + 18, inset, 3);
			if (inset >= 80) shutter(r, inset - 49, ground);
		}
		const extra = end - inset - width;
		if (extra) {
			const x = inset + width;
			const hall = extra > 78 ? 43 : 0;
			const bays = round((extra - hall) / 43);
			wing(r, middle, x + hall, y - 22, extra - hall, ground, bays, -1);
			if (hall) {
				masonry(r, middle, x, y - 41, hall, ground);
				cap(r, middle, x, y - 41, hall);
				windowBay(r, middle, x + 6, y - 34, 31, true);
			}
		}
		if (y >= 84) {
			stack(r, near, stackX, stackY, y - 45, 11);
			stack(r, near, stackX + 19, stackY + 10, y - 45, 10);
		}
		masonry(r, near, inset, y - 45, width, ground);
		teeth(r, near, inset, y - 45, width, 3);
		pressBay(r, press, y);
		lowerFloor(r, inset, y + 14, width, ground);
	});
	if (y >= 84) {
		work.push(steam(near, stackX + 5, stackY, 33, 5200, 550));
		work.push(steam(near, stackX + 24, stackY + 10, 29, 6600, 1400));
	}
	work.push(stamping(press, y));
}

function depot(
	{ still, work }: Layers,
	left: number,
	right: number,
	inset: number,
	y: number,
	ground: number,
) {
	const room = right - left - inset;
	const width = room >= 156 ? 120 : room;
	const span = room - width;
	const wall = left + span;
	const crane = wall + floor(width / 2) - 52;
	const ventY = span ? max(18, y - 73) : max(10, y - 82);
	const ventX = span ? left + round(span * 0.49) : crane + 21;
	const vent = span > 0 || y >= 90;
	still.push((r) => {
		if (inset) {
			const outer = right - inset;
			wing(r, middle, outer, y - 37, inset, ground, round(inset / 45), -1);
			r(middle.trim, outer, y + 12, inset, 3);
			pipe(r, right - 18, y + 15, ground);
			if (inset >= 80) shutter(r, outer + 12, ground);
		}
		if (vent) stack(r, middle, ventX, ventY, y - 21, 10);
		if (span) {
			const bays = round(span / 44);
			wing(r, middle, left, y - 21, span, ground, bays, bays - 1);
		}
		masonry(r, near, wall, y - 52, width, ground);
		cap(r, near, wall, y - 52, width);
		if (y >= 114) tank(r, crane + 72, y - 61);
		craneBay(r, crane, y);
		const floorY = y + 21;
		r(near.roof, wall, floorY, width, 3);
		r(shade, wall, floorY + 3, width, 1);
		pipe(r, crane + 10, floorY + 4, ground);
		for (let top = floorY + 12; top + 38 < ground - 42; top += 44) {
			for (const dx of [28, 69]) windowBay(r, near, crane + dx, top, 30, false);
		}
		shutter(r, crane + 60, ground);
	});
	if (vent) work.push(steam(middle, ventX + 5, ventY, 26, 6100, 200));
	work.push(loading(crane, y));
}

function production(layers: Layers, scene: Scene, left: number, right: number) {
	const ground = floor(scene.ground);
	const roof = floor(scene.factory.top);
	const low = ceil(scene.words.bottom + 10);
	const base = max(68, min(roof - 10, round(roof - 9 - (roof - low) * 0.31)));
	const dispatch = max(66, min(roof - 16, max(96, base - 12)));
	const west = max(116, min(left, floor(scene.chimney.left - 9)));
	const east = max(116, right - 7);
	const width = ceil(scene.width);
	// Move the two workshops in together once a whole bay fits outside each one.
	const extra = min(west, east) - 206;
	const inset = extra >= 48 ? min(96, round(extra * 0.8)) : 0;
	foundry(layers, inset, west, base, ground);
	depot(layers, width - east, width, inset, dispatch, ground);
	return { west, east };
}

function rooftops({ still, work }: Layers, scene: Scene, room: number) {
	const width = ceil(scene.width);
	const ground = floor(scene.ground);
	const roof = floor(scene.factory.top);
	const low = ceil(scene.words.bottom + 10);
	const wide = room >= 48;
	const west = wide ? min(room, 96) : 72;
	const east = wide ? min(room, 87) : 47;
	const y = wide ? max(78, roof - 63) : max(low + 19, roof - 20);
	const ledge = wide ? y + 9 : max(low + 10, roof - 25);
	const stackY = wide ? y - 41 : max(low, y - 31);
	const bays = round(west / 42);
	const size = min(36, floor(west / bays) - 10);
	const windowX = (i: number) => round((west / bays) * (i + 0.5) - size / 2);
	const chimney = wide ? 18 : 39;
	const x = width - east;
	still.push((r) => {
		stack(r, near, chimney, stackY, y, 10);
		if (wide) stack(r, near, chimney + 16, stackY + 9, y, 9);
		masonry(r, near, 0, y, west, ground);
		teeth(r, near, 0, y, west, bays);
		for (let i = 0; i < bays; i++) {
			windowBay(r, near, windowX(i), y + 7, size, false);
		}
		pipe(r, 8, y + size + 17, ground);
		pipe(r, 18, y + size + 17, ground);
		r(near.roof, 0, y + size + 14, west, 3);
		masonry(r, near, x, ledge, east, ground);
		cap(r, near, x, ledge, east);
		if (wide) tank(r, width - 25, ledge - 9);
		windowBay(r, near, width - 39, ledge + 7, 32, false);
		if (wide) {
			r(near.roof, x, ledge + 47, east, 3);
			pipe(r, width - 15, ledge + 50, ground - 39);
		}
		if (east >= 80) windowBay(r, near, width - 77, ledge + 7, 32, false);
		shutter(r, width - 45, ground);
	});
	const rise = wide ? 30 : stackY - low - 8;
	if (rise > 9) work.push(steam(near, chimney + 5, stackY, rise, 5600, 300));
	if (wide) work.push(steam(near, chimney + 20, stackY + 9, 26, 6500, 800));
	for (let i = 0; i < bays; i++) {
		work.push(shifts(near, windowX(i), y + 7, size, 4200 - i * 2300));
	}
	work.push(shifts(near, width - 39, ledge + 7, 32, 7600));
	return { west, east };
}

export function build(scene: Scene): District {
	const layers: Layers = { still: [], work: [] };
	const width = ceil(scene.width);
	const ground = floor(scene.ground);
	const left = floor(scene.words.left - 12);
	const right = floor(width - scene.words.right - 12);
	const room = min(left, right);
	const { west, east } =
		room >= 116 ? production(layers, scene, left, right) : rooftops(layers, scene, room);

	const low = ceil(scene.words.bottom + 10);
	const roof = floor(scene.factory.top);
	const horizon = max(low + 16, round(roof - (roof - low) * 0.36));
	const gap = width - west - east;
	layers.still.unshift((r) => {
		const inset = gap >= 123 ? 40 : 0;
		const span = gap - 2 * inset;
		const bays = max(1, round(span / 36));
		wing(r, far, west + inset, horizon + 3, span, ground, bays, bays - 1);
		if (inset) {
			const top =
				scene.chimney.left < west
					? max(low + 9, horizon - 16)
					: max(low + 9, horizon - 5, ceil(scene.chimney.top + 15));
			masonry(r, middle, west, top, inset, ground);
			cap(r, middle, west, top, inset);
			windowBay(r, middle, west + 6, top + 7, 28, room < 116);
			wing(r, middle, width - east - inset, max(low + 16, horizon - 9), inset, ground, 1, -1);
		}
	});
	return {
		paintStill(context, scale) {
			const { rect } = brush(context, scale);
			for (const draw of layers.still) draw(rect);
		},
		paintWork(context, scale, time) {
			const b = brush(context, scale);
			for (const draw of layers.work) draw(b, time);
		},
	};
}
