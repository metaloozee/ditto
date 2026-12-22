import { type Brush, brush, ease, ink } from "../pixels.ts";

const { round } = Math;

const letters: Record<string, number[]> = {
	F: [31, 16, 16, 30, 16, 16, 16],
	l: [6, 2, 2, 2, 2, 2, 7],
	o: [0, 0, 14, 17, 17, 17, 14],
	u: [0, 0, 17, 17, 17, 17, 15],
	r: [0, 0, 22, 25, 16, 16, 16],
	"&": [12, 18, 20, 8, 21, 18, 13],
	i: [2, 0, 6, 2, 2, 2, 7],
	g: [0, 0, 15, 17, 17, 15, 1, 14],
	B: [30, 17, 17, 30, 17, 17, 30],
	O: [14, 17, 17, 17, 17, 17, 14],
	U: [17, 17, 17, 17, 17, 17, 14],
	Y: [17, 17, 17, 10, 4, 4, 4],
	S: [15, 16, 16, 14, 1, 1, 30],
	L: [16, 16, 16, 16, 16, 16, 31],
	D: [30, 17, 17, 17, 17, 17, 30],
	$: [4, 15, 20, 14, 5, 30, 4],
	"2": [6, 9, 1, 2, 4, 8, 15],
	"4": [2, 6, 10, 10, 15, 2, 2],
};

function label(r: Brush, text: string, x: number, y: number, color: string, size = 1) {
	const advance = (ch: string) => ("il ".includes(ch) ? 4 : "24".includes(ch) ? 5 : 6);
	let left =
		x - Math.ceil((size * (text.split("").reduce((width, ch) => width + advance(ch), 0) - 1)) / 2);
	for (const ch of text) {
		letters[ch]?.forEach((row, j) => {
			for (let i = 0; i < 5; i++) {
				if (row & (16 >> i))
					r(left + (i + advance(ch) - 6) * size, y + j * size, size, size, color);
			}
		});
		left += advance(ch) * size;
	}
}

const flavors = {
	cherry: {
		edge: "#53263a",
		crust: "#da7040",
		sponge: "#ffbe5c",
		crumb: "#ffe492",
		icing: "#ff7894",
		glaze: "#ffb0ac",
		filling: "#ff6672",
	},
	lemon: {
		edge: "#764024",
		crust: "#e7a238",
		sponge: "#ffe582",
		crumb: "#fff8bd",
		icing: "#ffca26",
		glaze: "#fff384",
		filling: "#ffac15",
	},
	chocolate: {
		edge: "#311c2c",
		crust: "#6e3434",
		sponge: "#a55439",
		crumb: "#dc8760",
		icing: "#562638",
		glaze: "#92452f",
		filling: "#e8a568",
	},
};

export type Flavor = keyof typeof flavors;

