import type { Tasks, Watched } from "./tasks.ts";
import type { TransactionalKv } from "./timeline.ts";
import type { CommandEnd } from "./workspace-rpc.ts";

const WAIT = "commandWait:";

export interface CommandWait {
	id: string;
	bot: string;
	turn: string;
	job: string;
	end?: CommandEnd;
}

export type OwedCommandEnd = CommandWait & { end: CommandEnd };

const hasEnded = (wait: CommandWait): wait is OwedCommandEnd => wait.end !== undefined;

export class CommandWaits {
	readonly #storage: TransactionalKv;
	readonly #tasks: Pick<Tasks, "started" | "isCancelled">;

	constructor(storage: TransactionalKv, tasks: Pick<Tasks, "started" | "isCancelled">) {
		this.#storage = storage;
		this.#tasks = tasks;
	}

	#all(): CommandWait[] {
		return [...this.#storage.kv.list<CommandWait>({ prefix: WAIT })].map(([, wait]) => wait);
	}

	begin(wait: CommandWait): boolean {
		if (this.#tasks.isCancelled(wait.bot, wait.turn)) return false;
		if (this.#storage.kv.get(WAIT + wait.id)) return true;
		this.#storage.transactionSync(() => {
			this.#tasks.started(wait.bot, wait.turn);
			this.#storage.kv.put(WAIT + wait.id, wait);
		});
		return true;
	}

	running(): CommandWait[] {
		return this.#all().filter(
			(wait) => !hasEnded(wait) && !this.#tasks.isCancelled(wait.bot, wait.turn),
		);
	}

	owed(): OwedCommandEnd[] {
		return this.#all().filter(hasEnded);
	}

	settle(job: string, end: CommandEnd): void {
		this.#storage.transactionSync(() => {
			for (const wait of this.running()) {
				if (wait.job === job) this.#storage.kv.put(WAIT + wait.id, { ...wait, end });
			}
		});
	}

	told(id: string): void {
		this.#storage.kv.delete(WAIT + id);
	}

	drop(isOver: (wait: CommandWait) => boolean): void {
		for (const wait of this.#all()) if (isOver(wait)) this.told(wait.id);
	}

	keepsMoving({ bot, turn }: Pick<Watched, "bot" | "turn">): boolean {
		return this.#all().some((wait) => wait.bot === bot && wait.turn === turn);
	}
}
