import { describe, expect, it } from "vite-plus/test";

import { cutAt, typedTo } from "../src/lib/steady-text.ts";

const FRAME_MS = 16;

describe("words that arrive in bursts", () => {
	it("are typed a few at a time, without a stop between bursts", () => {
		let length = 0;
		let typed = 0;
		const steps: number[] = [];
		for (let ms = 0; ms < 3000; ms += FRAME_MS) {
			if (ms % 128 === 0) length += 18;
			const next = typedTo(typed, length, FRAME_MS, "running");
			steps.push(next - typed);
			typed = next;
		}
		const settled = steps.slice(60);
		expect(Math.min(...settled)).toBeGreaterThan(1);
		expect(Math.max(...settled)).toBeLessThan(4);
	});

	it("are all there soon after the reply ends", () => {
		let typed = 0;
		for (let ms = 0; ms < 400; ms += FRAME_MS) typed = typedTo(typed, 600, FRAME_MS, "ended");
		expect(typed).toBe(600);
	});

	it("never show half an emoji", () => {
		expect(cutAt("Hi 👋!", 4)).toBe("Hi ");
		expect(cutAt("Hi 👋!", 5)).toBe("Hi 👋");
	});
});
