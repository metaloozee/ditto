const ink = "#121321";
const steel = "#464760";
const face = "#303145";
const rim = "#77798b";
const gold = "#f3a350";

function brush(ctx: CanvasRenderingContext2D) {
	return (x: number, y: number, w: number, h: number, color: string) => {
		ctx.fillStyle = color;
		ctx.fillRect(Math.round(x), Math.round(y), w, h);
	};
}

type Brush = ReturnType<typeof brush>;

function girder(rect: Brush, x: number, y: number, width: number) {
	rect(x, y, width, 7, ink);
	rect(x, y + 1, width, 4, face);
	rect(x, y + 1, width, 1, steel);
	for (let i = x + 2; i < x + width - 1; i += 10) rect(i, y + 3, 1, 1, rim);
}

function pipe(rect: Brush, x: number, y: number, height: number) {
	rect(x, y, 8, height, ink);
	rect(x + 1, y, 5, height, "#604048");
	rect(x + 2, y, 2, height, "#a0614a");
	rect(x + 4, y, 1, height, "#814a42");
	for (let j = y + 9; j < y + height - 4; j += 25) {
		rect(x - 1, j, 10, 5, ink);
		rect(x, j + 1, 8, 2, steel);
		rect(x + 1, j + 1, 3, 1, rim);
	}
}

function lamp(rect: Brush, x: number, y: number) {
	rect(x - 1, 0, 2, y, ink);
	rect(x - 3, y - 5, 6, 5, ink);
	rect(x - 2, y - 4, 4, 4, steel);
	for (let i = 0; i < 6; i++) {
		rect(x - 5 - i, y + i, 10 + i * 2, 1, ink);
		rect(x - 4 - i, y + i, 8 + i * 2, 1, i === 0 ? gold : "#b65b35");
		rect(x - 3 - i, y + i, 2, 1, gold);
	}
	rect(x - 12, y + 5, 24, 5, ink);
	rect(x - 11, y + 6, 22, 1, gold);
	rect(x - 9, y + 8, 18, 2, "#ffe7a3");
	rect(x - 6, y + 10, 12, 1, "#ffb957");
}

function windowBay(rect: Brush, x: number, y: number) {
	for (let i = 0; i < 48; i++) {
		const rise = Math.round(Math.sqrt(24 ** 2 - (i - 24) ** 2));
		rect(x + i, y - rise, 1, 66 + rise, ink);
		rect(x + i, y - rise + 1, 1, 64 + rise, steel);
		rect(x + i, y - rise + 3, 1, 61 + rise, ink);
	}
	const glass = [
		"#44354b",
		"#63404e",
		"#914f4e",
		"#b8654e",
		"#ce7d52",
		"#df935c",
		"#a26552",
		"#704653",
	];
	for (let i = 0; i < 40; i++) {
		const rise = Math.floor(Math.sqrt(20 ** 2 - (i - 20) ** 2));
		for (let j = -rise; j < 60; j++) {
			if (i % 8 < 1 || j % 13 === 0 || Math.abs(j + 1) < 2) continue;
			const shade = Math.floor((j + 20) / 10);
			rect(x + i + 4, y + j, 1, 1, glass[shade]);
		}
	}
	for (let i = 0; i < 5; i++) {
		const h = [14, 9, 5, 18, 13][i];
		rect(x + 4 + i * 8, y + 60 - h, 8, h, face);
		rect(x + 6 + i * 8, y + 56 - h, 2, 5, face);
	}
	girder(rect, x - 2, y + 61, 52);
}

