import type { ScheduleView, StillGoing } from "#/bot-rpc.ts";

import { capitalised } from "./capitalised.ts";
import { FAILURES_BEFORE_PAUSE } from "./schedule-rules.ts";
import { dateIn, instantAt, timeZoneNamed } from "./schedule-times.ts";

const DAY_MS = 86_400_000;
const FAR_OFF_DAYS = 300;
const SPELLED = { 2: "two", 3: "three", 4: "four", 5: "five" } as const;
export const FAILURES_SPELLED = SPELLED[FAILURES_BEFORE_PAUSE];

export const cityOf = (zone: string) => (zone.split("/").at(-1) ?? zone).replaceAll("_", " ");

export const zoneInWords = (zone: string) =>
	cityOf(zone) === "UTC" ? "UTC" : `${cityOf(zone)} time`;

export const isSameZone = (zone: string, other: string) =>
	(timeZoneNamed(zone) ?? zone) === (timeZoneNamed(other) ?? other);

const clockIn = (zone: string, instant: number) =>
	new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" })
		.format(instant)
		.replace(/\s/g, " ");

function dayIn(zone: string, instant: number, now: number): string {
	const days = (Date.parse(dateIn(zone, instant)) - Date.parse(dateIn(zone, now))) / DAY_MS;
	if (days === 0) return "today";
	if (days === 1) return "tomorrow";
	if (days === -1) return "yesterday";
	return new Intl.DateTimeFormat("en-US", {
		timeZone: zone,
		weekday: "short",
		month: "short",
		day: "numeric",
		...(Math.abs(days) > FAR_OFF_DAYS && { year: "numeric" }),
	}).format(instant);
}

export function momentInWords(at: string | number, zone: string, now: number): string {
	const instant = new Date(at).getTime();
	return `${dayIn(zone, instant, now)}, ${clockIn(zone, instant)}`;
}

export function hereInWords(
	at: string | number,
	{ zone, here, now }: { zone: string; here: string; now: number },
): string | undefined {
	const instant = new Date(at).getTime();
	const there = clockIn(zone, instant);
	const clock = clockIn(here, instant);
	const isSameDay = dateIn(zone, instant) === dateIn(here, instant);
	if (isSameZone(zone, here) || (isSameDay && there === clock)) return undefined;
	return `${isSameDay ? clock : momentInWords(instant, here, now)} here`;
}

export const onceAt = ({ when, zone }: Pick<ScheduleView, "when" | "zone">): number | undefined =>
	when.kind === "once" ? instantAt(when.at, zone)?.getTime() : undefined;

export function whenInWords(schedule: ScheduleView, now: number): string {
	const once = onceAt(schedule);
	return capitalised(
		once === undefined ? (schedule.rule ?? "") : momentInWords(once, schedule.zone, now),
	);
}

export const isOver = ({ when, next, paused, waits }: ScheduleView) =>
	when.kind === "once" && next === null && !paused && !waits;

export const hasBegunRun = ({ going, waits }: ScheduleView) => going && !waits;

export const isPastItsTime = (schedule: ScheduleView, now: number) =>
	(onceAt(schedule) ?? Infinity) <= now;

const STILL: Record<StillGoing, string> = {
	queued: "the last run was still in line",
	running: "the last run was still going",
	owner: "the last run was waiting for you",
	model: "the last run was waiting for its model",
	"handed-on": "the thread the last run started was still open",
};

export function skippedInWords({ last, zone }: ScheduleView, now: number): string | undefined {
	if (!last?.skipped) return undefined;
	const { due, because, times } = last.skipped;
	const latest = momentInWords(due, zone, now);
	return times === 1
		? `Skipped ${latest}, because ${STILL[because]}.`
		: `Skipped ${times} times, the latest ${latest}, because ${STILL[because]}.`;
}

export const asSentence = (words: string) => (/[.!?…]$/.test(words) ? words : `${words}.`);

export function lastRunInWords({ last, zone, going, waits }: ScheduleView, now: number): string {
	if (!last) return "None yet";
	const at = capitalised(momentInWords(last.due, zone, now));
	if (waits) return `${at}, waiting to start`;
	if (going || !last.outcome) return `${at}, still going`;
	if (last.outcome === "completed") return `${at}, finished`;
	if (last.outcome === "stopped") return `${at}, stopped`;
	return last.problem ? `${at}, failed. ${asSentence(last.problem)}` : `${at}, failed`;
}

export type ScheduleNews = {
	kind: "running" | "waiting" | "skipped" | "paused" | "failed";
	words: string;
};

export function scheduleNews(schedule: ScheduleView, now: number): ScheduleNews[] {
	const { going, last, paused, zone } = schedule;
	const news: ScheduleNews[] = [];
	const skipped = skippedInWords(schedule, now);
	if (hasBegunRun(schedule)) news.push({ kind: "running", words: "Running now" });
	else if (going) news.push({ kind: "waiting", words: "Waiting to start" });
	if (paused?.by === "failures") {
		const why = paused.problem ? ` ${asSentence(paused.problem)}` : "";
		news.push({
			kind: "failed",
			words: `Paused after ${FAILURES_SPELLED} failed runs in a row.${why}`,
		});
	} else if (paused) {
		news.push({
			kind: "paused",
			words: isPastItsTime(schedule, now)
				? "Paused, and its time has passed"
				: `Paused since ${momentInWords(paused.at, zone, now)}`,
		});
	} else if (!going && last?.outcome === "failed") {
		const why = last.problem ? ` ${asSentence(last.problem)}` : "";
		news.push({
			kind: "failed",
			words: `The last run failed, ${momentInWords(last.due, zone, now)}.${why}`,
		});
	}
	if (skipped) news.push({ kind: "skipped", words: skipped });
	return news;
}

export function placeOfSkips(
	schedules: readonly ScheduleView[],
	turns: readonly {
		key: string;
		at: string;
		schedule?: { id: string };
		reportsOnSchedule?: { id: string };
	}[],
): { schedule: ScheduleView; after: string; isNewest: boolean }[] {
	return schedules.flatMap((schedule) => {
		const due = Date.parse(schedule.last?.skipped?.due ?? "");
		const isBefore = ({ at }: { at: string }) => Date.parse(at) <= due;
		const after = turns.filter(isBefore).at(-1)?.key;
		if (after === undefined) return [];
		const newest = turns
			.filter((turn) => (turn.schedule ?? turn.reportsOnSchedule)?.id === schedule.id)
			.at(-1);
		return [{ schedule, after, isNewest: !newest || isBefore(newest) }];
	});
}

export function newestRuns(
	turns: readonly {
		key: string;
		schedule?: { id: string };
		reportsOnSchedule?: { id: string };
	}[],
): Set<string> {
	const newest = new Map<string, string>();
	for (const { key, schedule, reportsOnSchedule } of turns) {
		const id = (schedule ?? reportsOnSchedule)?.id;
		if (id) newest.set(id, key);
	}
	return new Set(newest.values());
}

export function newestPaused(
	schedules: readonly ScheduleView[],
	turns: Parameters<typeof placeOfSkips>[1],
): string | undefined {
	const newest = newestRuns(turns);
	const skips = placeOfSkips(schedules, turns).filter(({ isNewest }) => isNewest);
	return turns
		.flatMap(({ key, schedule, reportsOnSchedule }) => [
			...(newest.has(key) ? [(schedule ?? reportsOnSchedule)?.id] : []),
			...skips.filter(({ after }) => after === key).map((each) => each.schedule.id),
		])
		.filter((id) => schedules.some((each) => each.id === id && each.paused))
		.at(-1);
}
