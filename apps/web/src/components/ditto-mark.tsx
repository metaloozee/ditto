import { cn } from "cn";
import { useAtom } from "jotai";
import * as React from "react";

import { Hoodie, useFace } from "./hoodie.tsx";

// Rows of the Hoodie sprite sheet, following the body.
const MOODS = [
	"neutral",
	"happy",
	"love",
	"surprised",
	"wink",
	"angry",
	"sad",
	"dizzy",
	"sleepy",
] as const;
type Mood = (typeof MOODS)[number];
const isMood = (m: string): m is Mood => MOODS.some((mood) => mood === m);

const VISOR_CENTER = { x: 50, y: (25 / 48) * 100 };
// A blink shuts fast, rests shut for a beat, then opens slower than it closed.
const BLINK = { close: 90, hold: 50, open: 140 };
const BLINK_MS = BLINK.close + BLINK.hold + BLINK.open;
const nextBlinkIn = () => random(3500, 7000);
const IDLE_AFTER_MS = 2500;

const random = (min: number, max: number) => min + Math.random() * (max - min);

type Spring = { x: number; v: number };
const spring = (x = 0): Spring => ({ x, v: 0 });

function stepSpring(s: Spring, target: number, stiffness: number, damping: number, dt: number) {
	s.v += (stiffness * (target - s.x) - damping * s.v) * dt;
	s.x += s.v * dt;
}

/**
 * One loop drives the whole character. Eyes snap to the gaze in ~60ms (an
 * exponential ease that never overshoots, like a saccade); the body follows
 * the same gaze on a looser spring, so it leans a beat late. Eye offsets are
 * projected onto a sphere behind the screen: they narrow as they turn toward
 * an edge instead of sliding flat. Breath (1.2% on a 3.4s cycle) and glances
 * (every 1.5–4s when left alone) follow the avatar skill; blinks are slower
 * and sparser than its measured ones so they stay a background detail.
 */
function createDitto() {
	const gaze = { x: 0, y: 0 };
	const eye = { x: 0, y: 0 };
	const lean = { x: spring(), y: spring() };
	const hop = spring();
	const squash = spring(1);
	let squashTarget = 1;

	let pointerAt = Number.NEGATIVE_INFINITY;
	let glance = { x: 0, y: 0 };
	let nextGlance = 0;
	let nextBlink = random(1500, 3000);
	let blinkStart = Number.NEGATIVE_INFINITY;
	let onClosed: (() => void) | undefined;
	let queued: (() => void) | undefined;

	function blink(now: number, then?: () => void) {
		if (now - blinkStart < BLINK_MS) {
			// Mid-blink: run it now if the eyes haven't closed yet, else blink again.
			if (now - blinkStart < BLINK.close && !onClosed) onClosed = then;
			else queued = then;
			return;
		}
		blinkStart = now;
		onClosed = then;
		nextBlink = now + nextBlinkIn();
		if (Math.random() < 0.12) nextBlink = now + BLINK_MS + random(80, 140);
	}

	function lid(now: number) {
		const elapsed = now - blinkStart;
		if (elapsed >= BLINK_MS) {
			if (queued) {
				const then = queued;
				queued = undefined;
				blink(now, then);
				return lid(now);
			}
			return 1;
		}
		if (elapsed < BLINK.close) {
			return 0.1 + 0.9 * ((1 + Math.cos((Math.PI * elapsed) / BLINK.close)) / 2);
		}
		if (onClosed) {
			onClosed();
			onClosed = undefined;
		}
		const opening = elapsed - BLINK.close - BLINK.hold;
		if (opening <= 0) return 0.1;
		return 0.1 + 0.9 * ((1 - Math.cos((Math.PI * opening) / BLINK.open)) / 2);
	}

	return {
		/** dx, dy: pointer offset from the mark's center, in px. */
		look(dx: number, dy: number, now: number) {
			const dist = Math.hypot(dx, dy) || 1;
			// Saturates smoothly: near the mark the eyes track closely, far away they max out.
			const pull = 1 - Math.exp(-dist / 220);
			gaze.x = (dx / dist) * pull;
			gaze.y = (dy / dist) * pull;
			pointerAt = now;
		},
		leave() {
			pointerAt = Number.NEGATIVE_INFINITY;
		},
		press() {
			squashTarget = 0.92;
		},
		cancel() {
			squashTarget = 1;
		},
		release(now: number, then: () => void) {
			squashTarget = 1;
			hop.v = -150;
			squash.v = 3;
			blink(now, then);
		},
		step(now: number, dt: number) {
			const t = now / 1000;
			if (now - pointerAt > IDLE_AFTER_MS) {
				if (now >= nextGlance) {
					const next =
						Math.random() < 0.3 ? { x: 0, y: 0 } : { x: random(-0.6, 0.6), y: random(-0.45, 0.35) };
					if (Math.hypot(next.x - glance.x, next.y - glance.y) > 0.5 && Math.random() < 0.3) {
						blink(now);
					}
					glance = next;
					nextGlance = now + random(1500, 4000);
				}
				gaze.x = glance.x + 0.04 * Math.sin(t * 0.9) + 0.025 * Math.sin(t * 2.3);
				gaze.y = glance.y + 0.03 * Math.sin(t * 1.1 + 1) + 0.02 * Math.sin(t * 2.9);
			}
			if (now >= nextBlink) blink(now);

			const k = 1 - Math.exp(-dt / 0.02);
			eye.x += (gaze.x - eye.x) * k;
			eye.y += (gaze.y - eye.y) * k;
			stepSpring(lean.x, gaze.x, 260, 24, dt);
			stepSpring(lean.y, gaze.y, 260, 24, dt);
			stepSpring(hop, 0, 300, 16, dt);
			stepSpring(squash, squashTarget, 600, 20, dt);

			const yaw = eye.x * (Math.PI / 4);
			const pitch = eye.y * (Math.PI / 5);
			const open = lid(now);
			const breath = 1 + 0.012 * Math.sin((t * 2 * Math.PI) / 3.4);
			const float = 0.6 * Math.sin((t * 2 * Math.PI) / 4.1);

			return {
				eyes: {
					x: 8.5 * Math.sin(yaw),
					y: 7.5 * Math.sin(pitch),
					sx: Math.sqrt(Math.cos(yaw)),
					sy: Math.sqrt(Math.cos(pitch)) * open,
				},
				body: {
					x: lean.x.x * 2.5,
					y: lean.y.x * 1.5 + float + hop.x,
					rotate: lean.x.x * 4,
					sx: breath * (2 - squash.x),
					sy: breath * squash.x,
				},
			};
		},
	};
}

