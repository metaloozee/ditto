import type { TransactionalKv } from "./timeline.ts";

const RECORD = "workThread:";

interface WorkThread {
	bot: string;
}

export class WorkThreads {
	readonly #kv: SyncKvStorage;

	constructor({ kv }: Pick<TransactionalKv, "kv">) {
		this.#kv = kv;
	}

	add(id: string, bot: string): void {
		this.#kv.put<WorkThread>(RECORD + id, { bot });
	}

	botOf(id: string): string | undefined {
		return this.#kv.get<WorkThread>(RECORD + id)?.bot;
	}

	of(bot: string): string[] {
		return [...this.#kv.list<WorkThread>({ prefix: RECORD })].flatMap(([key, thread]) =>
			thread.bot === bot ? [key.slice(RECORD.length)] : [],
		);
	}

	forgetAllOf(bot: string): string[] {
		const ids = this.of(bot);
		for (const id of ids) this.#kv.delete(RECORD + id);
		return ids;
	}
}
