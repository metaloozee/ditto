import { readAnswer, readChange, shaped } from "./app-results.ts";
import type { AppFailure, CatalogueAction, ChangeAnswer } from "./app-rpc.ts";
import { type AccountOwnership, AnswerTooLarge, type Composio, ComposioFault } from "./composio.ts";

interface Reached {
	composio: Composio;
	account: AccountOwnership;
}

interface StoredSession {
	id: string;
	accountId: string;
}

const sessionKey = (connection: string, bot: string, change?: string) =>
	`app-session:${connection}:${bot}${change ? `:${change}` : ""}`;

const REFUSED_BEFORE_SENDING = [400, 401, 402, 403, 404, 422, 429];

const CATALOGUE_KEPT_MS = 10 * 60_000;

const REFUSED_BY_SESSION =
	/^ToolRouterV2_(ToolNotInEnabledList|ToolTagNotAllowed|ToolkitNotAllowed|InvalidConnectedAccountIds|\w*Disabled\w*)$/;

const isStale = ({ status, refusal }: ComposioFault) =>
	status === 404 || REFUSED_BY_SESSION.test(refusal.slug ?? "");

const isDown = (status: number | undefined) =>
	status === undefined || status === 408 || status >= 500;

export class AppSessions {
	readonly #kv: SyncKvStorage;
	readonly #reach: (connection: string) => Reached | AppFailure;
	readonly #opening = new Map<string, Promise<AppFailure | null>>();
	readonly #catalogue = new Map<string, { action: CatalogueAction; until: number }>();

	constructor(kv: SyncKvStorage, reach: (connection: string) => Reached | AppFailure) {
		this.#kv = kv;
		this.#reach = reach;
	}

	async find(
		connection: string,
		query: string,
	): Promise<{ actions: CatalogueAction[] } | AppFailure> {
		return this.#with(connection, async ({ composio, account }) => {
			const found = await composio.actions(account.toolkit, query);
			const actions = found.filter(({ app }) => app === account.toolkit);
			for (const action of actions) this.#keep(action);
			return { actions };
		});
	}

	async action(
		connection: string,
		slug: string,
	): Promise<{ action: CatalogueAction } | AppFailure> {
		return this.#with(connection, async ({ composio, account }) => {
			const kept = this.#catalogue.get(slug);
			const action = kept && kept.until > Date.now() ? kept.action : await composio.action(slug);
			if (action?.app !== account.toolkit) return { failed: "no-such-action" };
			this.#keep(action);
			return { action };
		});
	}

	open(connection: string, bot: string, change?: string): Promise<AppFailure | null> {
		const key = sessionKey(connection, bot, change);
		const opening =
			this.#opening.get(key) ??
			this.#open(connection, bot, change).finally(() => this.#opening.delete(key));
		this.#opening.set(key, opening);
		return opening;
	}

	async #open(connection: string, bot: string, change?: string): Promise<AppFailure | null> {
		const opened = await this.#with<{ ready: true }>(connection, async ({ composio, account }) => {
			if (this.#session(connection, bot, account, change)) return { ready: true };
			const id = await composio.createSession(account, change);
			if ("failed" in this.#reach(connection)) return { failed: "not-connected" };
			const { accountId } = account;
			this.#kv.put<StoredSession>(sessionKey(connection, bot, change), { id, accountId });
			return { ready: true };
		});
		return "failed" in opened ? opened : null;
	}

	forget(connection: string): void {
		const held = [...this.#kv.list({ prefix: sessionKey(connection, "") })].map(([key]) => key);
		for (const key of held) this.#kv.delete(key);
	}

	async send(
		connection: string,
		bot: string,
		slug: string,
		args: Record<string, unknown>,
	): Promise<{ result: string | null } | AppFailure> {
		return this.#with(connection, async ({ composio, account }) => {
			const session = this.#session(connection, bot, account);
			if (!session) return { failed: "stale-session" };
			try {
				const read = readAnswer(await composio.execute(session.id, slug, args));
				return "failed" in read ? read : { result: shaped(account.toolkit, read.data) };
			} catch (error) {
				if (!(error instanceof ComposioFault)) throw error;
				if (!isStale(error)) throw error;
				this.#kv.delete(sessionKey(connection, bot));
				return { failed: "stale-session" };
			}
		});
	}

	async change(
		connection: string,
		bot: string,
		slug: string,
		args: Record<string, unknown>,
	): Promise<ChangeAnswer> {
		const reached = this.#reach(connection);
		if ("failed" in reached) return { refused: reached };
		const { composio, account } = reached;
		const session = this.#session(connection, bot, account, slug);
		if (!session) return { refused: { failed: "stale-session" } };
		this.#kv.delete(sessionKey(connection, bot, slug));
		try {
			return readChange(account.toolkit, await composio.execute(session.id, slug, args));
		} catch (error) {
			if (!(error instanceof ComposioFault)) throw error;
			console.error(error.message);
			if (!REFUSED_BEFORE_SENDING.includes(error.status ?? 0)) return { lost: true };
			if (isStale(error)) return { refused: { failed: "stale-session" } };
			return { refused: await this.#read(error, reached) };
		}
	}

	#session(
		connection: string,
		bot: string,
		{ accountId }: AccountOwnership,
		change?: string,
	): StoredSession | undefined {
		const session = this.#kv.get<StoredSession>(sessionKey(connection, bot, change));
		return session?.accountId === accountId ? session : undefined;
	}

	#keep(action: CatalogueAction): void {
		this.#catalogue.set(action.slug, { action, until: Date.now() + CATALOGUE_KEPT_MS });
	}

	async #with<T extends object>(
		connection: string,
		ask: (reached: Reached) => Promise<T | AppFailure>,
	): Promise<T | AppFailure> {
		const reached = this.#reach(connection);
		if ("failed" in reached) return reached;
		let answer: T | AppFailure;
		try {
			answer = await ask(reached);
		} catch (error) {
			if (!(error instanceof ComposioFault)) throw error;
			console.error(error.message);
			answer = await this.#read(error, reached);
		}
		const still = this.#reach(connection);
		return "failed" in still ? still : answer;
	}

	async #read(fault: ComposioFault, { composio, account }: Reached): Promise<AppFailure> {
		const { status, refusal } = fault;
		if (fault instanceof AnswerTooLarge) return { failed: "too-large" };
		if (isDown(status)) return { failed: "unavailable" };
		if (status === 429) return { failed: "limited", waitMs: refusal.waitMs };
		if (status === 402) return { failed: "used-up" };
		const owned = await composio.ownedAccount(account).catch(() => "unread" as const);
		if (owned === "unread") return { failed: "unclassified" };
		if (!owned?.usable) return { failed: "access-lost" };
		if (status === 403) return { failed: "no-permission" };
		if (status === 400 || status === 422) {
			return { failed: "bad-arguments", detail: refusal.unloggable };
		}
		return { failed: "unclassified" };
	}
}
