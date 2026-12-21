type Color = readonly [number, number, number];
/** A bot's window, in art pixels. It is lit while the bot has work. */
export type Room = { x: number; y: number; size: number; lit: boolean };

const hex = (value: string): Color => {
	const n = Number.parseInt(value, 16);
	return [n >> 16, (n >> 8) & 255, n & 255];
};
const mix = (a: Color, b: Color, share: number): Color => [
	a[0] + (b[0] - a[0]) * share,
	a[1] + (b[1] - a[1]) * share,
	a[2] + (b[2] - a[2]) * share,
];
const css = ([r, g, b]: Color) => `rgb(${r | 0} ${g | 0} ${b | 0})`;
const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** The top and the horizon of the sky through one day. The evening is the one in the hero. */
const SKIES = [
	[0, hex("0a0d26"), hex("1f2350")],
	[5, hex("141638"), hex("3a3468")],
	[6.5, hex("4a4a8c"), hex("f0957c")],
	[8.5, hex("4f94d8"), hex("ffd9ae")],
	[12, hex("3b8bd6"), hex("a9dcf2")],
	[16.5, hex("4a83cc"), hex("f7d49a")],
	[18.5, hex("56409a"), hex("f27f78")],
	[20, hex("292560"), hex("9a4c8c")],
	[22, hex("0a0d26"), hex("1f2350")],
	[24, hex("0a0d26"), hex("1f2350")],
] as const;
const [NIGHT_WALL, DAY_WALL] = [hex("23264a"), hex("66709c")];
const [NIGHT_ROOF, DAY_ROOF] = [hex("3a3f70"), hex("98a3cc")];
const [LIT, DARK] = [hex("8d6f6a"), hex("15172e")];
const WHITE: Color = [255, 255, 255];
const INK = hex("12122a");

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const BANDS = 9;

/** The same number for the same input, so buildings and stars stay where they are. */
const dice = (seed: number) => {
	const value = Math.sin(seed * 127.1) * 43758.5453;
	return value - Math.floor(value);
};

function skyAt(hour: number) {
	const next = SKIES.findIndex(([at]) => at > hour);
	const [from, to] = [SKIES[next - 1] ?? SKIES[0], SKIES[next] ?? SKIES[0]];
	const share = clamp((hour - from[0]) / (to[0] - from[0] || 1));
	return [mix(from[1], to[1], share), mix(from[2], to[2], share)] as const;
}

