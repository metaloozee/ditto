import { describe, expect, it } from "vite-plus/test";

import { effectOfChange, filledIn } from "../src/app-actions.ts";
import { readChange } from "../src/app-results.ts";
import { sameAction } from "../src/lib/actions.ts";
import { contentOf } from "../src/lib/app-changes.ts";
import type { ActionSchema, AppChangeAction } from "../src/workspace-rpc.ts";

const action = (
	args: Record<string, unknown>,
	more: Partial<AppChangeAction> = {},
): AppChangeAction => ({
	kind: "app",
	connection: "c1",
	app: { id: "github", name: "GitHub", logo: "" },
	action: "GITHUB_CREATE_AN_ISSUE",
	effect: "change",
	args: JSON.stringify(args),
	...more,
});

describe("what an action does", () => {
	it.each([
		["GITHUB_CREATE_AN_ISSUE", ["createHint"], "change"],
		["GITHUB_CREATE_AN_ISSUE", [], "unmarked"],
		["GITHUB_REMOVE_A_LABEL", ["updateHint"], "delete"],
		["GITHUB_CLEAR_CACHE", [], "delete"],
		["GITHUB_ARCHIVE", ["destructiveHint"], "delete"],
		["GITHUB_UPDATE_CLEARANCE", ["updateHint"], "change"],
	])("%s marked %j is %s", (slug, tags, effect) => {
		expect(effectOfChange({ slug, name: "", tags })).toBe(effect);
	});
});

describe("what the owner is shown of a change", () => {
	it("holds every argument, and names what is sent empty", () => {
		const args = {
			owner: "acme",
			repo: "web",
			issue_number: 482,
			title: "Checkout",
			body: "Fixed.",
			labels: ["bug", "p1"],
			draft: false,
			milestone: null,
			assignees: [],
			rules: [{ type: "pull_request", parameters: { count: 2, note: "" } }],
		};
		expect(contentOf(action(args, { defaults: '{"state":"open"}' }))).toEqual({
			kind: "record",
			place: "acme/web",
			object: "#482",
			body: "Fixed.",
			groups: [
				{
					title: "Details",
					fields: [
						["Title", "Checkout"],
						["Labels", ["bug", "p1"]],
						["Draft", false],
					],
				},
				{ title: "Rules, 1", fields: [["Type", "pull_request"]] },
				{ title: "Rules, 1, parameters", fields: [["Count", 2]] },
				{ title: "Not set, so the app’s default applies", fields: [["State", "open"]] },
			],
			empty: ["Milestone", "Assignees", "Rules, 1, parameters, note"],
		});
	});

	it.each([
		["a turned direction", "Fine\u202E\u200Bhidden", "Fine[U+202E][U+200B]hidden"],
		["variation selectors", "ok\uFE00\u{E0100}\u{E01EF}", "ok[U+FE00][U+E0100][U+E01EF]"],
		["joiners on their own", "a\u200Db\u200D", "a[U+200D]b[U+200D]"],
		["a run behind an emoji", "❤\uFE0F\uFE0F\uFE01", "❤\uFE0F[U+FE0F][U+FE01]"],
		["a joiner that forms no emoji", "👩\u200D👩x\u200D", "👩[U+200D]👩x[U+200D]"],
		["a tag without its flag", "x\u{E0061}\u{E007F}", "x[U+E0061][U+E007F]"],
		["fillers", "a\u3164\u034F\u2800\u00AD", "a[U+3164][U+034F][U+2800][U+00AD]"],
		["signs without a shape", "a\u{13441}\u{2D7F}\u{1107F}", "a[U+13441][U+2D7F][U+1107F]"],
		["unusual spaces and lines", "a\u2003b\u2028c\rd", "a[U+2003]b[U+2028]c[U+000D]d"],
	])("marks %s", (_, body, shown) => {
		const args = { owner: "acme", repo: "web", body };
		expect(contentOf(action(args))).toMatchObject({ body: shown });
	});

	it("leaves ordinary emoji and lines as they are", () => {
		const body =
			"❤\uFE0F 👩\u200D💻 👍🏽 1\uFE0F\u20E3 🇮🇳 🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}\r\n\tEnd\n";
		const args = { owner: "acme", repo: "web", body };
		expect(contentOf(action(args))).toMatchObject({ body });
	});

	it("marks them in text that is only spaces, and in names", () => {
		const args = { owner: "acme", repo: "web", body: " \u2003", "a\uFE0F": "x" };
		expect(contentOf(action(args))).toMatchObject({
			groups: [
				{
					fields: [
						["Body", '" [U+2003]"'],
						["A[U+FE0F]", "x"],
					],
				},
			],
		});
	});

	it("shows defaults inside objects, empty ones, and when more may be added", () => {
		const defaults = JSON.stringify({ review: { draft: true, note: "" }, milestone: null });
		const args = { owner: "acme", repo: "web" };
		expect(contentOf(action(args, { defaults, mayAddMore: true }))).toEqual({
			kind: "record",
			place: "acme/web",
			groups: [
				{ title: "Not set, so the app’s default applies: review", fields: [["Draft", true]] },
			],
			empty: [],
			emptyDefaults: ["Review, note", "Milestone"],
			mayAddMore: true,
		});
	});
});

type Properties = NonNullable<ActionSchema["properties"]>;

