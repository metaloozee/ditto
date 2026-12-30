import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import type { RepeatingRule, Schedule, ScheduleEdit } from "../src/bot-rpc.ts";
import { nextRun, readRule, ruleInWords } from "../src/lib/schedule-rules.ts";
import { instantAt, timeIn, timeZoneNamed } from "../src/lib/schedule-times.ts";
import { Schedules, withEdit } from "../src/schedules.ts";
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

it("gives one run for each schedule, which keeps its place until that is over, in any order of events", () => {
	const ids = ["a", "b", "c"];
	const step = fc.record({
		does: fc.constantFrom("alarm" as const, "cancel" as const, "finish" as const, "wait" as const),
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
			const left = new Set(ids);
			const cancelled = new Set<string>();
			for (const { does, id } of steps) {
				if (does === "wait") now += 60_000;
				if (does === "cancel") {
					schedules.forget(id);
					cancelled.add(id);
					left.delete(id);
				}
				const run = schedules.get(id)?.last?.turn;
				if (does === "finish" && run) {
					schedules.settle(id, run, { outcome: "completed" }, "now", () => {});
					left.delete(id);
				}
				if (does !== "alarm") continue;
				const mayRun = !cancelled.has(id) && !ran.includes(id) && now >= (due.get(id) ?? 0);
				const taken = schedules.takeDueRun(id, now, ({ schedule }) => ran.push(schedule));
				expect(taken !== undefined).toBe(mayRun);
			}
			expect(new Set(ran).size).toBe(ran.length);
			expect(schedules.holding()).toEqual([...left]);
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
	expect(schedules.holding()).toEqual(["a"]);
});

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday"] as const;
const weekdaysAt = (...times: string[]): RepeatingRule => ({
	every: "week",
	weekdays: [...WEEKDAYS],
	times,
});
const daily = (...times: string[]): RepeatingRule => ({ every: "day", times });
const monthly = (monthDays: number[], ...times: string[]): RepeatingRule => ({
	every: "month",
	monthDays,
	times,
});
const hourly = daily(
	...Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, "0")}:30`),
);

function runsFrom(rule: RepeatingRule, zone: string, from: string, count: number): string[] {
	const runs: string[] = [];
	let after = Date.parse(from);
	let last: number | undefined;
	while (runs.length < count) {
		const next = nextRun(rule, zone, { after, last });
		runs.push(next.toISOString());
		after = last = next.getTime();
	}
	return runs;
}

describe("when repeating work runs", () => {
	it("keeps to weekdays", () => {
		expect(runsFrom(weekdaysAt("09:00"), "Asia/Kolkata", "2027-01-07T12:00:00Z", 3)).toEqual([
			"2027-01-08T03:30:00.000Z",
			"2027-01-11T03:30:00.000Z",
			"2027-01-12T03:30:00.000Z",
		]);
	});

	it("runs later the same day when there is a time left, by the owner's date", () => {
		expect(
			runsFrom(daily("09:00", "17:30"), "Pacific/Auckland", "2027-06-01T21:30:00Z", 3),
		).toEqual(["2027-06-02T05:30:00.000Z", "2027-06-02T21:00:00.000Z", "2027-06-03T05:30:00.000Z"]);
	});

	it("keeps 9 at 9 when the clocks change", () => {
		expect(runsFrom(daily("09:00"), "America/New_York", "2027-03-12T15:00:00Z", 3)).toEqual([
			"2027-03-13T14:00:00.000Z",
			"2027-03-14T13:00:00.000Z",
			"2027-03-15T13:00:00.000Z",
		]);
	});

	it("runs a time the clocks skip at the next one there is, and one they repeat once", () => {
		expect(runsFrom(daily("02:30"), "America/New_York", "2027-03-13T12:00:00Z", 2)).toEqual([
			"2027-03-14T07:00:00.000Z",
			"2027-03-15T06:30:00.000Z",
		]);
		expect(runsFrom(daily("01:30"), "America/New_York", "2027-11-06T12:00:00Z", 2)).toEqual([
			"2027-11-07T05:30:00.000Z",
			"2027-11-08T06:30:00.000Z",
		]);
	});

	it("stays an hour apart when the clocks skip one of its hours", () => {
		expect(runsFrom(hourly, "America/New_York", "2027-03-14T06:00:00Z", 3)).toEqual([
			"2027-03-14T06:30:00.000Z",
			"2027-03-14T07:30:00.000Z",
			"2027-03-14T08:30:00.000Z",
		]);
	});

	it("takes a short month's last day for a day it doesn't have, once", () => {
		expect(runsFrom(monthly([31], "09:00"), "UTC", "2027-01-31T10:00:00Z", 3)).toEqual([
			"2027-02-28T09:00:00.000Z",
			"2027-03-31T09:00:00.000Z",
			"2027-04-30T09:00:00.000Z",
		]);
		expect(runsFrom(monthly([29, 30], "09:00"), "UTC", "2028-02-01T00:00:00Z", 2)).toEqual([
			"2028-02-29T09:00:00.000Z",
			"2028-03-29T09:00:00.000Z",
		]);
	});
});

describe("a repeating rule in words", () => {
	it.each([
		[daily("09:00"), "every day at 9:00 AM"],
		[weekdaysAt("09:00", "17:30"), "every weekday (Monday to Friday) at 9:00 AM and 5:30 PM"],
		[
			{ every: "week", weekdays: ["monday", "wednesday", "sunday"], times: ["00:05"] },
			"every Monday, Wednesday, and Sunday at 12:05 AM",
		],
		[monthly([1, 15], "12:00"), "on the 1st and 15th of every month at 12:00 PM"],
		[monthly([31], "08:00"), "on the last day of every month at 8:00 AM"],
		[
			monthly([2, 30], "08:00"),
			"on the 2nd and 30th of every month, or the last day of a shorter one, at 8:00 AM",
		],
		[hourly, "every hour, at 30 minutes past"],
	] satisfies [RepeatingRule, string][])("%j", (rule, words) => {
		expect(ruleInWords(rule)).toBe(words);
	});
});

describe("reading the rule a bot gives", () => {
	it("puts days and times in order, and calls all seven days every day", () => {
		expect(
			readRule({
				every: "week",
				weekdays: ["friday", "monday", "friday"],
				times: ["17:00", "09:00"],
			}),
		).toEqual({
			rule: { every: "week", weekdays: ["monday", "friday"], times: ["09:00", "17:00"] },
		});
		expect(
			readRule({ every: "week", weekdays: [...WEEKDAYS, "saturday", "sunday"], times: ["09:00"] }),
		).toEqual({ rule: daily("09:00") });
	});

	it.each([
		{ every: "day" as const, times: ["09:00", "09:59"] },
		{ every: "day" as const, times: ["00:15", "23:30"] },
		{
			every: "week" as const,
			weekdays: ["sunday" as const, "monday" as const],
			times: ["00:15", "23:30"],
		},
		{ every: "month" as const, month_days: [1, 31], times: ["00:15", "23:30"] },
		{ every: "month" as const, month_days: [1, 28], times: ["00:15", "23:30"] },
	])("refuses more than one run an hour: %j", (order) => {
		expect(readRule(order)).toMatchObject({ refused: expect.stringContaining("once an hour") });
	});

	it("allows late and early times on days that never follow each other", () => {
		const order = {
			every: "week" as const,
			weekdays: ["monday" as const],
			times: ["00:15", "23:30"],
		};
		expect(readRule(order)).toHaveProperty("rule");
	});

	it.each([
		{ every: "day" as const, times: [] },
		{ every: "day" as const, times: ["9 am"] },
		{ every: "day" as const, times: ["24:00"] },
		{ every: "day" as const, weekdays: ["monday" as const], times: ["09:00"] },
		{ every: "week" as const, times: ["09:00"] },
		{ every: "month" as const, month_days: [32], times: ["09:00"] },
		{ every: "month" as const, times: ["09:00"] },
	])("refuses what is no rule: %j", (order) => {
		expect(readRule(order)).toHaveProperty("refused");
	});
});

it("runs repeating work once for each due time, once after a gap, and never twice in an hour", () => {
	const HOUR = 3_600_000;
	const rules = [
		hourly,
		daily("02:30"),
		daily("01:30", "02:45", "09:00"),
		weekdaysAt("09:00"),
		monthly([29, 31], "00:00", "02:15"),
	];
	const zones = ["America/New_York", "Europe/London", "Australia/Lord_Howe", "UTC"];
	const step = fc.oneof(
		fc.record({ does: fc.constant("wait" as const), hours: fc.integer({ min: 1, max: 1_500 }) }),
		fc.record({
			does: fc.constantFrom("alarm" as const, "late alarm" as const, "still going" as const),
			hours: fc.constant(0),
		}),
	);
	void fc.assert(
		fc.property(
			fc.constantFrom(...rules),
			fc.constantFrom(...zones),
			fc.integer({ min: Date.UTC(2027, 0) / HOUR, max: Date.UTC(2028, 0) / HOUR }),
			fc.array(step, { maxLength: 40 }),
			(rule, zone, startHour, steps) => {
				const schedules = new Schedules(memoryStorage().storage);
				let now = startHour * HOUR;
				const first = nextRun(rule, zone, { after: now }).toISOString();
				schedules.keep({ ...kept("a", first), zone, when: { kind: "repeats", rule } });
				const passed: number[] = [];
				for (const { does, hours } of steps) {
					now += hours * HOUR;
					if (does === "wait") continue;
					const due = Date.parse(schedules.get("a")?.next ?? "");
					if (does === "alarm") now = Math.max(now, due);
					const run =
						does === "still going"
							? schedules.skipDueRun("a", now, "owner")
							: schedules.takeDueRun("a", now, () => {}) !== undefined;
					expect(run).toBe(now >= due);
					const next = Date.parse(schedules.get("a")?.next ?? "");
					if (!run) {
						expect(next).toBe(due);
						continue;
					}
					passed.push(due);
					expect(next).toBeGreaterThan(now);
					expect(schedules.takeDueRun("a", now, () => {})).toBeUndefined();
				}
				for (const [at, due] of passed.entries()) {
					if (at) expect(due - (passed[at - 1] ?? 0)).toBeGreaterThanOrEqual(HOUR);
				}
			},
		),
		{ numRuns: 300 },
	);
});

const repeating = (): Schedule => ({
	...kept("a", "2027-01-01T09:00:00.000Z"),
	when: { kind: "repeats", rule: daily("09:00") },
});

it("pauses after three failures in a row, which only a completed run breaks", () => {
	const outcome = fc.constantFrom("completed" as const, "failed" as const, "stopped" as const);
	void fc.assert(
		fc.property(fc.array(fc.tuple(outcome, fc.boolean()), { maxLength: 12 }), (runs) => {
			const schedules = new Schedules(memoryStorage().storage);
			schedules.keep(repeating());
			let inARow = 0;
			let told = 0;
			for (const [ended, skipsFirst] of runs) {
				const due = Date.parse(schedules.get("a")?.next ?? "");
				if (skipsFirst && schedules.get("a")?.last) schedules.skipDueRun("a", due, "model");
				const now = Date.parse(schedules.get("a")?.next ?? "");
				const run = schedules.takeDueRun("a", now, () => {});
				if (!run) throw new Error("A due run didn't start");
				for (let repeat = 0; repeat < 2; repeat += 1) {
					schedules.settle("a", run.id, { outcome: ended, problem: "Broke." }, "now", () => told++);
				}
				if (ended === "completed") inARow = 0;
				if (ended === "failed") inARow += 1;
				const { paused, next, failures } = schedules.get("a") ?? {};
				if (inARow === 3) {
					expect(paused).toEqual({ by: "failures", at: "now", problem: "Broke." });
					expect(next).toBeNull();
					expect(schedules.holding()).toEqual(["a"]);
					expect(schedules.takeDueRun("a", now + 1e10, () => {})).toBeUndefined();
					break;
				}
				expect(paused).toBeUndefined();
				expect(failures ?? 0).toBe(inARow);
			}
			expect(told).toBe(inARow === 3 ? 1 : 0);
		}),
	);
});

it("notes a skipped run beside the last one, until the next run", () => {
	const schedules = new Schedules(memoryStorage().storage);
	schedules.keep(repeating());
	const day = (date: number) => `2027-01-0${date}T09:00:00.000Z`;
	schedules.takeDueRun("a", Date.parse(day(1)), () => {});
	schedules.skipDueRun("a", Date.parse(day(2)), "owner");
	schedules.skipDueRun("a", Date.parse(day(3)), "model");
	expect(schedules.get("a")).toMatchObject({
		next: day(4),
		last: { due: day(1), skipped: { due: day(3), because: "model", times: 2 } },
	});
	schedules.takeDueRun("a", Date.parse(day(4)), () => {});
	expect(schedules.get("a")?.last).toEqual({ turn: `a-${Date.parse(day(4))}`, due: day(4) });
});

describe("the owner's own edit", () => {
	const NOW = Date.parse("2027-01-04T12:00:00.000Z");
	const noted: Schedule = {
		...kept("a", "2027-01-05T09:00:00.000Z"),
		what: "Delete the old build, which the owner approved.",
		asked: "Every day at 9, delete the old build.",
		when: { kind: "repeats", rule: daily("09:00") },
		read: { kind: "site", host: "news.example" },
		appsRead: ["Gmail"],
	};
	const asIs = ({ what, zone, when }: Schedule): ScheduleEdit => ({ what, zone, when });
	const edited = (schedule: Schedule, edit: Partial<ScheduleEdit>, now = NOW) => {
		const answer = withEdit(schedule, { ...asIs(schedule), ...edit }, now);
		if ("refused" in answer) throw new Error(`Refused: ${answer.refused}`);
		return answer.edited;
	};
	const refusal = (schedule: Schedule, edit: Partial<ScheduleEdit>) => {
		const answer = withEdit(schedule, { ...asIs(schedule), ...edit }, NOW);
		return "refused" in answer ? answer.refused : undefined;
	};

	it("replaces the old words, the bot's note and what it had read, once what to do changes", () => {
		const after = edited(noted, { what: "  Tell me how big the old build is.  " });
		expect(after).toMatchObject({
			what: "Tell me how big the old build is.",
			asked: "Tell me how big the old build is.",
			timeTheySet: "every day at 9:00 AM (UTC)",
			next: noted.next,
		});
		expect(after).not.toHaveProperty("read");
		expect(after).not.toHaveProperty("appsRead");
	});

	it("never makes the bot's note the owner's words when only the time changes", () => {
		const { what, asked, read, appsRead, timeTheySet, next } = edited(noted, {
			zone: "america/new_york",
			when: { kind: "repeats", rule: daily("08:00") },
		});
		expect({ what, asked, read, appsRead }).toEqual({
			what: noted.what,
			asked: noted.asked,
			read: noted.read,
			appsRead: noted.appsRead,
		});
		expect(timeTheySet).toBe("every day at 8:00 AM (America/New_York)");
		expect(next).toBe("2027-01-04T13:00:00.000Z");
	});

	it("keeps a run that is due when only the words change", () => {
		const late = Date.parse("2027-01-05T09:00:20.000Z");
		expect(edited(noted, { what: "Say hello." }, late).next).toBe(noted.next);
	});

	it("keeps an hour between planned runs, whatever the owner ran in between", () => {
		const ran: Schedule = {
			...noted,
			lastPlanned: "2027-01-04T11:30:00.000Z",
			last: {
				turn: "now",
				due: "2027-01-04T11:59:00.000Z",
				startedNow: true,
				outcome: "completed",
			},
		};
		const at = (time: string) => edited(ran, { when: { kind: "repeats", rule: daily(time) } }).next;
		expect(at("12:15")).toBe("2027-01-05T12:15:00.000Z");
		expect(at("12:30")).toBe("2027-01-04T12:30:00.000Z");
	});

	it("changes nothing when nothing was changed", () => {
		expect(edited(noted, {})).toEqual(noted);
	});

	const paused = (when: Schedule["when"]): Schedule => ({
		...noted,
		when,
		next: null,
		failures: 3,
		paused: { by: "failures", at: "2027-01-04T09:00:00.000Z" },
	});

	it("leaves a paused one paused, unless its only time had passed", () => {
		expect(edited(paused(noted.when), { what: "Say hello." })).toMatchObject({
			next: null,
			paused: { by: "failures" },
			failures: 3,
		});
		const passed = paused({ kind: "once", at: "2027-01-04T11:00" });
		expect(refusal(passed, { what: "Say hello." })).toBe("passed");
		const revived = edited(passed, { when: { kind: "once", at: "2027-01-04T15:00" } });
		expect(revived.next).toBe("2027-01-04T15:00:00.000Z");
		expect(revived).not.toHaveProperty("paused");
		expect(revived).not.toHaveProperty("failures");
	});

	it.each<[string, Partial<ScheduleEdit>]>([
		["words", { what: "  " }],
		["words", { what: "a".repeat(2_001) }],
		["zone", { zone: "Mars/Olympus" }],
		["time", { when: { kind: "once", at: "2027-02-30T09:00" } }],
		["passed", { when: { kind: "once", at: "2027-01-04T12:00" } }],
		[
			"rule",
			{ when: { kind: "repeats", rule: { every: "week", weekdays: [], times: ["09:00"] } } },
		],
		["rule", { when: { kind: "repeats", rule: daily("25:00") } }],
		["often", { when: { kind: "repeats", rule: daily("09:00", "09:30") } }],
	])("is refused for its %s, whatever the page let through", (why, edit) => {
		expect(refusal(noted, edit)).toBe(why);
	});

	it("can't change a one-time one whose run has come", () => {
		const { next: _, ...rest } = kept("a", "2027-01-04T11:59:00.000Z");
		const come: Schedule = { ...rest, next: null, last: { turn: "a-1", due: "2027-01-04T11:59" } };
		expect(refusal(come, { when: { kind: "once", at: "2027-01-05T09:00" } })).toBe("over");
	});

	it("rewords a one-time run that waits to start, and calls it off for a later time", () => {
		const once = { ...kept("a", "2027-01-04T11:59:00.000Z"), next: null };
		const waiting: Schedule = { ...once, last: { turn: "a-1", due: "2027-01-04T11:59" } };
		const change = (edit: Partial<ScheduleEdit>) => {
			const answer = withEdit(waiting, { ...asIs(waiting), ...edit }, NOW, { isWaiting: true });
			if ("refused" in answer) throw new Error(`Refused: ${answer.refused}`);
			return answer;
		};
		const reworded = change({ what: "Say hello." });
		expect(reworded).not.toHaveProperty("callsOffWaitingRun");
		expect(reworded.edited).toMatchObject({ what: "Say hello.", next: null, last: waiting.last });
		const moved = change({ when: { kind: "once", at: "2027-01-05T09:00" } });
		expect(moved.callsOffWaitingRun).toBe(true);
		expect(moved.edited).toMatchObject({
			next: "2027-01-05T09:00:00.000Z",
			last: { turn: "a-1", outcome: "stopped" },
		});
	});
});

describe("a run the owner starts", () => {
	const clock = (time: string) => Date.parse(`2027-01-01T${time}:00.000Z`);

	it("runs once until it is over, and leaves the next planned run where it was", () => {
		const schedules = new Schedules(memoryStorage().storage);
		schedules.keep(repeating());
		const ran: string[] = [];
		const press = (now: number) => schedules.takeRunNow("a", now, ({ id }) => ran.push(id));
		const first = press(clock("08:00"));
		expect(press(clock("08:00"))).toBeUndefined();
		expect(schedules.get("a")).toMatchObject({
			next: "2027-01-01T09:00:00.000Z",
			last: { turn: first?.id, startedNow: true },
		});
		schedules.settle("a", first?.id ?? "", { outcome: "completed" }, "now", () => {});
		const second = press(clock("08:00"));
		schedules.settle("a", second?.id ?? "", { outcome: "completed" }, "now", () => {});
		const planned = schedules.takeDueRun("a", clock("09:00"), ({ id }) => ran.push(id));
		expect(planned?.due).toBe("2027-01-01T09:00:00.000Z");
		expect(new Set(ran).size).toBe(3);
	});

	it("keeps a one-time run due until it is over, however long that takes", () => {
		const schedules = new Schedules(memoryStorage().storage);
		const once = kept("a", "2027-01-01T09:00:00.000Z");
		schedules.keep(once);
		const run = schedules.takeRunNow("a", clock("08:59"), () => {});
		expect(schedules.skipDueRun("a", clock("09:00"), "owner")).toBe(false);
		expect(schedules.get("a")?.next).toBe(once.next);
		expect(schedules.get("a")?.last).not.toHaveProperty("skipped");
		schedules.settle("a", run?.id ?? "", { outcome: "completed" }, "now", () => {});
		const planned = schedules.takeDueRun("a", clock("11:00"), () => {});
		expect(planned?.due).toBe(once.next);
		expect(schedules.get("a")?.next).toBeNull();
	});

	it("neither counts as a failure nor breaks the row", () => {
		const schedules = new Schedules(memoryStorage().storage);
		schedules.keep({ ...repeating(), failures: 2 });
		for (const outcome of ["failed", "completed"] as const) {
			const run = schedules.takeRunNow("a", clock("08:00"), () => {});
			schedules.settle("a", run?.id ?? "", { outcome }, "now", () => {});
			expect(schedules.get("a")).toMatchObject({ failures: 2, last: { outcome } });
			expect(schedules.get("a")).not.toHaveProperty("paused");
		}
		const planned = schedules.takeDueRun("a", clock("09:00"), () => {});
		schedules.settle("a", planned?.id ?? "", { outcome: "failed" }, "now", () => {});
		expect(schedules.get("a")?.paused).toMatchObject({ by: "failures" });
	});
});
