import type {
	EditRefusal,
	RunEnd,
	Schedule,
	ScheduledRun,
	ScheduleEdit,
	ScheduleTime,
	ScheduleView,
	StillGoing,
} from "./bot-rpc.ts";
import {
	nextRun,
	orderFor,
	readRule,
	ruleInWords,
	SCHEDULED_WORK_LENGTH,
} from "./lib/schedule-rules.ts";
import { instantAt, timeIn, timeZoneNamed } from "./lib/schedule-times.ts";
import type { TransactionalKv } from "./timeline.ts";

export const MAX_SCHEDULES = 20;
export const FAILURES_BEFORE_PAUSE = 3;

const RECORD = "schedule:";

const isGoing = ({ last }: Schedule) => last !== undefined && !last.outcome;

const isListed = (schedule: Schedule) =>
	schedule.next !== null || schedule.paused !== undefined || isGoing(schedule);

export function viewOf(schedule: Schedule, { isWaiting = false } = {}): ScheduleView {
	const { id, what, asked, zone, when, next, lastPlanned, last, paused, createdAt } = schedule;
	return {
		id,
		what,
		asked,
		zone,
		when,
		...(when.kind === "repeats" && { rule: ruleInWords(when.rule) }),
		next,
		...(lastPlanned && { lastPlanned }),
		...(last && { last }),
		going: isGoing(schedule),
		...(isWaiting && { waits: true }),
		...(paused && { paused }),
		createdAt,
	};
}

export function runOf(
	schedule: Schedule,
	{ id, due, startedNow }: Pick<ScheduledRun, "id" | "due" | "startedNow">,
): ScheduledRun {
	const { what, asked, timeTheySet, zone, when, read, appsRead } = schedule;
	return {
		id,
		schedule: schedule.id,
		what,
		asked,
		...(timeTheySet && { timeTheySet }),
		zone,
		due,
		...(when.kind === "repeats" && { rule: ruleInWords(when.rule) }),
		...(startedNow && { startedNow }),
		...(read && { read }),
		...(appsRead && { appsRead }),
	};
}

export function firstRunAfter(
	{ when, zone, lastPlanned }: Pick<Schedule, "when" | "zone" | "lastPlanned">,
	now: number,
): number | undefined {
	if (when.kind === "once") {
		const at = instantAt(when.at, zone)?.getTime();
		return at !== undefined && at > now ? at : undefined;
	}
	const last = lastPlanned === undefined ? undefined : Date.parse(lastPlanned);
	return nextRun(when.rule, zone, { after: now, last }).getTime();
}

function readTime(sent: ScheduleTime, zone: string): { when: ScheduleTime } | EditRefusal {
	if (sent.kind === "once") return instantAt(sent.at, zone) ? { when: sent } : "time";
	const read = readRule(orderFor(sent.rule));
	if ("refused" in read) return read.isTooOften ? "often" : "rule";
	return { when: { kind: "repeats", rule: read.rule } };
}

const timeInWords = (when: ScheduleTime, zone: string) =>
	when.kind === "repeats"
		? `${ruleInWords(when.rule)} (${zone})`
		: `once, on ${timeIn(zone, instantAt(when.at, zone) ?? when.at)}`;

export function withEdit(
	schedule: Schedule,
	sent: ScheduleEdit,
	now: number,
	{ isWaiting = false } = {},
): { edited: Schedule; callsOffWaitingRun?: true } | { refused: EditRefusal } {
	const isOut = schedule.next === null && !schedule.paused;
	if (isOut && !isWaiting) return { refused: "over" };
	const what = sent.what.trim();
	if (!what || what.length > SCHEDULED_WORK_LENGTH) return { refused: "words" };
	const zone = timeZoneNamed(sent.zone);
	if (!zone) return { refused: "zone" };
	const read = readTime(sent.when, zone);
	if (typeof read === "string") return { refused: read };
	const { when } = read;
	const isSameTime =
		zone === schedule.zone && JSON.stringify(when) === JSON.stringify(schedule.when);
	const isDueAsBefore = isSameTime && (schedule.next !== null || isOut);
	const next = isDueAsBefore
		? schedule.next
		: (firstRunAfter({ ...schedule, when, zone }, now) ?? null);
	if (next === null && !isDueAsBefore) return { refused: "passed" };
	if (what === schedule.what && isSameTime) return { edited: schedule };
	const { read: siteRead, appsRead, paused, failures, last, ...rest } = schedule;
	const isNewWork = what !== schedule.what;
	const staysPaused = paused && firstRunAfter(schedule, now) !== undefined;
	const callsOffWaitingRun = isOut && !isSameTime;
	return {
		...(callsOffWaitingRun && { callsOffWaitingRun }),
		edited: {
			...rest,
			...(last && { last: callsOffWaitingRun ? { ...last, outcome: "stopped" } : last }),
			...(isNewWork
				? { what, asked: what }
				: { ...(siteRead && { read: siteRead }), ...(appsRead && { appsRead }) }),
			timeTheySet: timeInWords(when, zone),
			zone,
			when,
			next: staysPaused || next === null ? null : new Date(next).toISOString(),
			...(staysPaused && { paused }),
			...(failures !== undefined && (staysPaused || !paused) && { failures }),
		},
	};
}

