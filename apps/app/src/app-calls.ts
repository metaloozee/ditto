import type { AppAccess } from "./app-access.ts";
import {
	appNamed,
	effectOfChange,
	filledIn,
	isActionName,
	isReadOnly,
	isWithheld,
	refusedForMail,
} from "./app-actions.ts";
import { partOf } from "./app-results.ts";
import type {
	AppCallRecord,
	AppFailure,
	AppOrder,
	AppRead,
	AppRefusal,
	BotApps,
	CatalogueAction,
	FoundActions,
	MissingApp,
	UsableApp,
} from "./app-rpc.ts";
import type { CredentialsRpc } from "./credentials-rpc.ts";
import { argumentsOf, type ConnectedApp } from "./lib/apps.ts";
import { argumentsAsSent } from "./lib/outgoing-mail.ts";
import type { AppChangeAction, Member, ReconnectRequest } from "./workspace-rpc.ts";

type Refused = Extract<AppRefusal, { refused: unknown }>;

interface Surroundings {
	access: AppAccess;
	barred: (bot: string, turn: string) => { refused: "not-a-member" | "cancelled" } | undefined;
	beforeAsking: (bot: string) => Promise<void>;
	askToReconnect: (
		bot: string,
		turn: string,
		connected: ConnectedApp,
	) => ReconnectRequest | "declined";
	credentials: () => Pick<
		CredentialsRpc,
		| "connectedApps"
		| "offeredApps"
		| "findAppActions"
		| "appAction"
		| "appRepositoryId"
		| "openAppSession"
		| "sendAppCall"
	>;
}

export interface ProposedChange {
	proposes: AppChangeAction;
	why: () => Refused | undefined;
}

const CALLED = "appCall:";
const LONGEST_CHANGE = 100_000;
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

const lettersOf = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const isNamed = (asked: string) => {
	const wanted = lettersOf(asked);
	return ({ id, name }: Pick<ConnectedApp["app"], "id" | "name">) =>
		wanted !== "" && [id, name].some((each) => lettersOf(each) === wanted);
};

export class AppCalls {
	readonly #kv: SyncKvStorage;
	readonly #around: Surroundings;
	readonly #long = new Map<string, { call: string; whole: string }>();

	constructor(kv: SyncKvStorage, around: Surroundings) {
		this.#kv = kv;
		this.#around = around;
	}

