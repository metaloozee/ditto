import { describe, expect, it } from "vite-plus/test";

import { stillRequired, unmet, unproven } from "../src/task-check.ts";
import type { ChangedFile, Requirements } from "../src/workspace-rpc.ts";

const requires: Requirements = {
	files: [{ name: "prices.csv", columns: ["Vendor", "Price"], rows: 2 }, { name: "notes.md" }],
};
const LATER = ["Also use British spelling.", "Leave the notes out, and list only one vendor."];

const missing = async (changed: ChangedFile[], files: Record<string, string> = {}) => {
	const standing = stillRequired(requires, changed, LATER);
	if ("refused" in standing) return standing.refused;
	return unmet(standing.requires, async (name) => {
		const text = files[name];
		return text === undefined ? "missing" : { text };
	});
};

describe("what a result still has to meet after the owner wrote to its thread", () => {
	it("is everything the owner didn't change", async () => {
		expect(await missing([])).toEqual([
			"prices.csv wasn’t published.",
			"notes.md wasn’t published.",
		]);
		expect(
			await missing([{ name: "notes.md", part: "file", quote: "Leave the notes out" }]),
		).toEqual(["prices.csv wasn’t published."]);
	});

	it("keeps a file's columns when only its rows changed", async () => {
		const notes = { name: "notes.md", part: "file", quote: "Leave the notes out" } as const;
		const rows = { name: "prices.csv", part: "rows", quote: "list only one vendor" } as const;
		expect(await missing([notes, rows], { "prices.csv": "Vendor\nAcme" })).toEqual([
			"prices.csv has no “Price” column.",
		]);
		expect(await missing([notes, rows], { "prices.csv": "Vendor,Price\nAcme,40" })).toEqual([]);
	});

	it("takes no change that the owner's words don't hold, or to a file nobody required", async () => {
		expect(await missing([{ name: "prices.csv", part: "file", quote: "Make no file" }])).toContain(
			"isn't in what the owner wrote",
		);
		expect(
			await missing([{ name: "other.csv", part: "file", quote: "Leave the notes out" }]),
		).toContain("No file named other.csv was required");
	});

	it("needs a finding for the brief once no checked file is left", () => {
		const table = { files: [{ name: "prices.csv", rows: 2 }] };
		expect(unproven(table, [], [])).toBeUndefined();
		const changed = [{ name: "prices.csv", part: "file", quote: LATER[1] ?? "" }] as const;
		const standing = stillRequired(table, changed, LATER);
		if ("refused" in standing) throw new Error(standing.refused);
		expect(unproven(standing.requires, [], [])).toContain("has no finding");
	});
});