export class Schedules {
	readonly #storage: TransactionalKv;

	constructor(storage: TransactionalKv) {
		this.#storage = storage;
	}

	all(): Schedule[] {
		return [...this.#storage.kv.list<Schedule>({ prefix: RECORD })]
			.map(([, schedule]) => schedule)
			.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	}

	get(id: string): Schedule | undefined {
		return this.#storage.kv.get<Schedule>(RECORD + id);
	}

	listed(): Schedule[] {
		return this.all().filter(isListed);
	}

	getListed(id: string): Schedule | undefined {
		const schedule = this.get(id);
		return schedule && isListed(schedule) ? schedule : undefined;
	}

	orderedBy(operation: string): Schedule | undefined {
		return this.all().find((schedule) => schedule.operation === operation);
	}

	holding(): string[] {
		return this.all().flatMap(({ id, next, paused }) => (next !== null || paused ? [id] : []));
	}

	unsettled(): Schedule[] {
		return this.all().filter(isGoing);
	}

	keep(schedule: Schedule): void {
		this.#storage.kv.put<Schedule>(RECORD + schedule.id, schedule);
	}

	forget(id: string): void {
		this.#storage.kv.delete(RECORD + id);
	}

	#dueBy(id: string, now: number): { schedule: Schedule; due: string } | undefined {
		const schedule = this.get(id);
		if (!schedule?.next || schedule.paused || Date.parse(schedule.next) > now) return undefined;
		return { schedule, due: schedule.next };
	}

	#nextAfter({ when, zone }: Schedule, due: string, now: number): string | null {
		if (when.kind === "once") return null;
		const last = Date.parse(due);
		return nextRun(when.rule, zone, { after: Math.max(now, last), last }).toISOString();
	}

	takeDueRun(
		id: string,
		now: number,
		handOver: (run: ScheduledRun) => void,
	): ScheduledRun | undefined {
		return this.#storage.transactionSync(() => {
			const found = this.#dueBy(id, now);
			if (!found) return undefined;
			const { schedule, due } = found;
			const run = runOf(schedule, { id: `${id}-${Date.parse(due)}`, due });
			const next = this.#nextAfter(schedule, due, now);
			this.keep({ ...schedule, next, lastPlanned: due, last: { turn: run.id, due } });
			handOver(run);
			return run;
		});
	}

	takeRunNow(
		id: string,
		now: number,
		handOver: (run: ScheduledRun) => void,
	): ScheduledRun | undefined {
		return this.#storage.transactionSync(() => {
			const schedule = this.get(id);
			if (!schedule || isGoing(schedule)) return undefined;
			const run = runOf(schedule, {
				id: `${id}-now-${crypto.randomUUID()}`,
				due: new Date(now).toISOString(),
				startedNow: true,
			});
			this.keep({ ...schedule, last: { turn: run.id, due: run.due, startedNow: true } });
			handOver(run);
			return run;
		});
	}

	skipDueRun(id: string, now: number, because: StillGoing): boolean {
		return this.#storage.transactionSync(() => {
			const found = this.#dueBy(id, now);
			if (!found) return false;
			const { schedule, due } = found;
			if (schedule.when.kind === "once") return false;
			const { last } = schedule;
			const skipped = { due, because, times: (last?.skipped?.times ?? 0) + 1 };
			const next = this.#nextAfter(schedule, due, now);
			this.keep({ ...schedule, next, ...(last && { last: { ...last, skipped } }) });
			return true;
		});
	}

	settle(
		id: string,
		turn: string,
		{ outcome, problem }: RunEnd,
		at: string,
		tellPaused: (paused: Schedule) => void,
	): void {
		this.#storage.transactionSync(() => {
			const schedule = this.get(id);
			if (schedule?.last?.turn !== turn || schedule.last.outcome) return;
			const before = schedule.failures ?? 0;
			const isPlanned = !schedule.last.startedNow;
			const failures = isPlanned
				? { completed: 0, failed: before + 1, stopped: before }[outcome]
				: before;
			const why = outcome === "failed" && problem ? { problem } : {};
			const settled: Schedule = {
				...schedule,
				last: { ...schedule.last, outcome, ...why },
				failures,
			};
			const pauses =
				isPlanned &&
				outcome === "failed" &&
				failures >= FAILURES_BEFORE_PAUSE &&
				settled.next !== null &&
				!settled.paused;
			if (!pauses) return this.keep(settled);
			const paused: Schedule = {
				...settled,
				next: null,
				paused: { by: "failures", at, ...why },
			};
			this.keep(paused);
			tellPaused(paused);
		});
	}
}
