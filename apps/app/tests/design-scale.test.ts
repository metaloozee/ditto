import { globSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { cn } from "../src/lib/cn.ts";

const root = new URL("../src/", import.meta.url).pathname;
const files = globSync("**/*.tsx", { cwd: root }).map((name) => ({
	name,
	text: readFileSync(root + name, "utf8"),
}));
const styles = readFileSync(`${root}styles.css`, "utf8");

const VARIANT = String.raw`(?<=[\s"'\x60:]|\]:)!?`;
const END = String.raw`(?=[\s"'\x60!])`;

function classes(pattern: string) {
	const found = new RegExp(`${VARIANT}(?:${pattern})${END}`, "g");
	return files.flatMap(({ name, text }) =>
		[...text.matchAll(found)].map((match) => ({
			at: `${name}:${text.slice(0, match.index).split("\n").length}`,
			name: match[0].replace("!", ""),
		})),
	);
}

const STEPS = new Set(["0", "px", "1", "2", "3", "4", "6", "8", "12"]);
const SENT_BUBBLE = ["sent", "on-sent"];
const COLOURS = new Set([
	"ground",
	"ground/70",
	"surface",
	"ink",
	"ink/70",
	"ink/50",
	"ink/12",
	"ink/6",
	"accent",
	"accent/50",
	"danger",
	"danger/12",
	"danger/50",
	...SENT_BUBBLE,
	"transparent",
	"current",
]);

describe("the design scales", () => {
	it("spaces with seven steps", () => {
		const spaced = classes(
			String.raw`-?(?:[pm][xytrbse]?|gap(?:-[xy])?|space-[xy])-[\d.]+|-?(?:[pm][xytrbse]?|gap(?:-[xy])?|space-[xy])-px`,
		);
		expect(spaced.length).toBeGreaterThan(500);
		expect(spaced.filter(({ name }) => !STEPS.has(name.slice(name.lastIndexOf("-") + 1)))).toEqual(
			[],
		);
	});

	it("sets type in four roles, each with its own line height", () => {
		expect(
			classes(
				String.raw`text-(?:xs|sm|base|lg|[2-9]?xl|display)|leading-\S+?|font-(?:thin|light|bold|extrabold|black)`,
			),
		).toEqual([]);
		expect([...styles.matchAll(/--text-([a-z]+):/g)].map(([, role]) => role)).toEqual([
			"caption",
			"body",
			"heading",
			"title",
		]);
	});

	it("colours with five tokens and the sent bubble’s pair at fixed strengths", () => {
		const coloured = classes(
			String.raw`(?:bg|text|border(?:-[xytrbse])?|ring|outline|fill|stroke|divide|from|to|via|decoration|caret)-(?:ground|surface|ink|accent|danger|white|black|(?:gray|neutral|zinc|slate|red|green|blue|amber|yellow)-\d+|foreground|muted\S*?|primary|card|popover|signal|success|destructive)(?:/\d+)?`,
		);
		expect(coloured.length).toBeGreaterThan(500);
		expect(
			coloured.filter(({ name }) => !COLOURS.has(name.replace(/^[a-z]+(?:-[xytrbse](?=-))?-/, ""))),
		).toEqual([]);
		expect([...styles.matchAll(/--color-([a-z-]+): var/g)].map(([, name]) => name)).toEqual([
			"ground",
			"surface",
			"ink",
			"accent",
			"danger",
			...SENT_BUBBLE,
		]);
	});

	it("stays flat", () => {
		expect(
			classes(
				String.raw`\S*(?:gradient|bg-linear|bg-radial|bg-conic|mask-[a-z\[]|(?<!-)shadow-(?!none))\S*?`,
			),
		).toEqual([]);
		expect(styles).not.toMatch(/gradient\(/);
	});

	it("keeps a colour beside a type role when classes merge", () => {
		expect(cn("text-body text-ground", "text-caption")).toBe("text-ground text-caption");
	});

	it("merges classes only through the app’s own cn", () => {
		expect(files.filter(({ text }) => /from "cn"/.test(text)).map(({ name }) => name)).toEqual([]);
	});

	it("separates with space, not with lines, stripes, pulses or blurred backdrops", () => {
		const scaffolding = classes(
			String.raw`border-[tb](?:-\d)?|border-[se]-\d|divide-[xy](?:-\d)?|animate-ping|backdrop-blur(?:-\w+)?`,
		);
		const drawn = scaffolding.filter(
			({ at }) => !/^routes\/-sample|^components\/ui\/sheet/.test(at),
		);
		const headingOnTheClosedRail = {
			at: expect.stringMatching(/^components\/workspace\.tsx:/),
			name: "border-t",
		};
		expect(drawn).toEqual([headingOnTheClosedRail]);
	});
});
