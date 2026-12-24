import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { loaderPose } from "../apps/website/src/assembly";

const site = resolve(import.meta.dirname, "../apps/website/src");
const files = globSync("**/*.{astro,css,ts}", { cwd: site }).map((name) => ({
	name,
	text: readFileSync(resolve(site, name), "utf8").replace(
		/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|^\s*\/\/.*$/gm,
		(comment) => comment.replace(/[^\n]/g, ""),
	),
}));

function find(pattern: RegExp) {
	return files.flatMap(({ name, text }) =>
		[...text.matchAll(pattern)].map((match) => ({
			at: `${name}:${text.slice(0, match.index).split("\n").length}`,
			text: match[0].replace(/\s+/g, " "),
		})),
	);
}

const layout =
	/(?<![\w-])(?:(?:min-|max-)?(?:width|height)|top|right|bottom|left|inset|margin|padding|clip-path|all)(?![\w])/;
const known = ["margin var(--fade)"];

describe("the marketing site", () => {
	it("returns the gripper smoothly across two cycles", () => {
		const spacing = 153;
		const pickup = loaderPose(0, spacing);
		let previous = pickup;
		for (let cycle = 0; cycle < 2; cycle++) {
			const start = cycle * 6000;
			expect(loaderPose(start + 1300, spacing).offset).toBe(spacing - 45);
			for (let frame = 1; frame <= 360; frame++) {
				const now = loaderPose(start + (frame * 1000) / 60, spacing);
				expect(Math.abs(now.offset - previous.offset)).toBeLessThanOrEqual(5);
				expect(Math.abs(now.height - previous.height)).toBeLessThanOrEqual(2);
				if (now.offset > 0) expect(now.height).toBe(11);
				previous = now;
			}
			expect(previous).toEqual(pickup);
		}
	});

	it("never animates layout or a clip", () => {
		const animated = [
			...find(/(?<![\w-])transition(?:-property)?:[^;}]+/g),
			...find(/@keyframes[^{]+\{(?:[^{}]*\{[^}]*\})*/g),
		];
		expect(animated.length).toBeGreaterThan(5);
		expect(
			animated.filter(
				({ text }) => layout.test(text) && !known.some((entry) => text.includes(entry)),
			),
		).toEqual([]);
	});

	it("keeps `:global()` out of `:is()`, `:not()` and `:has()`", () => {
		expect(find(/:(?:is|not|has|where)\((?:[^()]|\([^()]*\))*:global/g)).toEqual([]);
	});
});