function arm(rect: Brush, x: number, y: number, reach: number) {
	const orange = "#d57939";
	const dark = "#883f35";
	const joint = (cx: number, cy: number) => {
		for (const [r, c] of [
			[8, ink],
			[6, orange],
			[5, gold],
			[4, ink],
			[3, steel],
			[1, rim],
		] as const) {
			for (let i = -r; i <= r; i++) {
				const h = Math.round(Math.sqrt(r * r - i * i));
				rect(cx + i, cy - h, 1, h * 2 + 1, c);
			}
		}
	};
	// The elbow is the upper intersection of the two links' circles.
	const dx = reach;
	const dy = -20;
	const k = Math.sqrt(27 ** 2 / (dx * dx + dy * dy) - 0.25);
	const elbowX = Math.round(x + dx / 2 + dy * k);
	const elbowY = Math.round(y + dy / 2 - dx * k);
	for (const [ax, ay, bx, by] of [
		[x, y, elbowX, elbowY],
		[elbowX, elbowY, x + dx, y + dy],
	]) {
		for (const [size, shift, color] of [
			[12, 0, ink],
			[9, 0, dark],
			[7, -1, orange],
			[2, -3, gold],
		] as const) {
			for (let t = 0; t <= 32; t++) {
				rect(
					ax + ((bx - ax) * t) / 32 - size / 2,
					ay + ((by - ay) * t) / 32 - size / 2 + shift,
					size,
					size,
					color,
				);
			}
		}
	}
	joint(elbowX, elbowY);
	joint(x, y);
	const tip = x + dx;
	rect(tip - 4, y - 20, 8, 12, ink);
	rect(tip - 2, y - 18, 4, 9, rim);
	rect(tip - 6, y - 10, 12, 5, ink);
	rect(tip - 5, y - 9, 10, 2, gold);
	for (const side of [-6, 3]) {
		rect(tip + side, y - 5, 3, 6, ink);
		rect(tip + side + 1, y - 5, 1, 5, rim);
	}
	joint(tip, y - 20);
	rect(x - 10, y + 5, 20, 5, ink);
	rect(x - 9, y + 6, 18, 3, steel);
	rect(x - 13, y + 10, 26, 6, ink);
	rect(x - 12, y + 11, 24, 4, orange);
	for (let i = -10; i < 11; i += 6)
		for (let j = 0; j < 4; j++) rect(x + i - j, y + 11 + j, 3, 1, ink);
}

function hall(
	ctx: CanvasRenderingContext2D,
	width: number,
	height: number,
	belt: number,
	compact: boolean,
) {
	const rect = brush(ctx);
	const mid = Math.floor(width / 2);
	rect(0, 0, width, height, "#19191a");
	// Two wings leave a clear central wall for the headline.
	for (const flip of [false, true]) {
		ctx.save();
		if (flip) {
			ctx.translate(width, 0);
			ctx.scale(-1, 1);
		}
		const bay = Math.floor(width * (compact ? 0.11 : 0.17));
		const top = Math.max(36, belt - 123);
		const ceiling = compact ? Math.max(12, Math.min(56, Math.floor((belt - 181) / 2))) : 24;
		ctx.globalAlpha = 0.72;
		for (let x = bay - 50; x > -50; x -= 58) windowBay(rect, x, top);
		ctx.globalAlpha = 1;
		for (let i = 0; i < bay; i += 12) {
			const y = top - 32 - (Math.floor(i / 24) % 3) * 5;
			rect(i, y, 11, 4, "#2e252c");
			rect(i + 6, y - 5, 11, 4, "#262229");
		}
		pipe(rect, 2, 0, belt);
		if (!compact) pipe(rect, 12, 0, belt);
		for (let i = 0; i < bay + 12; i++) {
			const drop = Math.round(ceiling * 0.8 * Math.sin((Math.PI * i) / (bay + 12)));
			rect(i, drop + 2, 1, 2, ink);
			rect(i, Math.round(drop * 0.65), 1, 1, steel);
		}
		girder(rect, 0, 0, bay + 14);
		rect(bay + 13, 0, 3, 7, ink);
		if (!compact || belt >= 248) lamp(rect, bay + 5, ceiling);
		ctx.restore();
	}
	const floor = belt - 53;
	ctx.globalAlpha = 0.55;
	for (let x = mid - 24 - Math.ceil(mid / 56) * 56; x < width; x += 56) {
		windowBay(rect, x, floor - 24);
		pipe(rect, x + 48, floor - 48, 48);
	}
	ctx.globalAlpha = 1;
}

