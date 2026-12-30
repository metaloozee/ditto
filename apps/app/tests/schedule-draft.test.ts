import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { type RepeatingRule, type ScheduleView, WEEKDAYS } from "../src/bot-rpc.ts";
import {
	draftOf,
	readDraft,
	type ScheduleDraft,
	withAnotherTime,
	withHowOften,
} from "../src/lib/schedule-draft.ts";
import { nextRun, readRule } from "../src/lib/schedule-rules.ts";

const NOW = Date.parse("2026-12-30T10:12:00Z");
const ZONE = "Europe/London";

const scheduled = (when: ScheduleView["when"], next: string | null = null): ScheduleView => ({
	id: "one",
	what: "Sum up the support email",
	asked: "Sum up the support email.",
	zone: ZONE,
	when,
	next,
	going: false,
	createdAt: "2026-12-01T09:00:00Z",
});
const repeating = (rule: RepeatingRule) => scheduled({ kind: "repeats", rule });
const daily = (...times: string[]): ScheduleDraft =>
	draftOf(repeating({ every: "day", times }), NOW);

const clock = fc
	.tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }))
	.map((parts) => parts.map((part) => String(part).padStart(2, "0")).join(":"));
const hourly = fc
	.integer({ min: 0, max: 59 })
	.map((past) =>
		Array.from(
			{ length: 24 },
			(_, hour) => `${String(hour).padStart(2, "0")}:${String(past).padStart(2, "0")}`,
		),
	);
const orders = fc
	.record({
		every: fc.constantFrom("day" as const, "week" as const, "month" as const),
		weekdays: fc.uniqueArray(fc.constantFrom(...WEEKDAYS), { minLength: 1 }),
		monthDays: fc.uniqueArray(fc.integer({ min: 1, max: 31 }), { minLength: 1 }),
		times: fc.oneof(fc.uniqueArray(clock, { minLength: 1, maxLength: 5 }), hourly),
	})
	.map(({ every, weekdays, monthDays, times }) => ({
		every,
		times,
		...(every === "week" && { weekdays }),
		...(every === "month" && { month_days: monthDays }),
	}));

describe("the draft of an edited schedule", () => {
	it("holds every rule a bot can make, and gives it back unchanged", () => {
		void fc.assert(
			fc.property(orders, (order) => {
				const read = readRule(order);
				fc.pre("rule" in read);
				if (!("rule" in read)) return;
				expect(readDraft(draftOf(repeating(read.rule), NOW), { now: NOW })).toEqual({
					when: { kind: "repeats", rule: read.rule },
					next: nextRun(read.rule, ZONE, { after: NOW }),
				});
			}),
		);
	});

	it("holds a one-time schedule", () => {
		const when = { kind: "once" as const, at: "2027-01-02T16:00" };
		expect(readDraft(draftOf(scheduled(when), NOW), { now: NOW })).toEqual({
			when,
			next: new Date("2027-01-02T16:00:00Z"),
		});
	});

	it.each([
		["two times less than an hour apart", daily("09:00", "09:30"), "times", /at most once an hour/],
		["a gap across midnight", daily("23:30", "00:10"), "times", /at least an hour apart/],
		["an emptied time", daily("09:00", ""), "times", "Enter a time."],
		["no days", { ...daily("09:00"), howOften: "week", weekdays: [] }, "days", /at least one day/],
		[
			"a passed time",
			{ ...daily("09:00"), howOften: "once", date: "2026-12-30" },
			"date",
			/passed/,
		],
		["an emptied date", { ...daily("09:00"), howOften: "once", date: "" }, "date", /Enter a date/],
	] satisfies [string, ScheduleDraft, string, string | RegExp][])(
		"refuses %s, and says why at the control that fixes it",
		(_, draft, at, why) => {
			const read = readDraft(draft, { now: NOW });
			expect(read).toMatchObject({ at });
			expect("refused" in read && read.refused).toMatch(why);
		},
	);

	it("starts Every hour on every day, but keeps the days already chosen", () => {
		expect(withHowOften(daily("09:00"), "hour").weekdays).toEqual(WEEKDAYS);
		const weekly = repeating({ every: "week", weekdays: ["friday"], times: ["09:00"] });
		expect(withHowOften(draftOf(weekly, NOW), "hour").weekdays).toEqual(["friday"]);
	});

	it("adds a time that a daily rule can take, until every hour has one", () => {
		let draft = daily("22:30");
		for (let added = 1; added < 24; added++) {
			draft = withAnotherTime(draft);
			expect(draft.times).toHaveLength(added + 1);
			expect(readDraft(draft, { now: NOW })).toHaveProperty("when");
		}
		expect(withAnotherTime(draft)).toBe(draft);
	});
});
