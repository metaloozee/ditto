import { describe, expect, it, vi } from "vite-plus/test";

import { Tasks } from "../src/tasks.ts";
import { Timeline } from "../src/timeline.ts";
import type { Member } from "../src/workspace-rpc.ts";
import { memoryStorage } from "./memory-storage.ts";

const DITTO: Member = { id: "ditto", name: "Ditto" };
const ADA: Member = { id: "ada", name: "Ada" };
const AT = "2026-12-25T06:00:00.000Z";
const UNCHANGED = { unchanged: true };
const said = (id: string) => ({ id, text: `Message ${id}`, at: AT });

function kept() {
	const { storage } = memoryStorage();
	const timeline = new Timeline(storage);
	timeline.said(ADA, said("first"));
	const full = (knownRevision?: string) => {
		const read = timeline.read(knownRevision);
		if ("unchanged" in read) throw new Error("The timeline said nothing changed");
		return read;
	};
	return { storage, timeline, full };
}

describe("reading the timeline again", () => {
	it("says so without listing an entry when nothing changed", () => {
		const { storage, timeline, full } = kept();
		const { revision } = full();
		const list = vi.spyOn(storage.kv, "list");
		timeline.said(ADA, said("first"));
		timeline.forget(DITTO.id);
		list.mockClear();
		expect(timeline.read(revision)).toEqual(UNCHANGED);
		expect(list).not.toHaveBeenCalled();
	});

	it("gives every entry after a new one, and after a deleted bot's are gone", () => {
		const { timeline, full } = kept();
		const first = full();
		timeline.said(DITTO, said("second"));
		const second = full(first.revision);
		expect(second.entries.map(({ id }) => id)).toEqual(["message:first", "message:second"]);
		timeline.forget(ADA.id);
		const third = full(second.revision);
		expect(third.entries.map(({ id }) => id)).toEqual(["message:second"]);
		expect(timeline.read(third.revision)).toEqual(UNCHANGED);
	});

	it("gives every entry after a verdict on an old result", () => {
		const { storage, timeline, full } = kept();
		const tasks = new Tasks(storage, timeline);
		const made = tasks.assign({
			order: { operation: "assign", bot: ADA.id, title: "Draft", brief: "Draft the post" },
			requester: DITTO,
			bot: ADA,
			chiefOfStaff: DITTO.id,
			turn: { id: "message", message: "Go" },
		});
		if ("refused" in made) throw new Error(made.refused);
		const { id } = made.assigned;
		const assignment = tasks.deliveries().find(({ kind }) => kind === "assignment");
		if (!assignment) throw new Error("No assignment is due");
		tasks.delivered(assignment);
		tasks.proposeResult(ADA.id, { operation: "result", turn: assignment.id, text: "The draft" });
		timeline.said(ADA, said("later"));
		const before = full();
		expect(tasks.accept(id, tasks.get(id)?.result?.delivery ?? "", [])).toBe(true);
		expect(full(before.revision).entries).toEqual(
			before.entries.map((entry) =>
				entry.kind === "result" ? { ...entry, verdict: { kind: "verified", note: "" } } : entry,
			),
		);
	});

	it("follows a workspace whose entries were kept before revisions were", () => {
		const { storage, timeline, full } = kept();
		storage.kv.delete("timelineRevision");
		const { revision, entries } = full();
		expect(entries).toHaveLength(1);
		expect(timeline.read(revision)).toEqual(UNCHANGED);
		timeline.forget(ADA.id);
		expect(full(revision).entries).toEqual([]);
	});

	it("never takes a revision from before a reset for its own", () => {
		const { revision } = kept().full();
		const again = kept();
		expect(again.full(revision).entries).toHaveLength(1);
		expect(again.full("").entries).toHaveLength(1);
	});
});
