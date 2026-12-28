import type { TransactionalKv } from "./timeline.ts";

const RECORD = "workThread:";

interface WorkThread {
	bot: string;
	folderOf?: string;
	latest?: string;
}

export interface WorkThreadFolder {
	thread: string;
	task: string;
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

	said(id: string, latest: string): boolean {
		const thread = this.#kv.get<WorkThread>(RECORD + id);
		if (!thread || thread.latest === latest) return false;
		this.#kv.put<WorkThread>(RECORD + id, { ...thread, latest });
		return true;
	}

	latestOf(id: string): string | undefined {
		return this.#kv.get<WorkThread>(RECORD + id)?.latest;
	}

	#all(): [string, WorkThread][] {
		return [...this.#kv.list<WorkThread>({ prefix: RECORD })].map(([key, thread]) => [
			key.slice(RECORD.length),
			thread,
		]);
	}

	of(bot: string): string[] {
		return this.#all().flatMap(([id, thread]) => (thread.bot === bot ? [id] : []));
	}

	keepFolder(id: string, task: string): void {
		const thread = this.#kv.get<WorkThread>(RECORD + id);
		if (thread) this.#kv.put<WorkThread>(RECORD + id, { ...thread, folderOf: task });
	}

	folders(): WorkThreadFolder[] {
		return this.#all().flatMap(([thread, { folderOf }]) =>
			folderOf === undefined ? [] : [{ thread, task: folderOf }],
		);
	}

	folderRemoved(id: string): void {
		const bot = this.botOf(id);
		if (bot !== undefined) this.#kv.put<WorkThread>(RECORD + id, { bot });
	}

	forgetAllOf(bot: string): string[] {
		const ids = this.of(bot);
		for (const id of ids) this.#kv.delete(RECORD + id);
		return ids;
	}
}