export function cake(r: Brush, x: number, y: number, rows = 34, flavor: Flavor = "cherry") {
	const line = (left: number, top: number, w: number, h: number, color: string) => {
		const start = Math.max(top, 34 - Math.round(rows));
		if (start < top + h) r(x + left, y + start, w, top + h - start, color);
	};
	const { edge, crust, sponge, crumb, icing, glaze, filling } = flavors[flavor];
	const cream = "#fff6d6";
	line(-17, 30, 34, 2, edge);
	line(-14, 32, 28, 2, edge);
	line(-16, 30, 32, 1, "#f7ffff");
	line(-13, 31, 26, 2, "#93afcd");
	line(-14, 12, 28, 18, edge);
	for (const base of [13, 23]) {
		line(-12, base, 24, 6, crust);
		line(-12, base + 1, 20, 4, sponge);
		line(-11, base + 1, 13, 1, crumb);
		for (const i of [-9, -6, 3, 6]) line(i, base + (i % 2 ? 2 : 3), 1, 1, crust);
	}
	line(-12, 19, 24, 4, edge);
	line(-12, 19, 24, 2, cream);
	line(-12, 21, 24, 1, filling);
	line(-15, 11, 30, 4, edge);
	line(-13, 9, 26, 5, edge);
	line(-14, 12, 28, 2, icing);
	line(-12, 10, 24, 3, glaze);
	for (const i of [-12, -5, 4, 10]) {
		const h = i === -5 ? 4 : 2;
		line(i - 1, 14, 5, h, edge);
		line(i, 13, 3, h, icing);
		line(i, 12, 1, 2, cream);
	}
	for (const i of [-10, 6]) {
		line(i, 8, 5, 3, edge);
		line(i + 1, 7, 3, 3, edge);
		line(i + 1, 9, 3, 2, cream);
		line(i + 2, 8, 1, 1, cream);
	}
	if (flavor === "lemon") {
		for (const [i, w] of [3, 5, 6, 7, 7, 8, 8, 8].entries()) {
			line(-w, i + 1, w * 2, 1, edge);
			if (i) line(1 - w, i + 1, w * 2 - 2, 1, "#ffb620");
			if (i > 1) line(2 - w, i + 1, w * 2 - 4, 1, "#fff9b4");
		}
		for (const side of [-1, 1]) {
			line(side * 2 - 1, 4, 2, 2, "#ffb908");
			line(side * 4 - 1, 6, 2, 2, "#ffb908");
		}
		line(-8, 9, 16, 1, edge);
	} else if (flavor === "chocolate") {
		line(-6, 0, 9, 10, edge);
		for (const dx of [-5, -1]) {
			for (const dy of [1, 5]) {
				line(dx, dy, 3, 3, "#884035");
				line(dx, dy, 3, 1, "#d48655");
			}
		}
		for (let i = 0; i < 7; i++) {
			const left = 3 - Math.floor(i / 2);
			line(left, 3 + i, 5, 1, edge);
			if (i) line(left + 1, 3 + i, 3, 1, i % 3 === 1 ? "#f7bd7b" : "#b6693b");
		}
	} else {
		line(0, 2, 2, 3, edge);
		line(1, 1, 2, 2, edge);
		line(3, 0, 3, 2, edge);
		line(-3, 4, 6, 7, edge);
		line(-4, 5, 8, 5, edge);
		line(-3, 5, 6, 4, "#db2646");
		line(-2, 9, 4, 1, "#a91f42");
		line(-2, 6, 2, 2, "#fff0ca");
	}
}

function pointer(r: Brush, x: number, y: number) {
	const arrow = [
		"#",
		"##",
		"#.#",
		"#..#",
		"#...#",
		"#....#",
		"#.....#",
		"#...####",
		"#.##.#",
		"## #.#",
		"    ##",
	];
	arrow.forEach((row, j) => {
		for (let i = 0; i < row.length; i++) {
			if (row[i] !== " ") r(x + i, y + j, 1, 1, row[i] === "#" ? ink : "white");
		}
	});
}

const plum = "#55203a";
const ribbon = "#df3153";
const rose = "#ff7976";
const paper = "#ffc998";

function lid(r: Brush, x: number, y: number) {
	for (const side of [-1, 1]) {
		const loop = (dx: number, dy: number, w: number, h: number, color: string) =>
			r(x + (side === 1 ? dx : -dx - w), y + dy, w, h, color);
		loop(6, 0, 5, 7, plum);
		loop(4, 1, 8, 6, plum);
		loop(2, 2, 10, 5, plum);
		loop(3, 3, 8, 3, ribbon);
		loop(5, 2, 6, 2, ribbon);
		loop(7, 1, 3, 1, rose);
		loop(7, 3, 3, 2, plum);
		loop(5, 4, 3, 1, plum);
	}
	r(x - 3, y + 3, 6, 5, plum);
	r(x - 2, y + 4, 4, 3, ribbon);
	r(x - 1, y + 4, 2, 1, rose);
	r(x - 20, y + 7, 40, 5, plum);
	r(x - 19, y + 8, 38, 3, paper);
	r(x - 19, y + 8, 38, 1, "#fff7d8");
	r(x - 4, y + 8, 8, 3, ribbon);
	r(x - 3, y + 8, 2, 3, rose);
}

export function cakeBox(r: Brush, x: number, y: number) {
	r(x - 18, y + 11, 36, 23, plum);
	r(x - 17, y + 12, 34, 21, "#d58969");
	r(x - 17, y + 14, 31, 18, paper);
	r(x - 16, y + 14, 2, 17, "#fff7d8");
	r(x - 17, y + 20, 34, 5, ribbon);
	r(x - 17, y + 20, 34, 1, rose);
	r(x - 4, y + 12, 8, 21, "#992441");
	r(x - 4, y + 14, 7, 18, ribbon);
	r(x - 3, y + 14, 2, 18, rose);
	lid(r, x, y);
}

