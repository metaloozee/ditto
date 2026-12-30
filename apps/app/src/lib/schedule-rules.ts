import { type RepeatingRule, type Weekday, WEEKDAYS } from "#/bot-rpc.ts";

import { capitalised } from "./capitalised.ts";
import { dateIn, instantAt } from "./schedule-times.ts";

const MINUTES_A_DAY = 24 * 60;
const SHORTEST_GAP_MINUTES = 60;
const SHORTEST_GAP_MS = SHORTEST_GAP_MINUTES * 60_000;
const DAY_MS = MINUTES_A_DAY * 60_000;
const LONGEST_WAIT_DAYS = 64;
const LEAP_CYCLE_DAYS = 4 * 365 + 1;
export const LAST_DAY = 31;
export const SCHEDULED_WORK_LENGTH = 2_000;
export const STOPS_RUN = "stops-run";
export const RUN_HAS_BEGUN = "A run has begun since, and deleting the schedule stops it.";
export const FAILURES_BEFORE_PAUSE = 3;
export const WORKWEEK = WEEKDAYS.slice(0, 5);
export const NOT_A_TIME_TO_RUN = {
	time: "Enter a date and a time.",
	often: "A schedule runs at most once an hour. Keep its times at least an hour apart.",
	passed: "That time has passed. Choose a later one.",
} as const;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface RuleOrder {
	every: "day" | "week" | "month";
	weekdays?: Weekday[];
	month_days?: number[];
	times: string[];
}

const inOrder = (numbers: readonly number[]) => [...new Set(numbers)].sort((a, b) => a - b);

const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

function runsOn(rule: RepeatingRule, day: Date): boolean {
	if (rule.every === "day") return true;
	if (rule.every === "week") {
		const weekday = WEEKDAYS[(day.getUTCDay() + 6) % 7];
		return weekday !== undefined && rule.weekdays.includes(weekday);
	}
	const date = day.getUTCDate();
	const isLast = new Date(day.getTime() + DAY_MS).getUTCDate() === 1;
	return rule.monthDays.some((asked) => asked === date || (isLast && asked > date));
}

function hasDaysInARow(rule: RepeatingRule): boolean {
	let ranDayBefore = false;
	for (let day = 0; day <= LEAP_CYCLE_DAYS; day += 1) {
		const runs = runsOn(rule, new Date(Date.UTC(2028, 0, 1 + day)));
		if (runs && ranDayBefore) return true;
		ranDayBefore = runs;
	}
	return false;
}

function isTooOften(rule: RepeatingRule): boolean {
	const minutes = rule.times.map(minuteOf);
	const isClose = (from: number, to: number) => to - from < SHORTEST_GAP_MINUTES;
	if (minutes.some((minute, at) => at > 0 && isClose(minutes[at - 1] ?? 0, minute))) return true;
	const [first = 0] = minutes;
	return isClose(minutes.at(-1) ?? 0, first + MINUTES_A_DAY) && hasDaysInARow(rule);
}

function daysOf({
	every,
	weekdays = [],
	month_days: monthDays = [],
	times,
}: RuleOrder): RepeatingRule | string {
	if (every !== "week" && weekdays.length) return "Give weekdays only with every week.";
	if (every !== "month" && monthDays.length) return "Give month_days only with every month.";
	if (every === "week") {
		if (!weekdays.length) return "Give the weekdays it runs on.";
		const days = WEEKDAYS.filter((day) => weekdays.includes(day));
		return days.length === WEEKDAYS.length
			? { every: "day", times }
			: { every, weekdays: days, times };
	}
	if (every === "month") {
		const areDays = monthDays.every((day) => Number.isInteger(day) && day >= 1 && day <= LAST_DAY);
		if (!monthDays.length || !areDays) {
			return `Give the days of the month it runs on, from 1 to ${LAST_DAY}. ${LAST_DAY} is the last day of any month.`;
		}
		return { every, monthDays: inOrder(monthDays), times };
	}
	return { every, times };
}

export const orderFor = (rule: RepeatingRule): RuleOrder => ({
	every: rule.every,
	...(rule.every === "week" && { weekdays: rule.weekdays }),
	...(rule.every === "month" && { month_days: rule.monthDays }),
	times: rule.times,
});

export function readRule(
	order: RuleOrder,
): { rule: RepeatingRule } | { refused: string; isTooOften?: true } {
	if (!order.times.length || !order.times.every((time) => CLOCK.test(time))) {
		return { refused: "Give each of times as a local time on the 24-hour clock, such as 09:00." };
	}
	const rule = daysOf({ ...order, times: [...new Set(order.times)].sort() });
	if (typeof rule === "string") return { refused: rule };
	if (isTooOften(rule)) {
		return {
			isTooOften: true,
			refused:
				"Nothing was scheduled: a schedule runs at most once an hour, and these times are closer together. Tell the owner that, and offer times at least an hour apart.",
		};
	}
	return { rule };
}

export function nextRun(
	rule: RepeatingRule,
	zone: string,
	{ after, last }: { after: number; last?: number },
): Date {
	const earliest = last === undefined ? after + 1 : Math.max(after + 1, last + SHORTEST_GAP_MS);
	const today = Date.parse(dateIn(zone, after));
	for (let ahead = -1; ahead <= LONGEST_WAIT_DAYS; ahead += 1) {
		const day = new Date(today + ahead * DAY_MS);
		if (!runsOn(rule, day)) continue;
		for (const time of rule.times) {
			const run = instantAt(`${day.toISOString().slice(0, 10)}T${time}`, zone);
			if (run && run.getTime() >= earliest) return run;
		}
	}
	throw new Error(`A repeating rule never runs: ${JSON.stringify(rule)}`);
}

const listed = (words: string[]) =>
	new Intl.ListFormat("en-US", { type: "conjunction" }).format(words);

const ORDINAL_ENDINGS: Partial<Record<Intl.LDMLPluralRule, string>> = {
	one: "st",
	two: "nd",
	few: "rd",
};

export const ordinal = (day: number) =>
	`${day}${ORDINAL_ENDINGS[new Intl.PluralRules("en-US", { type: "ordinal" }).select(day)] ?? "th"}`;

export function clockInWords(time: string): string {
	const hour = Number(time.slice(0, 2));
	return `${hour % 12 || 12}:${time.slice(3)} ${hour < 12 ? "AM" : "PM"}`;
}

function daysInWords(rule: RepeatingRule): string {
	if (rule.every === "day") return "every day";
	if (rule.every === "week") {
		return rule.weekdays.join() === WORKWEEK.join()
			? "every weekday (Monday to Friday)"
			: `every ${listed(rule.weekdays.map(capitalised))}`;
	}
	const days = rule.monthDays.map((day) => (day === LAST_DAY ? "last day" : ordinal(day)));
	const isMissingInSome = rule.monthDays.some((day) => day > 28 && day < LAST_DAY);
	return `on the ${listed(days)} of every month${isMissingInSome ? ", or the last day of a shorter one," : ""}`;
}

export function ruleInWords(rule: RepeatingRule): string {
	const [first = "00:00"] = rule.times;
	if (rule.times.length === 24) {
		const past = Number(first.slice(3));
		const hourly = past
			? `every hour, at ${past} ${past === 1 ? "minute" : "minutes"} past`
			: "every hour, on the hour";
		return rule.every === "day" ? hourly : `${daysInWords(rule)}, ${hourly}`;
	}
	return `${daysInWords(rule)} at ${listed(rule.times.map(clockInWords))}`;
}