type Ditto = ReturnType<typeof createDitto>;

/**
 * The brand mark or a workspace bot in its hoodie. `still` draws it at rest as a picture, for places such as the
 * sidebar where it shouldn't follow the pointer or take a click.
 */
function DittoMark({
	bot,
	still = false,
	className,
	...props
}: Omit<React.ComponentProps<"button">, "onClick"> & { still?: boolean; bot?: string }) {
	const { look, mood: moodAtom } = useFace(bot ?? "Ditto");
	const [stored, setMood] = useAtom(moodAtom);
	const mood = isMood(stored) ? stored : "neutral";
	const button = React.useRef<HTMLButtonElement>(null);
	const body = React.useRef<SVGGElement>(null);
	const eyes = React.useRef<SVGGElement>(null);
	const ditto = React.useRef<Ditto>(undefined);

	const nextMood = () =>
		setMood((m) => MOODS[(MOODS.indexOf(isMood(m) ? m : "neutral") + 1) % MOODS.length]);

	React.useEffect(() => {
		const el = button.current;
		if (still || !el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const d = createDitto();
		ditto.current = d;

		let frame = 0;
		let last = 0;
		const tick = (now: number) => {
			const dt = Math.min((now - last) / 1000, 0.064);
			last = now;
			const { eyes: e, body: b } = d.step(now, dt);
			const { x: cx, y: cy } = VISOR_CENTER;
			const eyeTransform = `translate(${e.x} ${e.y}) translate(${cx} ${cy}) scale(${e.sx} ${e.sy}) translate(${-cx} ${-cy})`;
			eyes.current?.setAttribute("transform", eyeTransform);
			// Squash and stretch anchor at the base, so a hop lands on its feet.
			body.current?.setAttribute(
				"transform",
				`translate(${b.x} ${b.y}) rotate(${b.rotate} 50 50) translate(50 90) scale(${b.sx} ${b.sy}) translate(-50 -90)`,
			);
			frame = requestAnimationFrame(tick);
		};
		const start = () => {
			if (frame) return;
			last = performance.now();
			frame = requestAnimationFrame(tick);
		};
		const stop = () => {
			cancelAnimationFrame(frame);
			frame = 0;
		};

		const visible = new IntersectionObserver(([entry]) =>
			entry?.isIntersecting ? start() : stop(),
		);
		visible.observe(el);

		const onMove = (e: PointerEvent) => {
			if (e.pointerType === "touch") return;
			const box = el.getBoundingClientRect();
			d.look(
				e.clientX - (box.left + box.width / 2),
				e.clientY - (box.top + box.height / 2),
				e.timeStamp,
			);
		};
		const onLeave = () => d.leave();
		window.addEventListener("pointermove", onMove, { passive: true });
		document.documentElement.addEventListener("pointerleave", onLeave);
		return () => {
			stop();
			visible.disconnect();
			window.removeEventListener("pointermove", onMove);
			document.documentElement.removeEventListener("pointerleave", onLeave);
			ditto.current = undefined;
		};
	}, [still]);

	const face = (
		<Hoodie look={bot ? look : "Cobalt"} body={body} eyes={eyes} expression={MOODS.indexOf(mood)} />
	);

	if (still) {
		return (
			<span className={cn("block", className)} aria-hidden>
				{face}
			</span>
		);
	}

	return (
		<button
			ref={button}
			type="button"
			aria-label={`${bot ?? "Ditto"}, feeling ${mood}. Change mood`}
			onPointerDown={() => ditto.current?.press()}
			// The mood swaps while the eyes are shut, mid-blink.
			onClick={() => {
				const d = ditto.current;
				if (d) d.release(performance.now(), nextMood);
				else nextMood();
			}}
			onPointerLeave={() => ditto.current?.cancel()}
			onPointerCancel={() => ditto.current?.cancel()}
			className={cn(
				"cursor-pointer touch-manipulation rounded-[28%] outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
				className,
			)}
			{...props}
		>
			{face}
		</button>
	);
}

export { DittoMark };