describe("the defaults an action fills in", () => {
	const settings = {
		type: "object",
		properties: { draft: { default: true }, note: { default: "" } },
	};
	const inner = { draft: true, note: "" };

	it.each<[string, Properties, Record<string, unknown>, Record<string, unknown>]>([
		["at the top", { state: { default: "open" }, title: {} }, { title: "x" }, { state: "open" }],
		["unless it is set", { state: { default: "open" } }, { state: "closed" }, {}],
		["that are empty", { a: { default: null }, b: { default: [] } }, {}, { a: null, b: [] }],
		["in an object", { s: settings }, { s: { draft: false } }, { s: { note: "" } }],
		["in an object left out", { s: settings }, {}, { s: inner }],
		["behind a reference", { s: { $ref: "#/$defs/S" } }, { s: {} }, { s: inner }],
		["in one of several parts", { s: { allOf: [{}, settings] } }, { s: {} }, { s: inner }],
		["beside a null", { s: { anyOf: [settings, { type: "null" }] } }, { s: {} }, { s: inner }],
		["in a list", { s: { items: settings } }, { s: [{}, inner] }, { s: { 1: inner } }],
	])("are found %s", (_, properties, args, defaults) => {
		expect(filledIn({ properties, $defs: { S: settings } }, args)).toEqual({
			defaults,
			mayAddMore: false,
		});
	});

	it("are found in what the whole schema refers to", () => {
		const schema = { allOf: [{ $ref: "#/$defs/S" }], $defs: { S: settings } };
		expect(filledIn(schema, {})).toEqual({ defaults: inner, mayAddMore: false });
	});

	it.each<[string, Properties, Record<string, unknown>]>([
		["a reference elsewhere", { s: { $ref: "https://example.com/s.json" } }, {}],
		["a reference to nothing", { s: { $ref: "#/$defs/Gone" } }, { s: {} }],
		["one of several shapes", { s: { oneOf: [settings, { type: "object" }] } }, { s: {} }],
		["a condition", { s: { type: "object", if: {}, else: settings } }, { s: {} }],
		["two parts that disagree", { s: { allOf: [{ default: 1 }, { default: 2 }] } }, {}],
		["a reference and its own default", { s: { default: 1, $ref: "#/$defs/Two" } }, {}],
		["a default for null alone", { s: { anyOf: [{}, { type: "null", default: null }] } }, {}],
		["a default in one of several", { s: { anyOf: [{ default: 1 }, { type: "object" }] } }, {}],
		["a name that can't be listed", JSON.parse('{"__proto__":{"default":1}}'), {}],
		["a default with more inside", { s: { ...settings, default: { draft: false } } }, {}],
	])("may be more than Ditto can show with %s", (_, properties, args) => {
		expect(filledIn({ properties, $defs: { Two: { default: 2 } } }, args)).toMatchObject({
			mayAddMore: true,
		});
	});

	it("end where a schema refers to itself", () => {
		const Tree = { properties: { open: { default: true }, child: { $ref: "#/$defs/Tree" } } };
		const schema = { properties: { tree: { $ref: "#/$defs/Tree" } }, $defs: { Tree } };
		expect(filledIn(schema, { tree: { child: {} } })).toEqual({
			defaults: { tree: { open: true, child: { open: true } } },
			mayAddMore: false,
		});
	});

	it("may be more than Ditto can show beside a schema that refers to itself", () => {
		const child = { $ref: "#/$defs/Tree", properties: { note: { default: "x" } } };
		const Tree = { properties: { child } };
		const schema = { properties: { tree: { $ref: "#/$defs/Tree" } }, $defs: { Tree } };
		expect(filledIn(schema, {})).toMatchObject({ mayAddMore: true });
	});

	it("aren't in doubt for a choice between plain values", () => {
		const properties = { id: { anyOf: [{ type: "string" }, { type: "integer" }] } };
		expect(filledIn({ properties }, {})).toEqual({ defaults: {}, mayAddMore: false });
	});
});

describe("whether two changes are the same one", () => {
	const args = { a: 1, b: { c: 2, d: 3 } };

	it("doesn't depend on the order of the arguments", () => {
		expect(sameAction(action(args), action({ b: { d: 3, c: 2 }, a: 1 }))).toBe(true);
	});

	it.each([
		["other arguments", action({ ...args, a: 2 })],
		["another account", action(args, { connection: "c2" })],
		["another action", action(args, { action: "GITHUB_UPDATE_AN_ISSUE" })],
		["another default", action(args, { defaults: '{"state":"open"}' })],
		["settings nobody can show", action(args, { mayAddMore: true })],
		["another effect", action(args, { effect: "delete" })],
	])("is a no with %s", (_, other) => {
		expect(sameAction(action(args), other)).toBe(false);
	});
});

describe("reading what came of a change", () => {
	const read = (result_type: string, data: unknown = {}, error: unknown = null) =>
		readChange("github", { result_type, data, error });

	it("takes only a completed answer without an error as made", () => {
		expect(read("completed", { id: 9 })).toEqual({ changed: '{"id":9}' });
		expect(read("completed", {}, "Something odd")).toEqual({ lost: true });
	});

	it.each([
		["a refusal the app gave a reason for", { status_code: 422 }, "refused"],
		["a timeout", { status_code: 408 }, "lost"],
		["a failure of the app itself", { status_code: 502 }, "lost"],
		["a failure without a status", {}, "lost"],
	])("reads %s as %s", (_, data, expected) => {
		expect(read("failed", data, "Simulated")).toHaveProperty(expected);
	});
});
