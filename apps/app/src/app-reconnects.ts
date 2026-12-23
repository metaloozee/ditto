import type { ConnectedApp } from "./lib/apps.ts";
import type { Tasks } from "./tasks.ts";
import type { ReconnectAnswered, ReconnectRequest } from "./workspace-rpc.ts";

const PREFIX = "reconnect:";
const TELL = "tellReconnect:";

export class AppReconnects {
	readonly #storage: DurableObjectStorage;
	readonly #kv: SyncKvStorage;
	readonly #tasks: Tasks;

	constructor(storage: DurableObjectStorage, tasks: Tasks) {
		this.#storage = storage;
		this.#kv = storage.kv;
		this.#tasks = tasks;
	}

	all(): ReconnectRequest[] {
		return [...this.#kv.list<ReconnectRequest>({ prefix: PREFIX })]
			.map(([, request]) => request)
			.sort((a, b) => a.askedAt.localeCompare(b.askedAt));
	}

	get(id: string): ReconnectRequest | undefined {
		return this.#kv.get<ReconnectRequest>(PREFIX + id);
	}

	waiting(): ReconnectRequest[] {
		return this.all().filter(({ status }) => status === "waiting");
	}

	untold(): ReconnectRequest[] {
		return [...this.#kv.list<ReconnectRequest>({ prefix: TELL })].map(([, request]) => request);
	}

	told({ id }: ReconnectRequest): void {
		this.#kv.delete(TELL + id);
	}

	ask(
		bot: string,
		turn: string,
		{ id: connection, app, who }: ConnectedApp,
	): ReconnectRequest | "declined" {
		const asked = this.all().filter(
			(each) => each.bot === bot && each.turn === turn && each.connection === connection,
		);
		if (asked.some(({ status }) => status === "declined")) return "declined";
		const request: ReconnectRequest = asked.find(({ status }) => status === "waiting") ?? {
			id: `reconnect-${crypto.randomUUID()}`,
			bot,
			turn,
			connection,
			app,
			...(who && { who }),
			status: "waiting",
			askedAt: new Date().toISOString(),
		};
		this.#storage.transactionSync(() => {
			this.#kv.put(PREFIX + request.id, request);
			const delegated = this.#tasks.ofTurn(bot, turn);
			if (delegated) {
				this.#tasks.waitOnOwner(delegated.id, turn, {
					kind: "reconnect",
					id: request.id,
					app: app.name,
				});
			}
		});
		return request;
	}

	settle(requests: readonly ReconnectRequest[], answer: ReconnectAnswered): void {
		const answeredAt = new Date().toISOString();
		this.#storage.transactionSync(() => {
			for (const request of requests) {
				const settled: ReconnectRequest = { ...request, ...answer, answeredAt };
				this.#kv.put(PREFIX + request.id, settled);
				this.#kv.put(TELL + request.id, settled);
				const delegated = this.#tasks.ofTurn(request.bot, request.turn);
				const { waitsFor } = delegated ?? {};
				if (delegated && waitsFor?.kind === "reconnect" && waitsFor.id === request.id) {
					this.#tasks.move(delegated.id, "running");
				}
			}
		});
	}

	drop(isGone: (request: ReconnectRequest) => boolean): void {
		for (const { id } of this.all().filter(isGone)) {
			this.#kv.delete(PREFIX + id);
			this.#kv.delete(TELL + id);
		}
	}
}
