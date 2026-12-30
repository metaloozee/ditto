import { type ScheduleTime, type ScheduleView, type Weekday, WEEKDAYS } from "#/bot-rpc.ts";

import { nextRun, type RuleOrder, readRule } from "./schedule-rules.ts";
import { instantAt } from "./schedule-times.ts";
import { dateIn } from "./schedule-words.ts";

export const HOW_OFTEN = {
	once: "Once",
	hour: "Every hour",
	day: "Every day",
	weekday: "Every weekday",
	week: "Every week",
	month: "Every month",
} as const;
export type HowOften = keyof typeof HOW_OFTEN;

export interface ScheduleDraft {
	howOften: HowOften;
	weekdays: readonly Weekday[];
	monthDays: readonly number[];
	times: readonly string[];
	pastTheHour: string;
	date: string;
	zone: string;
}

export interface ScheduleEdit {
	what: string;
	zone: string;
	when: ScheduleTime;
}

export type DraftPart = "date" | "days" | "times";

export type ReadDraft = { when: ScheduleTime; next: Date } | { refused: string; at: DraftPart };

const DAY_MS = 86_400_000;
const HOURS = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0"));
export const WORKWEEK = WEEKDAYS.slice(0, 5);

const isWorkweek = (days: readonly Weekday[]) =>
	WEEKDAYS.filter((day) => days.includes(day)).join() === WORKWEEK.join();

const weekdayOf = (date: string) => WEEKDAYS[(new Date(date).getUTCDay() + 6) % 7] ?? "monday";

export function draftOf({ when, zone, next }: ScheduleView, now: number): ScheduleDraft {
	const date =
		when.kind === "once"
			? when.at.slice(0, 10)
			: dateIn(zone, next ? Date.parse(next) : now + DAY_MS);
	const draft: ScheduleDraft = {
		howOften: "once",
		weekdays: [weekdayOf(date)],
		monthDays: [Number(date.slice(8))],
		times: ["09:00"],
		pastTheHour: "00",
		date,
		zone,
	};
	if (when.kind === "once") return { ...draft, times: [when.at.slice(11)] };
	const { rule } = when;
	if (rule.every === "month") {
		return { ...draft, howOften: "month", monthDays: rule.monthDays, times: rule.times };
	}
	const weekdays = rule.every === "week" ? rule.weekdays : WEEKDAYS;
	if (rule.times.length === HOURS.length) {
		const pastTheHour = rule.times[0]?.slice(3) ?? "00";
		return { ...draft, howOften: "hour", weekdays, pastTheHour };
	}
	if (rule.every === "day") return { ...draft, howOften: "day", times: rule.times };
	return {
		...draft,
		howOften: isWorkweek(weekdays) ? "weekday" : "week",
		weekdays,
		times: rule.times,
	};
}

export function withHowOften(draft: ScheduleDraft, howOften: HowOften): ScheduleDraft {
	const before = draft.howOften;
	if (howOften === "weekday") return { ...draft, howOften, weekdays: WORKWEEK };
	if (howOften === "hour" && before !== "week" && before !== "weekday") {
		return { ...draft, howOften, weekdays: WEEKDAYS };
	}
	if (howOften === "week" && draft.weekdays.length === WEEKDAYS.length) {
		return { ...draft, howOften, weekdays: [weekdayOf(draft.date)] };
	}
	return { ...draft, howOften };
}

export function withAnotherTime(draft: ScheduleDraft): ScheduleDraft {
	const last = draft.times.filter(Boolean).at(-1) ?? "08:00";
	const taken = new Set(draft.times.map((time) => time.slice(0, 2)));
	const from = Number(last.slice(0, 2));
	const free = HOURS.map((_, ahead) => HOURS[(from + 1 + ahead) % HOURS.length]).find(
		(hour) => hour !== undefined && !taken.has(hour),
	);
	return free ? { ...draft, times: [...draft.times, `${free}${last.slice(2)}`] } : draft;
}

export const takesAnotherTime = ({ howOften, times }: ScheduleDraft) =>
	howOften !== "once" && howOften !== "hour" && times.length < HOURS.length;

function orderOf({ howOften, weekdays, monthDays, times, pastTheHour }: ScheduleDraft): RuleOrder {
	const days = [...weekdays];
	switch (howOften) {
		case "hour":
			return {
				every: "week",
				weekdays: days,
				times: HOURS.map((hour) => `${hour}:${pastTheHour}`),
			};
		case "month":
			return { every: "month", month_days: [...monthDays], times: [...times] };
		case "weekday":
		case "week":
			return { every: "week", weekdays: days, times: [...times] };
		case "once":
		case "day":
			return { every: "day", times: [...times] };
	}
}

export function readDraft(
	draft: ScheduleDraft,
	{ now, last }: { now: number; last?: number },
): ReadDraft {
	const { howOften, zone, date, times, weekdays, monthDays } = draft;
	if (howOften === "once") {
		const at = `${date}T${times[0] ?? ""}`;
		const next = instantAt(at, zone);
		if (!next) return { refused: "Enter a date and a time.", at: "date" };
		if (next.getTime() <= now) {
			return { refused: "That time has passed. Choose a later one.", at: "date" };
		}
		return { when: { kind: "once", at }, next };
	}
	const days = howOften === "month" ? monthDays : weekdays;
	if (howOften !== "day" && days.length === 0) {
		return { refused: "Choose at least one day.", at: "days" };
	}
	if (howOften !== "hour" && times.some((time) => !time)) {
		return { refused: "Enter a time.", at: "times" };
	}
	const read = readRule(orderOf(draft));
	if ("refused" in read) {
		return {
			refused: "A schedule runs at most once an hour. Keep its times at least an hour apart.",
			at: "times",
		};
	}
	return {
		when: { kind: "repeats", rule: read.rule },
		next: nextRun(read.rule, zone, { after: now, last }),
	};
}
