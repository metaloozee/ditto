import * as z from "zod/mini";

import { isReadOnly } from "./app-actions.ts";
import { readAnswer, readChange, shaped } from "./app-results.ts";
import type { AppFailure, CatalogueAction, ChangeAnswer } from "./app-rpc.ts";
import {
	type AccountOwnership,
	AnswerTooLarge,
	type Composio,
	ComposioFault,
	type Identity,
} from "./composio.ts";

interface Reached {
	composio: Composio;
	account: AccountOwnership & Pick<Identity, "who">;
}

interface Connections {
	reach(connection: string): Reached | AppFailure;
	foundAccess(connection: string, accountId: string, isLost: boolean): void;
}

interface StoredSession {
	id: string;
	accountId: string;
}

const sessionKey = (connection: string, bot: string, change?: string) =>
	`app-session:${connection}:${bot}${change ? `:${change}` : ""}`;

const REFUSED_BEFORE_SENDING = [400, 401, 402, 403, 404, 422, 429];

const identifiedSchema = z.object({ id: z.number() });

const CATALOGUE_KEPT_MS = 10 * 60_000;

const REFUSED_BY_SESSION =
	/^ToolRouterV2_(ToolNotInEnabledList|ToolTagNotAllowed|ToolkitNotAllowed|InvalidConnectedAccountIds|\w*Disabled\w*)$/;

const isStale = ({ status, refusal }: ComposioFault) =>
	status === 404 || REFUSED_BY_SESSION.test(refusal.slug ?? "");

const isDown = (status: number | undefined) =>
	status === undefined || status === 408 || status >= 500;

const SAYS_NOTHING_OF_ACCESS = new Set(["limited", "unavailable", "access-lost"]);

async function accessTo({ composio, account }: Reached): Promise<"usable" | "lost" | "unread"> {
	try {
		return (await composio.ownedAccount(account))?.usable ? "usable" : "lost";
	} catch (error) {
		if (!(error instanceof ComposioFault)) throw error;
		return "unread";
	}
}

async function orAccessLost(failure: AppFailure, reached: Reached): Promise<AppFailure> {
	if (SAYS_NOTHING_OF_ACCESS.has(failure.failed)) return failure;
	return (await accessTo(reached)) === "lost" ? { failed: "access-lost" } : failure;
}

export class AppSessions {
	readonly #kv: SyncKvStorage;
	readonly #connections: Connections;
	readonly #opening = new Map<string, Promise<AppFailure | null>>();
	readonly #catalogue = new Map<string, { action: CatalogueAction; until: number }>();

	constructor(kv: SyncKvStorage, connections: Connections) {
		this.#kv = kv;
		this.#connections = connections;
	}

	#reach(connection: string): Reached | AppFailure {
		return this.#connections.reach(connection);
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
			if (kept && kept.until > Date.now() && isReadOnly(kept.action)) {
				const { action } = kept;
				return action.app === account.toolkit ? { action } : { failed: "no-such-action" };
			}
			const action = await composio.action(slug);
			if (action?.app !== account.toolkit) return { failed: "no-such-action" };
			this.#keep(action);
			return { action };
		});
	}

	async repositoryId(
		connection: string,
		owner: string,
		repo: string,
	): Promise<{ id: number } | AppFailure> {
		return this.#with<{ id: number }>(connection, async (reached) => {
			const read = readAnswer(await reached.composio.repository(reached.account, owner, repo));
			if ("failed" in read) return await orAccessLost(read, reached);
			return identifiedSchema.safeParse(read.data).data ?? { failed: "unclassified" };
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
				if ("failed" in read) return await orAccessLost(read, { composio, account });
				this.#connections.foundAccess(connection, account.accountId, false);
				return { result: shaped(account.toolkit, read.data, account.who) };
			} catch (error) {
				if (!(error instanceof ComposioFault)) throw error;
				if (!isStale(error)) throw error;
				this.#kv.delete(sessionKey(connection, bot));
				return await orAccessLost({ failed: "stale-session" }, { composio, account });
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
		const answer = await this.#change(reached, connection, bot, slug, args);
		const isLost = "refused" in answer && answer.refused.failed === "access-lost";
		if (isLost || "changed" in answer) {
			this.#connections.foundAccess(connection, reached.account.accountId, isLost);
		}
		return answer;
	}

	async #change(
		reached: Reached,
		connection: string,
		bot: string,
		slug: string,
		args: Record<string, unknown>,
	): Promise<ChangeAnswer> {
		const { composio, account } = reached;
		const session = this.#session(connection, bot, account, slug);
		if (!session) return { refused: { failed: "stale-session" } };
		this.#kv.delete(sessionKey(connection, bot, slug));
		try {
			const answer = readChange(
				account.toolkit,
				await composio.execute(session.id, slug, args),
				account.who,
			);
			return "refused" in answer
				? { refused: await orAccessLost(answer.refused, reached) }
				: answer;
		} catch (error) {
			if (!(error instanceof ComposioFault)) throw error;
			console.error(error.message);
			if (!REFUSED_BEFORE_SENDING.includes(error.status ?? 0)) return { lost: true };
			if (isStale(error)) {
				return { refused: await orAccessLost({ failed: "stale-session" }, reached) };
			}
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
		if ("failed" in still) return still;
		const isReplaced = still.account.accountId !== reached.account.accountId;
		const lostTheOld = "failed" in answer && answer.failed === "access-lost";
		if (lostTheOld) this.#connections.foundAccess(connection, reached.account.accountId, true);
		return isReplaced && lostTheOld ? { failed: "stale-session" } : answer;
	}

	async #read(fault: ComposioFault, reached: Reached): Promise<AppFailure> {
		const { status, refusal } = fault;
		if (fault instanceof AnswerTooLarge) return { failed: "too-large" };
		if (isDown(status)) return { failed: "unavailable" };
		if (status === 429) return { failed: "limited", waitMs: refusal.waitMs };
		if (status === 402) return { failed: "used-up" };
		const access = await accessTo(reached);
		if (access === "unread") return { failed: "unclassified" };
		if (access === "lost") return { failed: "access-lost" };
		if (status === 403) return { failed: "no-permission" };
		if (status === 400 || status === 422) {
			return { failed: "bad-arguments", detail: refusal.unloggable };
		}
		return { failed: "unclassified" };
	}
}
