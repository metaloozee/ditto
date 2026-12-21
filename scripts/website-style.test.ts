import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { loaderPose } from "../apps/website/src/assembly";

// The rules of apps/website/DESIGN.md that a pattern can find.
const site = resolve(import.meta.dirname, "../apps/website/src");
const files = globSync("**/*.{astro,css,ts}", { cwd: site }).map((name) => ({
	name,
	text: readFileSync(resolve(site, name), "utf8").replace(
		/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|^\s*\/\/.*$/gm,
		(comment) => comment.replace(/[^\n]/g, ""),
	),
}));

function find(pattern: RegExp, among = files) {
	return among.flatMap(({ name, text }) =>
		[...text.matchAll(pattern)].map((match) => ({
			at: `${name}:${text.slice(0, match.index).split("\n").length}`,
			text: match[0].replace(/\s+/g, " "),
		})),
	);
}

const layout =
	/(?<![\w-])(?:(?:min-|max-)?(?:width|height)|top|right|bottom|left|inset|margin|padding|clip-path|all)(?![\w])/;
/** Older than the rule. Remove the entry with the animation. */
const known = ["margin var(--fade)", "@keyframes typed"];

describe("the marketing site", () => {
	it("speaks to people who don't write software", () => {
		const copy = files.filter(
			({ name }) => /^(components|pages)\/.*\.astro$/.test(name) || name === "film/script.ts",
		);
		expect(copy.length).toBeGreaterThan(5);
		expect(
			find(/\b(pull requests?|repos?|repository|deploy\w*|agents?|chief of staff)\b/gi, copy),
		).toEqual([]);
	});

	it("anchors the hero fade at the viewport edge", () => {
		const home = files.filter(({ name }) => name === "pages/index.astro");
		expect(
			find(
				/hero\.style\.maskPositionY?\s*=|\.hero\s*\{[^}]*?(?:mask-position(?:-y)?\s*:|--veil\s*:[^;]*--header)/g,
				home,
			),
		).toEqual([]);
	});

	it.each([65, 153])("returns the gripper smoothly across two cycles at spacing %i", (spacing) => {
		const pickup = loaderPose(0, spacing);
		let previous = pickup;
		for (let cycle = 0; cycle < 2; cycle++) {
			const start = cycle * 6000;
			expect(loaderPose(start + 1300, spacing).offset).toBe(spacing - 45);
			for (let frame = 1; frame <= 360; frame++) {
				const now = loaderPose(start + (frame * 1000) / 60, spacing);
				// At 60 Hz the carriage travels at most five art pixels in one frame.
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

	// Astro puts the scope in front of `:is()`, so a child component's element never matches.
	it("keeps `:global()` out of `:is()`, `:not()` and `:has()`", () => {
		expect(find(/:(?:is|not|has|where)\((?:[^()]|\([^()]*\))*:global/g)).toEqual([]);
	});
});
