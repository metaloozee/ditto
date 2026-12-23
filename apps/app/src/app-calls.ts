import type { AppAccess } from "./app-access.ts";
import { isReadOnly } from "./app-actions.ts";
import { partOf } from "./app-results.ts";
import type {
	AppCallRecord,
	AppFailure,
	AppOrder,
	AppRead,
	AppRefusal,
	FoundActions,
	UsableApp,
} from "./app-rpc.ts";
import type { CredentialsRpc } from "./credentials-rpc.ts";

type Refused = Extract<AppRefusal, { refused: unknown }>;

interface Surroundings {
	access: AppAccess;
	barred: (bot: string, turn: string) => { refused: "not-a-member" | "cancelled" } | undefined;
	credentials: () => Pick<
		CredentialsRpc,
		"connectedApps" | "findAppActions" | "appAction" | "openAppSession" | "sendAppCall"
	>;
}

const ACTION = /^[A-Z][A-Z0-9_]{0,199}$/;
const QUERY_LENGTH = 200;
const MAX_TRIES = 3;
const FIRST_WAIT_MS = 1_000;
const LONGEST_WAIT_MS = 20_000;
const LASTING = new Set(["limited", "unavailable", "used-up", "stale-session"]);

function waitBeforeNextTry({ failed, waitMs }: AppFailure, tries: number): number | undefined {
	if (failed === "stale-session") return tries === 1 ? 0 : undefined;
	if (!["limited", "unavailable"].includes(failed) || tries >= MAX_TRIES) return undefined;
	const wait = waitMs ?? FIRST_WAIT_MS * 2 ** (tries - 1);
	return wait <= LONGEST_WAIT_MS ? wait : undefined;
}

export class AppCalls {
	readonly #kv: SyncKvStorage;
	readonly #around: Surroundings;
	readonly #long = new Map<string, { call: string; whole: string }>();

	constructor(kv: SyncKvStorage, around: Surroundings) {
		this.#kv = kv;
		this.#around = around;
	}

	async usable(bot: string): Promise<UsableApp[]> {
		if (this.#around.access.switchedOn(bot).length === 0) return [];
		const connected = await this.#around.credentials().connectedApps();
		const on = this.#around.access.switchedOn(bot);
		return connected
			.filter(({ id }) => on.includes(id))
			.map(({ id, app, who }) => ({
				handle: this.#lastingHandle(app.id, id),
				connection: id,
				app: { id: app.id, name: app.name, logo: app.logo },
				...(who && { who }),
			}));
	}

	#lastingHandle(app: string, connection: string): string {
		const key = `appHandles:${app}`;
		const named = this.#kv.get<string[]>(key) ?? [];
		const isNew = !named.includes(connection);
		if (isNew) this.#kv.put(key, [...named, connection]);
		const at = isNew ? named.length : named.indexOf(connection);
		return at === 0 ? app : `${app}:${at + 1}`;
	}

	async find(
		bot: string,
		turn: string,
		app: string,
		query: string,
	): Promise<FoundActions | AppRefusal> {
		const connection = await this.#named(bot, app);
		if (!connection) return this.#around.barred(bot, turn) ?? { refused: "no-such-app" };
		const { access } = this.#around;
		const why = () =>
			this.#around.barred(bot, turn) ??
			(access.switchedOn(bot).includes(connection) ? undefined : { refused: "off" as const });
		const found = await this.#persisting(why, () =>
			this.#around.credentials().findAppActions(connection, query.slice(0, QUERY_LENGTH)),
		);
		if (!("actions" in found)) return found;
		const repositories = access.chosen(bot, connection);
		return {
			actions: found.actions
				.filter((action) => access.offers(bot, connection, action))
				.map((action) => ({
					slug: action.slug,
					description: action.description || action.name,
					reads: isReadOnly(action),
					parameters: action.parameters,
				})),
			...(repositories && { repositories }),
		};
	}

	async run(bot: string, turn: string, order: AppOrder): Promise<AppRead | AppRefusal> {
		const { action: slug, args, from } = order;
		const connection = await this.#named(bot, order.app);
		if (!connection) return this.#around.barred(bot, turn) ?? { refused: "no-such-app" };
		if (!ACTION.test(slug)) return { failed: "no-such-action" };
		const { access, credentials } = this.#around;
		const catalogued = await this.#persisting(
			() => this.#around.barred(bot, turn),
			() => credentials().appAction(connection, slug),
		);
		if (!("action" in catalogued)) return catalogued;
		const { action } = catalogued;

		const check = () =>
			this.#around.barred(bot, turn) ?? access.check(bot, connection, action, args);
		const why = (): Refused | undefined => {
			const checked = check();
			return "refused" in checked ? checked : undefined;
		};
		const checked = check();
		if ("refused" in checked) return checked;
		if (checked.may === "list-chosen") return { repositories: checked.repositories };
		if (!isReadOnly(action)) return { refused: "change" };

		const call = JSON.stringify([turn, connection, slug, args]);
		const long = this.#long.get(bot);
		if (from !== undefined && long?.call === call) return { part: partOf(long.whole, from) };
		this.#long.delete(bot);

		const answer = await this.#persisting(why, async () => {
			const unopened = await credentials().openAppSession(connection, bot);
			if (unopened) return unopened;
			const refused = why();
			if (refused) return refused;
			const ended = this.#record({ bot, app: action.app, connection, action: slug });
			const sent = await credentials().sendAppCall(connection, bot, slug, args);
			ended(why() ? "discarded" : "failed" in sent ? sent.failed : "answered");
			return sent;
		});
		if (!("result" in answer)) return answer;
		if (answer.result === null) return { nothing: true };
		const part = partOf(answer.result, from);
		if (part.next !== undefined) this.#long.set(bot, { call, whole: answer.result });
		return { part };
	}

	async #named(bot: string, asked: string): Promise<string | undefined> {
		const usable = await this.usable(bot);
		return usable.find(({ handle }) => handle.toLowerCase() === asked.trim().toLowerCase())
			?.connection;
	}

	async #persisting<T extends object>(
		why: () => Refused | undefined,
		ask: () => Promise<T | AppFailure | Refused>,
	): Promise<T | AppRefusal> {
		for (let tries = 1; ; tries += 1) {
			const before = why();
			if (before) return before;
			const answer = await ask().catch((error: unknown): AppFailure => {
				console.error("An app call didn't reach Credentials:", error);
				return { failed: "unavailable" };
			});
			const after = why();
			if (after) return after;
			if (!("failed" in answer)) return answer;
			const wait = waitBeforeNextTry(answer, tries);
			if (wait === undefined) {
				return { ...answer, tries, ...(LASTING.has(answer.failed) && { ends: true }) };
			}
			await new Promise((resolve) => setTimeout(resolve, wait));
		}
	}

	#record(sent: Pick<AppCallRecord, "bot" | "app" | "connection" | "action">) {
		const at = new Date().toISOString();
		const key = `appCall:${at}:${crypto.randomUUID()}`;
		const record: AppCallRecord = { ...sent, at, outcome: "sent" };
		this.#kv.put(key, record);
		return (outcome: AppCallRecord["outcome"]) =>
			this.#kv.put<AppCallRecord>(key, {
				...record,
				outcome,
				endedAt: new Date().toISOString(),
			});
	}
}