	async usable(worker: string): Promise<UsableApp[]> {
		if (this.#around.access.switchedOn(worker).length === 0) return [];
		const connected = await this.#around.credentials().connectedApps();
		const bot = this.#around.access.holder(worker);
		if (bot === undefined) return [];
		const on = this.#around.access.switchedOn(bot);
		return connected
			.filter(({ id }) => on.includes(id))
			.map(({ id, app, who }) => {
				const repositories = this.#around.access.chosen(bot, id);
				return {
					handle: this.#lastingHandle(bot, app.id, id),
					connection: id,
					app: { id: app.id, name: app.name, logo: app.logo },
					...(who && { who }),
					...(repositories && { repositories }),
				};
			});
	}

	forgetBot(bot: string): void {
		const named = [...this.#kv.list({ prefix: `appHandles:${bot}:` })].map(([key]) => key);
		const called = [...this.#kv.list<AppCallRecord>({ prefix: CALLED })].flatMap(([key, record]) =>
			record.bot === bot ? [key] : [],
		);
		for (const key of [...named, ...called]) this.#kv.delete(key);
	}

	#lastingHandle(bot: string, app: string, connection: string): string {
		const key = `appHandles:${bot}:${app}`;
		const named = this.#kv.get<string[]>(key) ?? [];
		const isNew = !named.includes(connection);
		if (isNew) this.#kv.put(key, [...named, connection]);
		const at = isNew ? named.length : named.indexOf(connection);
		return at === 0 ? app : `${app}:${at + 1}`;
	}

	async heldBy(bots: readonly Member[]): Promise<BotApps[]> {
		const { access, credentials } = this.#around;
		if (bots.every(({ id }) => access.switchedOn(id).length === 0)) return [];
		const connected = await credentials().connectedApps();
		return bots.flatMap(({ id: bot, name }) => {
			const on = access.switchedOn(bot);
			const apps = connected.flatMap(({ id, app, who }) => {
				if (!on.includes(id)) return [];
				const repositories = access.chosen(bot, id);
				return [{ app, ...(who && { who }), ...(repositories && { repositories }) }];
			});
			return apps.length ? [{ bot: name, apps }] : [];
		});
	}

	async missing(bot: string, others: readonly Member[], asked: string): Promise<MissingApp> {
		const { access, credentials } = this.#around;
		const isAsked = isNamed(asked);
		const accounts = (await credentials().connectedApps()).filter(({ app }) => isAsked(app));
		const isOnFor = (id: string) => {
			const on = access.switchedOn(id);
			return accounts.some((each) => on.includes(each.id));
		};
		const [account] = accounts;
		if (account) {
			const { id, name, logo } = account.app;
			const app = { id, name, logo };
			if (isOnFor(bot)) return { switchedOn: app };
			const holders = others.filter((each) => isOnFor(each.id)).map((each) => each.name);
			return { missing: app, accounts: accounts.length, holders };
		}
		const offered = await credentials().offeredApps();
		if (offered.state !== "ready") return { unknown: offered.state };
		const found = offered.apps.find(isAsked);
		if (!found) return { unknown: "not-offered" };
		const { id, name, logo, missingSetup } = found;
		return {
			missing: { id, name, logo },
			accounts: 0,
			holders: [],
			...(missingSetup && { setup: missingSetup }),
		};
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
		if (!("actions" in found)) return this.orAskToReconnect(bot, turn, connection, found);
		const repositories = access.chosen(bot, connection);
		return {
			actions: found.actions
				.filter((action) => access.offers(bot, connection, action) && !isWithheld(action))
				.map((action) => ({
					slug: action.slug,
					description: action.description || action.name,
					reads: isReadOnly(action),
					parameters: action.parameters,
				})),
			...(repositories && { repositories }),
		};
	}

	async run(
		bot: string,
		turn: string,
		order: AppOrder,
	): Promise<AppRead | AppRefusal | ProposedChange> {
		const { action: slug, from } = order;
		const connection = await this.#named(bot, order.app);
		if (!connection) return this.#around.barred(bot, turn) ?? { refused: "no-such-app" };
		if (!isActionName(slug)) return { failed: "no-such-action" };
		const { access, credentials } = this.#around;
		const catalogued = await this.#persisting(
			() => this.#around.barred(bot, turn),
			() => credentials().appAction(connection, slug),
		);
		if (!("action" in catalogued)) {
			return this.orAskToReconnect(bot, turn, connection, catalogued);
		}
		const { action } = catalogued;
		const asSent = argumentsAsSent(slug, order.args);
		const args = "args" in asSent ? asSent.args : order.args;

		const check = () =>
			this.#around.barred(bot, turn) ??
			refusedForMail(action, args) ??
			("refused" in asSent ? asSent : undefined) ??
			access.check(bot, connection, action, args);
		const why = (): Refused | undefined => {
			const checked = check();
			return "refused" in checked ? checked : undefined;
		};
		const checked = check();
		if ("refused" in checked) return checked;
		if (checked.may === "list-chosen") return { repositories: checked.repositories };
		if (!isReadOnly(action)) return this.#proposed(bot, connection, action, args, why);

		const within = access.chosen(bot, connection) && {
			repository: `${String(args.owner)}/${String(args.repo)}`,
		};
		const call = JSON.stringify([turn, connection, slug, args]);
		const long = this.#long.get(bot);
		if (from !== undefined && long?.call === call) {
			return { part: partOf(long.whole, from), ...within };
		}
		this.#long.delete(bot);

		const answer = await this.#persisting(why, async () => {
			const holder = access.holder(bot) ?? bot;
			const unopened = await credentials().openAppSession(connection, holder);
			if (unopened) return unopened;
			const unconfirmed = await this.#confirmRepository(bot, connection, args, why);
			if (unconfirmed) return unconfirmed;
			const refused = why();
			if (refused) return refused;
			const ended = this.record({ bot, app: action.app, connection, action: slug });
			const sent = await credentials().sendAppCall(connection, holder, slug, args);
			ended(why() ? "discarded" : "failed" in sent ? sent.failed : "answered");
			return sent;
		});
		if (!("result" in answer)) return this.orAskToReconnect(bot, turn, connection, answer);
		if (answer.result === null) return { nothing: true, ...within };
		const part = partOf(answer.result, from);
		if (part.next !== undefined) this.#long.set(bot, { call, whole: answer.result });
		return { part, ...within };
	}

	async whyNotReopen(
		bot: string,
		turn: string,
		connection: string,
		repository?: string,
	): Promise<Refused | null> {
		const { access, barred } = this.#around;
		const usable = await this.usable(bot);
		const refused = barred(bot, turn);
		if (refused) return refused;
		if (!usable.some((each) => each.connection === connection)) return { refused: "off" };
		const isChosen =
			repository === undefined
				? access.chosen(bot, connection) === undefined
				: access.reaches(bot, connection, repository);
		return isChosen ? null : { refused: "not-chosen" };
	}

	async orAskToReconnect(
		bot: string,
		turn: string,
		connection: string,
		refusal: AppRefusal,
	): Promise<AppRefusal> {
		if (!("failed" in refusal) || refusal.failed !== "access-lost") return refusal;
		const { access, askToReconnect, barred, beforeAsking, credentials } = this.#around;
		const connected = await credentials()
			.connectedApps()
			.catch((error: unknown) => {
				console.error("An app to reconnect wasn't read:", error);
				return null;
			});
		await beforeAsking(bot);
		const refused = barred(bot, turn);
		if (refused) return refused;
		if (!connected) return { failed: "unavailable" };
		const lost = connected.find(({ id }) => id === connection);
		if (!lost || !access.switchedOn(bot).includes(connection)) return { refused: "off" };
		const reconnect = askToReconnect(bot, turn, lost);
		return reconnect === "declined" ? refusal : { ...refusal, reconnect };
	}

	async #proposed(
		bot: string,
		connection: string,
		action: CatalogueAction,
		args: Record<string, unknown>,
		why: () => Refused | undefined,
	): Promise<ProposedChange | AppRefusal> {
		const whole = JSON.stringify(args);
		if (whole.length > LONGEST_CHANGE) return { refused: "too-long" };
		const account = (await this.usable(bot)).find((each) => each.connection === connection);
		if (!account) return { refused: "off" };
		const { app, who } = account;
		const { defaults, mayAddMore } = filledIn(action.parameters, args);
		return {
			proposes: {
				kind: "app",
				connection,
				app,
				...(who && { who }),
				action: action.slug,
				effect: effectOfChange(action),
				args: whole,
				...(Object.keys(defaults).length > 0 && { defaults: JSON.stringify(defaults) }),
				...(mayAddMore && { mayAddMore }),
			},
			why,
		};
	}

	async openForChange(
		bot: string,
		{ connection, action, args }: AppChangeAction,
		why: () => Refused | undefined,
	): Promise<AppRefusal | null> {
		const opened = await this.#persisting(
			why,
			async () =>
				(await this.#around.credentials().openAppSession(connection, bot, action)) ??
				(await this.#confirmRepository(bot, connection, argumentsOf(args), why)) ?? { ready: true },
		);
		return "ready" in opened ? null : opened;
	}

	async #confirmRepository(
		bot: string,
		connection: string,
		{ owner, repo }: Record<string, unknown>,
		why: () => Refused | undefined,
	): Promise<AppFailure | Refused | null> {
		const { access, credentials } = this.#around;
		const refused = why();
		if (refused) return refused;
		if (!access.chosen(bot, connection)) return null;
		const found = await credentials().appRepositoryId(connection, String(owner), String(repo));
		if ("failed" in found) return found;
		access.confirm(bot, connection, { id: found.id, name: `${String(owner)}/${String(repo)}` });
		return null;
	}

	async #named(bot: string, asked: string): Promise<string | undefined> {
		const usable = await this.usable(bot);
		return appNamed(usable, asked)?.connection;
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

	record(sent: Pick<AppCallRecord, "bot" | "app" | "connection" | "action">) {
		const at = new Date().toISOString();
		const key = `${CALLED}${at}:${crypto.randomUUID()}`;
		const bot = this.#around.access.holder(sent.bot) ?? sent.bot;
		const record: AppCallRecord = { ...sent, bot, at, outcome: "sent" };
		this.#kv.put(key, record);
		return (outcome: AppCallRecord["outcome"]) => {
			const wasForgotten = this.#kv.get(key) === undefined;
			if (wasForgotten) return;
			this.#kv.put<AppCallRecord>(key, {
				...record,
				outcome,
				endedAt: new Date().toISOString(),
			});
		};
	}
}