/** Paints one moment of the day. `hour` may run past 24 into the next morning. */
export function paintSky(
	context: CanvasRenderingContext2D,
	hour: number,
	seconds: number,
	blocks: readonly (readonly Room[])[],
) {
	const { width, height } = context.canvas;
	const time = hour % 24;
	const [top, low] = skyAt(time);
	const light = clamp((time - 5.5) / 2.5) * clamp((20 - time) / 2.5);
	const horizon = Math.round(height * 0.86);

	const image = context.createImageData(width, height);
	const pixels = new Uint32Array(image.data.buffer);
	const bands = Array.from({ length: BANDS + 1 }, (_, i) => {
		const [r, g, b] = mix(top, low, i / BANDS);
		return ((255 << 24) | (b << 16) | ((g & 255) << 8) | (r & 255)) >>> 0;
	});
	for (let y = 0; y < height; y++) {
		const depth = Math.min(1, y / horizon) * (BANDS - 1);
		for (let x = 0; x < width; x++) {
			const band = Math.floor(depth + (BAYER[(y % 4) * 4 + (x % 4)] ?? 0) / 16);
			pixels[y * width + x] = bands[band] ?? 0;
		}
	}
	context.putImageData(image, 0, 0);

	const box = (color: string, x: number, y: number, w: number, h: number) => {
		context.fillStyle = color;
		context.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
	};
	const disc = (color: string, x: number, y: number, radius: number) => {
		for (let row = -radius; row < radius; row++) {
			const half = Math.round(Math.sqrt(radius ** 2 - (row + 0.5) ** 2));
			box(color, Math.round(x) - half, Math.round(y) + row, half * 2, 1);
		}
	};

	const stars = Math.round((1 - light) * clamp(1.6 - Math.abs(((time + 12) % 24) - 12) / 5) * 90);
	for (let i = 0; i < stars; i++) {
		const bright = dice(i + Math.floor(seconds * 1.5 + dice(i) * 9) * 0.13) > 0.25;
		const size = i % 9 ? 1 : 2;
		box(
			css(mix(top, WHITE, bright ? 0.9 : 0.4)),
			dice(i + 300) * width,
			dice(i + 600) * horizon * 0.8,
			size,
			size,
		);
	}

	/** Rises on the left, sets on the right. */
	const across = (from: number, to: number, now: number) => {
		const share = (now - from) / (to - from);
		return [
			width * (0.04 + 0.92 * share),
			horizon + 16 - Math.sin(Math.PI * share) * (horizon - 24),
			share > 0 && share < 1,
		] as const;
	};
	const [sunX, sunY, sunUp] = across(5.8, 19.6, time);
	if (sunUp) {
		const glow = clamp(1.4 - Math.abs(time - 12.7) / 6);
		disc(css(mix(low, hex("ffe28a"), 0.45)), sunX, sunY, 20);
		disc(css(mix(hex("ff8f5a"), hex("fff0a8"), glow)), sunX, sunY, 14);
	}
	const [moonX, moonY, moonUp] = across(19, 30.2, time < 12 ? time + 24 : time);
	if (moonUp) {
		disc(css(mix(top, WHITE, 0.16)), moonX, moonY, 17);
		disc("#e9e6d2", moonX, moonY, 11);
		for (const [x, y, size] of [
			[-5, -4, 4],
			[3, 1, 5],
			[-4, 5, 3],
			[4, -6, 2],
		] as const) {
			box("#c6c3b4", moonX + x, moonY + y, size, size);
		}
	}

	const cloud = css(mix(low, light > 0.5 ? WHITE : top, light > 0.5 ? 0.6 : 0.35));
	for (let i = 0; i < 7; i++) {
		const size = 0.7 + dice(i + 40) * 0.8;
		const drift = dice(i + 50) * width + hour * (22 + i * 4) + seconds * 2;
		const x = (drift % (width + 100)) - 60;
		const y = 14 + dice(i + 60) * horizon * 0.55;
		box(cloud, x, y, 46 * size, 5);
		box(cloud, x + 7 * size, y - 4, 28 * size, 4);
		box(cloud, x + 13 * size, y - 8, 13 * size, 4);
		box(cloud, x - 6 * size, y + 5, 40 * size, 3);
	}

	for (const [layer, depth, tall] of [
		[0, 0.38, 64],
		[1, 0.68, 40],
	] as const) {
		const wall = css(mix(low, INK, depth));
		for (let x = -4, i = layer * 500; x < width; i++) {
			const wide = 14 + Math.round(dice(i + 1) * 20);
			const high = Math.round(tall * (0.4 + dice(i + 2) * 0.6));
			const roof = height - 8 - high;
			box(wall, x, roof, wide, high);
			if (dice(i + 3) > 0.6) box(wall, x + wide / 2, roof - 9, 1, 9);
			for (let row = roof + 5; row < height - 14; row += 7) {
				for (let column = x + 3; column < x + wide - 4; column += 6) {
					const wakes = dice(column * 3.7 + row * 1.3 + layer);
					// People switch their lights on at dusk and off again one by one.
					const awake = light < 0.55 && wakes > (time > 1 && time < 6 ? 0.88 : 0.5);
					if (awake) box("#ffcf7a", column, row, 2, 3);
				}
			}
			x += wide + (dice(i + 4) > 0.7 ? 3 : 0);
		}
	}
	box(css(mix(low, INK, 0.86)), 0, height - 8, width, 8);

	const wall = css(mix(NIGHT_WALL, DAY_WALL, light));
	const roof = css(mix(NIGHT_ROOF, DAY_ROOF, light));
	for (const rooms of blocks) {
		const left = Math.min(...rooms.map(({ x }) => x)) - 7;
		const right = Math.max(...rooms.map(({ x, size }) => x + size)) + 7;
		const ceiling = Math.min(...rooms.map(({ y }) => y)) - 8;
		box(wall, left, ceiling, right - left, height - ceiling);
		box(roof, left - 3, ceiling - 4, right - left + 6, 4);
		for (const { x, y, size, lit } of rooms) {
			box(roof, x - 2, y - 2, size + 4, size + 5);
			box(css(lit ? LIT : DARK), x, y, size, size);
		}
	}
}
