import type { Schedule, ScheduledRun } from "./bot-rpc.ts";
import type { TransactionalKv } from "./timeline.ts";

export const MAX_SCHEDULES = 20;
export const SCHEDULED_WORK_LENGTH = 2_000;

const RECORD = "schedule:";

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

	orderedBy(operation: string): Schedule | undefined {
		return this.all().find((schedule) => schedule.operation === operation);
	}

	active(): string[] {
		return this.all().flatMap(({ id, next }) => (next === null ? [] : [id]));
	}

	keep(schedule: Schedule): void {
		this.#storage.kv.put<Schedule>(RECORD + schedule.id, schedule);
	}

	forget(id: string): void {
		this.#storage.kv.delete(RECORD + id);
	}

	takeDueRun(
		id: string,
		now: number,
		handOver: (run: ScheduledRun) => void,
	): ScheduledRun | undefined {
		return this.#storage.transactionSync(() => {
			const schedule = this.get(id);
			if (!schedule?.next || Date.parse(schedule.next) > now) return undefined;
			const { what, asked, zone, next: due, read, appsRead } = schedule;
			const run: ScheduledRun = {
				id: `${id}-${Date.parse(due)}`,
				schedule: id,
				what,
				asked,
				zone,
				due,
				...(read && { read }),
				...(appsRead && { appsRead }),
			};
			this.keep({ ...schedule, next: null, last: { turn: run.id, due } });
			handOver(run);
			return run;
		});
	}
}
