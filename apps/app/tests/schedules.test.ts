import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import type { Schedule } from "../src/bot-rpc.ts";
import { instantAt, timeIn, timeZoneNamed } from "../src/schedule-times.ts";
import { Schedules } from "../src/schedules.ts";
import { memoryStorage } from "./memory-storage.ts";

const at = (local: string, zone: string) => instantAt(local, zone)?.toISOString();

describe("when a local time comes", () => {
	it.each([
		["2027-01-15T16:00", "Europe/London", "2027-01-15T16:00:00.000Z"],
		["2027-07-15T16:00", "Europe/London", "2027-07-15T15:00:00.000Z"],
		["2027-01-15T09:00", "America/New_York", "2027-01-15T14:00:00.000Z"],
		["2027-01-15T09:00", "Asia/Kolkata", "2027-01-15T03:30:00.000Z"],
		["2027-01-01T00:30", "Pacific/Kiritimati", "2026-12-31T10:30:00.000Z"],
		["2028-02-29T12:00", "UTC", "2028-02-29T12:00:00.000Z"],
	])("reads %s in %s", (local, zone, instant) => {
		expect(at(local, zone)).toBe(instant);
	});

	it.each([
		["2027-03-13T09:00", "2027-03-13T14:00:00.000Z"],
		["2027-03-14T09:00", "2027-03-14T13:00:00.000Z"],
		["2027-11-06T09:00", "2027-11-06T13:00:00.000Z"],
		["2027-11-07T09:00", "2027-11-07T14:00:00.000Z"],
	])("keeps 9 in the morning at 9 around a clock change: %s in New York", (local, instant) => {
		expect(at(local, "America/New_York")).toBe(instant);
	});

	it.each([
		["2027-03-14T02:00", "America/New_York", "2027-03-14T07:00:00.000Z"],
		["2027-03-14T02:30", "America/New_York", "2027-03-14T07:00:00.000Z"],
		["2027-03-28T01:59", "Europe/London", "2027-03-28T01:00:00.000Z"],
		["2011-12-30T12:00", "Pacific/Apia", "2011-12-30T10:00:00.000Z"],
	])("takes the next time there is when the clocks skip %s in %s", (local, zone, instant) => {
		expect(at(local, zone)).toBe(instant);
	});

	it.each([
		["2027-11-07T01:30", "America/New_York", "2027-11-07T05:30:00.000Z"],
		["2027-10-31T01:00", "Europe/London", "2027-10-31T00:00:00.000Z"],
	])("takes the first of two when the clocks repeat %s in %s", (local, zone, instant) => {
		expect(at(local, zone)).toBe(instant);
	});

	it.each(["2027-02-30T09:00", "2027-13-01T09:00", "2027-01-01T24:00", "tomorrow", ""])(
		"knows no time %j",
		(local) => {
			expect(instantAt(local, "UTC")).toBeUndefined();
		},
	);

	it("shows the asked time on the zone's own clock, and never one before it", () => {
		const zones = [
			"America/New_York",
			"Europe/London",
			"Australia/Lord_Howe",
			"America/St_Johns",
			"Asia/Kathmandu",
			"America/Santiago",
		];
		const clockIn = (zone: string, instant: Date) =>
			new Intl.DateTimeFormat("sv-SE", {
				timeZone: zone,
				dateStyle: "short",
				timeStyle: "short",
			})
				.format(instant)
				.replace(" ", "T");
		void fc.assert(
			fc.property(
				fc.constantFrom(...zones),
				fc.integer({ min: Date.UTC(2026, 0) / 60_000, max: Date.UTC(2031, 0) / 60_000 }),
				(zone, minutes) => {
					const local = new Date(minutes * 60_000).toISOString().slice(0, 16);
					const instant = instantAt(local, zone);
					if (!instant) throw new Error(`${local} came to nothing`);
					const shown = clockIn(zone, instant);
					const minuteBefore = clockIn(zone, new Date(instant.getTime() - 60_000));
					expect(shown >= local).toBe(true);
					if (shown !== local) expect(minuteBefore < local).toBe(true);
				},
			),
			{ numRuns: 2_000 },
		);
	});
});

it("says a time with its zone", () => {
	expect(timeIn("America/New_York", "2027-03-14T13:00:00.000Z")).toBe(
		"Sunday, March 14, 2027 at 9:00 AM (America/New_York)",
	);
});

it("knows time zones only by their names", () => {
	expect(timeZoneNamed("europe/london")).toBe("Europe/London");
	for (const name of ["", "Mars/Olympus", "Etc/Unknown", undefined]) {
		expect(timeZoneNamed(name)).toBeUndefined();
	}
});

const kept = (id: string, next: string): Schedule => ({
	id,
	operation: id,
	what: "Remind the owner to call Ana.",
	asked: "Remind me to call Ana.",
	zone: "UTC",
	when: { kind: "once", at: next.slice(0, 16) },
	next,
	createdAt: "2027-01-01T00:00:00.000Z",
});

it("gives one run for each schedule, whatever order alarms, repeats and cancellations come in", () => {
	const ids = ["a", "b", "c"];
	const step = fc.record({
		does: fc.constantFrom("alarm" as const, "cancel" as const, "wait" as const),
		id: fc.constantFrom(...ids),
	});
	void fc.assert(
		fc.property(fc.array(step, { maxLength: 30 }), (steps) => {
			const { storage } = memoryStorage();
			const schedules = new Schedules(storage);
			let now = Date.parse("2027-01-01T00:00:00.000Z");
			const due = new Map(ids.map((id, at) => [id, now + (at + 1) * 60_000]));
			for (const [id, time] of due) schedules.keep(kept(id, new Date(time).toISOString()));
			const ran: string[] = [];
			const cancelled = new Set<string>();
			for (const { does, id } of steps) {
				if (does === "wait") now += 60_000;
				if (does === "cancel") {
					schedules.forget(id);
					cancelled.add(id);
				}
				if (does !== "alarm") continue;
				const mayRun = !cancelled.has(id) && !ran.includes(id) && now >= (due.get(id) ?? 0);
				const run = schedules.takeDueRun(id, now, ({ schedule }) => ran.push(schedule));
				expect(run !== undefined).toBe(mayRun);
			}
			expect(new Set(ran).size).toBe(ran.length);
			expect(schedules.active()).toEqual(
				ids.filter((id) => !ran.includes(id) && !cancelled.has(id)),
			);
		}),
	);
});

it("keeps a run due when handing it over fails", () => {
	const schedules = new Schedules(memoryStorage().storage);
	schedules.keep(kept("a", "2027-01-01T00:00:00.000Z"));
	const now = Date.parse("2027-01-02T00:00:00.000Z");
	expect(() =>
		schedules.takeDueRun("a", now, () => {
			throw new Error("reset");
		}),
	).toThrow("reset");
	expect(schedules.active()).toEqual(["a"]);
});
