import type { RunEnd, Schedule, ScheduledRun, ScheduleView, StillGoing } from "./bot-rpc.ts";
import { nextRun, ruleInWords } from "./lib/schedule-rules.ts";
import type { TransactionalKv } from "./timeline.ts";

export const MAX_SCHEDULES = 20;
export const SCHEDULED_WORK_LENGTH = 2_000;
export const FAILURES_BEFORE_PAUSE = 3;

const RECORD = "schedule:";

const isGoing = ({ last }: Schedule) => last !== undefined && !last.outcome;

const isListed = (schedule: Schedule) =>
	schedule.next !== null || schedule.paused !== undefined || isGoing(schedule);

export function viewOf(schedule: Schedule): ScheduleView {
	const { id, what, asked, zone, when, next, last, paused, createdAt } = schedule;
	return {
		id,
		what,
		asked,
		zone,
		when,
		...(when.kind === "repeats" && { rule: ruleInWords(when.rule) }),
		next,
		...(last && { last }),
		going: isGoing(schedule),
		...(paused && { paused }),
		createdAt,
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
			const { what, asked, zone, when, read, appsRead } = schedule;
			const run: ScheduledRun = {
				id: `${id}-${Date.parse(due)}`,
				schedule: id,
				what,
				asked,
				zone,
				due,
				...(when.kind === "repeats" && { rule: ruleInWords(when.rule) }),
				...(read && { read }),
				...(appsRead && { appsRead }),
			};
			const next = this.#nextAfter(schedule, due, now);
			this.keep({ ...schedule, next, last: { turn: run.id, due } });
			handOver(run);
			return run;
		});
	}

	skipDueRun(id: string, now: number, because: StillGoing): boolean {
		return this.#storage.transactionSync(() => {
			const found = this.#dueBy(id, now);
			if (!found) return false;
			const { schedule, due } = found;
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
			const failures = { completed: 0, failed: before + 1, stopped: before }[outcome];
			const why = outcome === "failed" && problem ? { problem } : {};
			const settled: Schedule = {
				...schedule,
				last: { ...schedule.last, outcome, ...why },
				failures,
			};
			const pauses =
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