function product(c: CanvasRenderingContext2D, r: Brush, t: number) {
	const drop = ease((t - 10.36) / 0.64);
	const tray = ease((t - 10.38) / 0.33);
	const sides = round(35 * ease((t - 10.82) / 0.42));
	const close = ease((t - 11.12) / 0.38);
	const top = 8 + round(5 * drop - 8 * Math.sin(Math.PI * drop));
	if (sides) {
		r(-19, 47 - sides, 38, sides, plum);
		r(-18, 47 - sides, 36, sides, "#ffe1c7");
		r(-17, 47 - sides, 34, sides, "#fff9ea");
	}
	if (tray) {
		c.globalAlpha = tray;
		const y = 47 + round(2 * (1 - tray));
		r(-20, y, 40, 3, plum);
		r(-19, y + 1, 38, 1, paper);
	}
	const rows = round(34 * ease((t + 0.8) / 5.6));
	if (rows < 34) {
		c.globalAlpha = 0.12;
		cake(r, 0, top);
	}
	c.globalAlpha = 1;
	cake(r, 0, top, rows);
	if (close) {
		c.globalAlpha = close;
		lid(r, 0, round(close - 1));
		c.globalAlpha = 1;
	}
}

function purchase(c: CanvasRenderingContext2D, r: Brush, t: number, width: number) {
	const large = width >= 58;
	const unit = large ? 2 : 1;
	const button = large ? 56 : 30;
	const height = large ? 22 : 16;
	const by = 26 + round(ease((t - 10.15) / 0.2) - ease((t - 10.35) / 0.15));
	const sold = ease((t - 11.08) / 0.36);
	const digit = large ? 3 : 2;
	for (const [i, ch] of "$24".split("").entries()) {
		const typed = ease((t - 5.15 - i * 0.51) / 0.28);
		c.globalAlpha = typed;
		const top = (large ? 1 : 6) + round(3 * (1 - typed));
		label(r, ch, i === 0 ? -5 * digit : (i - 1) * 5 * digit + round(digit / 2), top, plum, digit);
	}
	const ready = ease((t - 7.14) / 0.52);
	c.globalAlpha = ready;
	r(-button / 2, by, button, height, ink);
	r(1 - button / 2, by + 1, button - 2, height - 3, "#9f2545");
	c.globalAlpha = ready * (1 - ease(sold * 2));
	label(r, "BUY", 0, by + 4, "white", unit);
	if (sold) {
		c.globalAlpha = sold;
		r(1 - button / 2, by + 1, button - 2, height - 3, "#75d78d");
		c.globalAlpha = ease(sold * 2 - 1);
		label(r, "SOLD", 0, by + 4, ink, unit);
	}
	const move = ease((t - 8) / 2.12);
	const px = large ? -33 + 8 * move ** 3 : -14 + 23 * move;
	const py = large ? 8 + (by - 1) * move : 39 + (by - 32) * move ** 5;
	c.globalAlpha = ease((t - 7.9) / 0.28) * (1 - ease((t - 10.4) / 0.2));
	pointer(r, round(px), round(py));
	c.globalAlpha = 1;
}

export function laptop(
	c: CanvasRenderingContext2D,
	x: number,
	base: number,
	width: number,
	h: number,
	t: number,
) {
	const r = brush(c);
	const left = x - width / 2;
	const y = base - h;
	const scale = width >= 176 ? 2 : 1;
	const title = width >= 128 ? 2 : 1;
	const header = 9 * title + 3;
	const inside = width - 8;
	r(left, y, width, h - 4, ink);
	r(left + 1, y + 1, width - 2, h - 6, "#565974");
	r(left + 2, y + 2, width - 4, h - 8, ink);
	r(left + 4, y + 4, inside, h - 13, "#fff0d6");
	r(left + 4, y + 4, inside, header, "#ffd59d");
	label(r, "Flour & Fig", x, y + 6, plum, title);
	const top = y + 4 + header + Math.floor((h - header - 13 - 50 * scale) / 2);
	const half = Math.max(42 * scale, Math.floor(inside / 2));
	const productX = left + 4 + Math.floor(half / 2);
	const priceX = left + 4 + half + Math.floor((inside - half) / 2);
	const column =
		(center: number): Brush =>
		(dx, dy, w, h, color) =>
			r(center + dx * scale, top + dy * scale, w * scale, h * scale, color);
	product(c, column(productX), t);
	purchase(c, column(priceX), t, (inside - half) / scale);
	r(left - 3, base - 6, width + 6, 6, ink);
	r(left - 2, base - 5, width + 4, 3, "#b8b9cb");
	r(left - 2, base - 3, width + 4, 1, "#71748f");
	r(x - 7, base - 5, 14, 2, "#555979");
}
