import { describe, expect, it } from "vite-plus/test";

import { linkedText } from "../src/lib/linked-text.ts";
import { publishedLink } from "../src/lib/workspace-files.ts";

const links = (text: string) => linkedText(text).filter((piece) => typeof piece !== "string");
const shown = (text: string) =>
	linkedText(text)
		.map((piece) => (typeof piece === "string" ? piece : piece.label))
		.join("");

describe("web addresses in a bot's words", () => {
	it.each([
		["The issue (https://github.com/a/b/issues/187).", "https://github.com/a/b/issues/187"],
		["See https://example.com/a, then rest.", "https://example.com/a"],
		["Is it https://example.com/?q=1&r=2#top?", "https://example.com/?q=1&r=2#top"],
		["(https://en.wikipedia.org/wiki/Tea_(meal))", "https://en.wikipedia.org/wiki/Tea_(meal)"],
		["https://example.com/茶。次の文", "https://example.com/茶"],
		["It's at 'https://example.com/a', he said.", "https://example.com/a"],
	])("link without the sentence around them: %s", (text, href) => {
		expect(links(text)).toEqual([{ href, label: href }]);
		expect(shown(text)).toBe(text);
	});

	it("link one by one, with the words between them kept", () => {
		expect(linkedText("A: https://a.test\nB: https://b.test end")).toEqual([
			"A: ",
			{ href: "https://a.test", label: "https://a.test" },
			"\nB: ",
			{ href: "https://b.test", label: "https://b.test" },
			" end",
		]);
	});

	it.each(["javascript:alert(1)", "http://", "data:text/html,hi", "example.com", "file:///etc"])(
		"leave %s as text",
		(text) => expect(linkedText(text)).toEqual([text]),
	);
});

describe("a published file's path in a bot's words", () => {
	it.each(["Prices für 2027.md", "owner's-notes.md", "notes (1).md"])(
		"shows as the file's name alone: %s",
		(name) => {
			const link = publishedLink("w-1", `7d0c1c4e-5a55-4f0e-9d3b-2f1f3c1f8a11/${name}`);
			expect(linkedText(`The report is at ${link}.`)).toEqual([
				"The report is at ",
				{ href: link, label: name },
				".",
			]);
		},
	);

	it.each([
		"/api/workspaces/w-1/bots",
		"/api/workspaces/w-1/files/home/notes.md",
		"/api/workspaces/w-1/files/published/%2e%2e/bots",
		"/api/workspaces/w-1/files/published/../../bots",
		"/api/workspaces/w-1/files/published/a.md?x=1",
	])("is never another path of the app: %s", (path) => expect(linkedText(path)).toEqual([path]));
});