function conveyor(rect: Brush, width: number, height: number, belt: number) {
	const mid = Math.floor(width / 2);
	const floor = belt - 53;
	rect(0, floor - 10, width, 2, ink);
	rect(0, floor - 11, width, 1, steel);
	for (let x = 0; x < width; x += 10) rect(x, floor - 9, 2, 10, ink);
	girder(rect, 0, floor, width);
	rect(0, floor + 7, width, 47, face);
	for (let x = mid - Math.ceil(mid / 36) * 36; x < width; x += 36) {
		rect(x, floor + 7, 1, 46, ink);
		for (let i = 0; i < 4; i++) rect(x + 7, floor + 14 + i * 3, 22, 1, ink);
	}
	for (let x = 0; x < width; x += 24) {
		rect(x, belt - 5, 23, 3, steel);
		rect(x + 1, belt - 5, 20, 1, rim);
	}
	rect(0, belt, width, height - belt, ink);
	girder(rect, 0, belt + 10, width);
	for (let x = mid - Math.ceil(mid / 50) * 50; x < width; x += 50) {
		rect(x + 1, belt + 17, 48, 26, face);
		rect(x + 2, belt + 18, 1, 23, steel);
		for (let i = 0; i < 6; i++) rect(x + 9 + i * 3, belt + 20, 2, 7, ink);
		rect(x + 33, belt + 21, 10, 4, ink);
		rect(x + 34, belt + 22, 6, 1, gold);
	}
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const ease = (n: number) => (1 - Math.cos(Math.PI * clamp(n))) / 2;

function vehicle(rect: Brush, x: number, y: number, race: boolean, color: string) {
	if (race) {
		rect(x - 3, y - 2, 7, 2, ink);
		rect(x - 3, y + 1, 7, 2, ink);
		rect(x - 2, y - 3, 5, 7, color);
		rect(x - 1, y - 1, 3, 2, ink);
		rect(x - 1, y + 2, 3, 1, ink);
		rect(x - 2, y - 3, 1, 1, "white");
		rect(x + 2, y - 3, 1, 1, "white");
	} else {
		rect(x - 4, y + 1, 9, 2, color);
		rect(x - 2, y - 1, 5, 3, color);
		rect(x - 1, y - 3, 3, 5, "#fff1d6");
		rect(x, y - 4, 1, 4, color);
		rect(x - 1, y + 3, 3, 1, gold);
		rect(x, y + 4, 1, 1, "#fc633e");
	}
}

function cartridge(rect: Brush, x: number, y: number, race: boolean, ready: number) {
	const color = race ? "#ff8754" : "#62deff";
	rect(x - 14, y - 24, 28, 24, ink);
	rect(x - 13, y - 23, 26, 21, "#9899ac");
	rect(x - 12, y - 22, 24, 19, "#ded9d0");
	rect(x - 10, y - 21, 20, 14, ink);
	rect(x - 9, y - 20, 18, 12, race ? "#713549" : "#30386a");
	rect(x - 8, y - 4, 16, 4, ink);
	for (let i = -7; i <= 7; i += 2) rect(x + i, y - 3, 1, 2, gold);
	for (const dx of [-12, 11]) for (let j = 0; j < 4; j++) rect(x + dx, y - 20 + j * 3, 2, 1, rim);
	if (ready > 0) {
		vehicle(rect, x, y - 14, race, color);
		for (let j = 0; j < Math.round(ready * 8); j++) rect(x - 8 + j * 2, y - 6, 2, 1, color);
	} else {
		rect(x - 9, y - 20, 18, 12, "#234859");
		for (const dx of [-8, 3]) for (let i = 0; i < 3; i++) rect(x + dx, y - 17 + i * 3, 5, 1, gold);
		rect(x - 4, y - 18, 8, 8, ink);
		rect(x - 3, y - 17, 6, 6, steel);
		rect(x - 2, y - 16, 1, 1, rim);
	}
}

const cycle = 6000;
const start = 4500;
const loaded = 1300;

// Return above the belt, then descend only once the next board has stopped.
export function loaderPose(elapsed: number, spacing: number) {
	const t = elapsed % cycle;
	const close = ease(t / 250) - ease((t - loaded) / 180);
	const lift = ease((t - 200) / 250) - ease((t - 2240) / 300);
	const slide = ease((t - 380) / 670) - ease((t - loaded - 180) / 700);
	const push = ease((t - loaded + 250) / 250) - ease((t - loaded) / 180);
	const release = ease((t - 950) / 100) - ease((t - loaded - 180) / 180);
	return {
		offset: Math.round(slide * (spacing - 45)),
		height: Math.round(lift * 11),
		jaw: 16 - Math.round(2 * close),
		opening: Math.round(release * 8),
		extension: Math.round(39 * push),
	};
}

function loader(
	rect: Brush,
	mid: number,
	end: number,
	belt: number,
	elapsed: number,
	race: boolean,
) {
	const { offset, height: rise, jaw, opening, extension } = loaderPose(elapsed, end - mid);
	const x = mid + offset;
	const y = belt - rise;
	const rail = belt - 46;
	const left = mid - 20;
	const right = end - 30;
	girder(rect, left, rail, right - left);
	for (const cap of [left, right - 6]) {
		rect(cap, rail - 1, 6, 9, ink);
		rect(cap + 1, rail, 4, 6, steel);
		rect(cap + 1, rail, 4, 1, rim);
		rect(cap + 2, rail + 2, 2, 2, ink);
		rect(cap + 2, rail + 2, 1, 1, rim);
	}

	rect(x - 8, rail, 16, 7, ink);
	rect(x - 7, rail + 1, 14, 4, "#be6039");
	rect(x - 7, rail + 1, 14, 2, gold);
	for (const dx of [-6, 4]) rect(x + dx, rail + 2, 2, 2, ink);
	const piston = y - 28 - (rail + 7);
	rect(x - 3, rail + 7, 6, piston, ink);
	rect(x - 2, rail + 7, 4, piston, rim);
	rect(x - 2, rail + 7, 1, piston, "#c4c4cd");
	rect(x - 18, y - 28, 36, 4, ink);
	rect(x - 17, y - 27, 34, 2, gold);
	for (const side of [-jaw - 3, jaw]) {
		const height = 10 - (side > 0 ? opening : 0);
		rect(x + side, y - 26, 3, height, ink);
		rect(x + side + 1, y - 25, 1, height - 2, gold);
	}
	rect(x - 16, y - 21, extension, 4, ink);
	rect(x - 16, y - 20, extension, 2, rim);
	if (elapsed % cycle < loaded) cartridge(rect, x + extension, y, race, 1);
}

export function assembly(
	canvas: HTMLCanvasElement,
	wall: HTMLCanvasElement,
	crew: NodeListOf<HTMLElement>,
) {
	const px = crew[0].offsetWidth / 48;
	const width = (canvas.width = Math.round(canvas.clientWidth / px));
	const height = (canvas.height = Math.round(canvas.clientHeight / px));
	const belt = Math.round((crew[0].parentElement!.offsetTop + crew[0].offsetHeight) / px) + 48;
	const mid = Math.round(width / 2);
	const spacing = Math.round((crew[1].offsetLeft - crew[0].offsetLeft) / px);
	wall.width = width;
	wall.height = height;
	hall(wall.getContext("2d")!, width, height, belt, px === 2);
	const ctx = canvas.getContext("2d")!;
	const rect = brush(ctx);
	return (elapsed: number) => {
		const t = elapsed % cycle;
		const race = Math.floor(elapsed / cycle) % 2 === 0;
		const travel = ease((t - 1040) / 1200);
		ctx.clearRect(0, 0, width, height);
		conveyor(rect, width, height, belt);
		rect(0, belt + 1, width, 8, steel);
		for (let i = -1; i < Math.ceil(width / 12); i++) {
			const x = i * 12 + ((Math.round(spacing / 12) * 12 * travel) % 12);
			rect(x, belt + 1, 11, 2, rim);
			rect(x + 1, belt + 4, 10, 4, face);
		}
		const build = clamp((t - 2800) / 300);
		const incoming = mid + (travel - 2) * spacing;
		ctx.globalAlpha = ease((incoming - 14) / 12);
		cartridge(rect, incoming, belt, race, 0);
		ctx.globalAlpha = 1;
		cartridge(rect, mid + (travel - 1) * spacing, belt, !race, build);
		loader(rect, mid, mid + spacing, belt, elapsed, race);
		if (spacing >= 116) {
			for (const right of [false, true]) {
				ctx.save();
				if (right) {
					ctx.translate(mid * 2, 0);
					ctx.scale(-1, 1);
				}
				const base = Math.round(mid - spacing / 2 - 12);
				const release = right ? 2470 : 2350;
				const reach = Math.round(
					19 + 16 * (ease((t - release + 480) / 480) - ease((t - release) / 500)),
				);
				arm(rect, base, belt - 64, reach);
				const flight = ease((t - release) / (2800 - release));
				ctx.globalAlpha = ease((t - 2020) / 200) * (1 - ease((flight - 0.85) / 0.15));
				const x = t < release ? base + reach : base + 35 + (mid - 6 - base - 35) * flight;
				const y = belt - 66 + 52 * flight * flight;
				rect(x - 2, y - 2, 5, 5, ink);
				rect(x - 1, y - 1, 3, 3, right ? "#fb7852" : "#82acff");
				ctx.restore();
			}
		}
		crew.forEach((bot, i) => {
			const progress = clamp((t - [1910, 2700, loaded + 130][i]) / [240, 300, 360][i]);
			bot.style.translate = `0 ${-Math.round(Math.sin(Math.PI * progress) * (i === 2 ? 3 : 2)) * px}px`;
			bot.style.setProperty(
				"--mood",
				i === 2 && t > loaded + 180 ? "1" : progress > 0 && progress < 1 ? "3" : "0",
			);
		});
	};
}

function cabinet(rect: Brush, race: boolean) {
	const trim = race ? "#ff9159" : "#6be2e1";
	rect(0, 3, 50, 45, ink);
	rect(2, 0, 46, 46, ink);
	rect(2, 4, 46, 39, steel);
	for (const edge of [1, 47]) {
		rect(edge, 7, 2, 30, trim);
		for (let i = 0; i < 3; i++) rect(edge, 10 + i * 3, 2, 1, ink);
	}
	rect(3, 1, 44, 5, trim);
	rect(5, 2, 40, 3, ink);
	for (let i = 0; i < 8; i++) rect(10 + i * 4, 3, 3, 1, gold);
	rect(3, 6, 44, 32, ink);
	rect(2, 38, 46, 7, face);
	rect(3, 38, 44, 2, trim);
	rect(5, 41, 40, 3, ink);
	rect(10, 39, 2, 4, rim);
	rect(9, 38, 4, 3, "#ff6454");
	rect(34, 41, 4, 2, gold);
	rect(39, 41, 4, 2, "#ff6454");
	rect(20, 42, 10, 3, steel);
	rect(22, 43, 6, 1, ink);
}

export function arcade(button: HTMLButtonElement) {
	const screen = button.querySelector("canvas")!;
	const ctx = screen.getContext("2d")!;
	const rect = brush(ctx);
	let elapsed = start;
	let gameTime = 220;
	let target = 25;
	let player = 25;
	let remaining = 0;
	let score = 0;
	let hit = 0;
	let wave = -1;
	let cleared = false;
	let shot = 0;
	let shotX = 0;
	let impact = 0;
	let race = true;

	function steer(x: number) {
		target = Math.min(39, Math.max(10, x));
		if (!remaining) score = 0;
		remaining = 10000;
	}
	function pointer(e: PointerEvent) {
		const box = button.getBoundingClientRect();
		steer(((e.clientX - box.left) * 50) / box.width);
	}
	button.addEventListener("pointerenter", (e) => {
		if (e.pointerType === "mouse") pointer(e);
	});
	button.addEventListener("pointerdown", pointer);
	button.addEventListener("pointermove", pointer);
	button.addEventListener("pointerleave", (e) => {
		if (e.pointerType === "mouse") remaining = 0;
	});
	button.addEventListener("blur", () => {
		remaining = 0;
	});
	button.addEventListener("keydown", (e) => {
		if (e.key === "Escape") {
			remaining = 0;
			return;
		}
		if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
			e.preventDefault();
			steer((remaining ? target : player) + (e.key === "ArrowLeft" ? -5 : 5));
		}
	});
	button.addEventListener("click", (e) => {
		if (!e.detail) steer(player);
	});

	return (delta: number, reset = false) => {
		if (reset) {
			elapsed = start;
			remaining = 0;
		}
		remaining = Math.max(0, remaining - delta);
		// Finish the return even if someone takes over as the screen boots.
		const position = elapsed % cycle;
		if (!remaining || (position >= loaded && position < 3100)) elapsed += delta;
		const t = elapsed % cycle;
		const next = Math.floor((elapsed - loaded) / cycle) % 2 === 0;
		if (reset || next !== race) {
			race = next;
			gameTime = reset ? 220 : 0;
			wave = -1;
			score = 0;
			player = 25;
			hit = 0;
			shot = 0;
			impact = 0;
		}
		const boot = ease((t - loaded) / 180);
		cabinet(rect, race);
		if (t >= loaded && t < loaded + 180 && !remaining && !gameTime) {
			rect(5, 22, 40, 1, "#fff1d6");
			rect(5, 22 - Math.round(14 * boot), 40, Math.round(28 * boot), "#436588");
			return elapsed;
		}
		gameTime += delta;
		const round = Math.floor(gameTime / 1150);
		const progress = (gameTime % 1150) / 1150;
		const enemy = [15, 33, 24, 11, 38, 21, 31][round % 7];
		const y = 6 + progress * 34;
		if (round !== wave) {
			wave = round;
			cleared = false;
		}
		const aim = remaining ? target : race ? (enemy < 25 ? 34 : 16) : enemy;
		player += Math.sign(aim - player) * Math.min(Math.abs(aim - player), delta * 0.054);
		hit = Math.max(0, hit - delta);
		ctx.save();
		ctx.beginPath();
		ctx.rect(5, 8, 40, 29);
		ctx.clip();
		rect(5, 8, 40, 29, race ? "#38384e" : "#191836");
		if (race) {
			for (const x of [5, 43]) {
				rect(x, 8, 2, 29, "#ff7859");
				for (let i = 0; i < 4; i++) rect(x, i * 10 + ((gameTime / 36) % 10), 2, 5, "#ffefba");
			}
			for (const x of [19, 30])
				for (let i = 0; i < 4; i++) rect(x, 4 + i * 10 + ((gameTime / 36) % 10), 1, 5, rim);
		} else {
			for (let i = 0; i < 20; i++)
				rect(
					5 + ((i * 13) % 40),
					8 + ((i * 17 + gameTime / (i % 2 ? 80 : 140)) % 29),
					1,
					1,
					i % 3 ? steel : "#d3eeff",
				);
			shot -= delta * 0.064;
			if (shot < 8) {
				shot = 26;
				shotX = player;
			}
			rect(shotX, shot, 1, 3, "#ffdf72");
			if (!cleared && Math.abs(shotX - enemy) < 4 && Math.abs(shot - y) < 4) {
				cleared = true;
				impact = gameTime;
				score++;
			}
		}
		if (!cleared && progress > 0.55 && Math.abs(player - enemy) < 6 && Math.abs(y - 31) < 5) {
			hit = 240;
			score = 0;
			cleared = true;
		}
		if (!cleared && race && y >= 36) {
			cleared = true;
			score++;
		}
		if (!cleared) {
			if (race) vehicle(rect, enemy, y, true, "#ff674b");
			else {
				rect(enemy - 3, y - 2, 7, 5, "#f77555");
				rect(enemy - 2, y - 3, 5, 7, "#f77555");
				rect(enemy - 1, y - 1, 3, 2, "#8e3949");
				rect(enemy - 2, y - 2, 2, 1, "#ffcc78");
			}
		}
		if (impact && gameTime - impact < 180) {
			const radius = 2 + ease((gameTime - impact) / 180) * 5;
			const origin = 6 + ((impact % 1150) / 1150) * 34;
			for (let i = 0; i < 6; i++) {
				const angle = (i * Math.PI) / 3;
				rect(enemy + Math.cos(angle) * radius, origin + Math.sin(angle) * radius, 1, 1, gold);
			}
		}
		vehicle(rect, player, 31, race, hit ? "#ff634f" : "#60ecff");
		ctx.restore();
		for (let i = 0; i < Math.min(8, score); i++) rect(10 + i * 4, 3, 3, 1, "#75d78d");
		return elapsed;
	};
}
