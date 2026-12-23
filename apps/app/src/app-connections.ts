import {
	type AccountOwnership,
	type AuthConfig,
	Composio,
	ComposioFault,
	type ConnectedAccount,
	type Toolkit,
} from "./composio.ts";
import type { AppConnectRefusal, AppRepositories, AppReturn } from "./credentials-rpc.ts";
import type { App, ConnectedApp, ConnectProblem, ConnectReturn, OfferedApps } from "./lib/apps.ts";
import type { AuthEnv } from "./lib/auth.ts";

interface Particulars {
	accessPage?: string;
	hasRepositories?: boolean;
	narrowestScopes?: string;
	reachesGoogleMail?: boolean;
}

const GOOGLE_ACCESS = "https://myaccount.google.com/connections";

const PARTICULARS = new Map<string, Particulars>([
	[
		"github",
		{
			accessPage: "https://github.com/settings/applications",
			hasRepositories: true,
			narrowestScopes: "repo",
		},
	],
	["gmail", { accessPage: GOOGLE_ACCESS, reachesGoogleMail: true }],
	["googlesuper", { accessPage: GOOGLE_ACCESS, reachesGoogleMail: true }],
]);

type AppDescription = Pick<App, "id" | "name" | "what" | "about" | "kind" | "logo">;

interface StoredConnection extends AccountOwnership {
	id: string;
	app: AppDescription;
	who?: string;
	connectedAt: string;
}

interface Attempt extends AccountOwnership {
	app: AppDescription;
	sessionId: string;
	expiresAt: number;
}

interface UnadoptedAccount {
	attemptId: string;
	dueAt: number;
	deleteTries: number;
}

const connectionKey = (id: string) => `app-connection:${id}`;
const attemptKey = (id: string) => `app-attempt:${id}`;
const unadoptedKey = (accountId: string) => `app-unadopted:${accountId}`;

const LINK_LIFETIME_MS = 10 * 60_000;
const ANSWERS_EXPIRED_FOR_MS = 10 * 60_000;
const ADOPTION_MS = 60_000;
const SETTLING_MS = 20_000;
const SETTLING_READS = 6;
const SETTLING_PAUSE_MS = 1000;
const DELETE_AGAIN_MS = 60_000;
const MAX_DELETE_TRIES = 6;

const UNFINISHED = ["INITIALIZING", "INITIATED"];

function inShort({ name, description }: Toolkit): string {
	const said = description.startsWith(`${name} is `)
		? description.slice(`${name} is `.length).replace(/^(an?|the) /, "")
		: description;
	const short = said.split(/, |\. | that | which | offering /)[0]?.replace(/\.$/, "") || name;
	return `${short[0]?.toUpperCase() ?? ""}${short.slice(1)}`;
}

const describe = (toolkit: Toolkit): AppDescription => ({
	id: toolkit.slug,
	name: toolkit.name,
	what: inShort(toolkit),
	about: toolkit.description,
	kind: toolkit.category ?? "Other",
	logo: toolkit.logo,
});

function appOf(described: AppDescription): App {
	const { accessPage, hasRepositories } = PARTICULARS.get(described.id) ?? {};
	return {
		...described,
		...(accessPage && { accessPage }),
		...(hasRepositories && { hasRepositories }),
	};
}

const needsOwnApp = ({ slug }: Toolkit) => PARTICULARS.get(slug)?.reachesGoogleMail === true;

function configFor(toolkit: Toolkit, configs: AuthConfig[]): AuthConfig | undefined {
	const usable = configs.filter((each) => each.toolkit === toolkit.slug);
	const own = usable.find((each) => !each.managed);
	return needsOwnApp(toolkit) ? own : (own ?? usable[0]);
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function problemOf(account: ConnectedAccount | null): ConnectProblem {
	if (account?.status === "EXPIRED") return "expired";
	return /access_denied|cancel/i.test(account?.error ?? "") ? "cancelled" : "failed";
}

function told(error: unknown): "unavailable" {
	if (!(error instanceof ComposioFault)) throw error;
	console.error(error.message);
	return "unavailable";
}

export class AppConnections {
	readonly #storage: DurableObjectStorage;
	readonly #kv: SyncKvStorage;
	readonly #env: AuthEnv;
	readonly #owner: () => string;
	readonly #scheduleBy: (due: number) => Promise<void>;

	constructor(
		storage: DurableObjectStorage,
		env: AuthEnv,
		owner: () => string,
		scheduleBy: (due: number) => Promise<void>,
	) {
		this.#storage = storage;
		this.#kv = storage.kv;
		this.#env = env;
		this.#owner = owner;
		this.#scheduleBy = scheduleBy;
	}

	#composio(): Composio | null {
		if (this.#env.TEST_HOOKS === "on" && this.#kv.get("test:noComposioKey")) return null;
		return Composio.of(this.#env);
	}

	connected(): ConnectedApp[] {
		return [...this.#kv.list<StoredConnection>({ prefix: connectionKey("") })]
			.map(([, stored]) => stored)
			.sort((a, b) => a.connectedAt.localeCompare(b.connectedAt))
			.map(({ id, app, who }) => ({ id, app: appOf(app), ...(who && { who }) }));
	}

	reach(
		connectionId: string,
	):
		| { composio: Composio; account: AccountOwnership }
		| { failed: "not-connected" | "unavailable" } {
		const account = this.#kv.get<StoredConnection>(connectionKey(connectionId));
		if (!account) return { failed: "not-connected" };
		const composio = this.#composio();
		return composio ? { composio, account } : { failed: "unavailable" };
	}

	async repositories(connectionId: string): Promise<AppRepositories> {
		const connection = this.#kv.get<StoredConnection>(connectionKey(connectionId));
		if (!connection) return { refused: "not-connected" };
		const composio = this.#composio();
		if (!composio) return { refused: "unavailable" };
		try {
			return await composio.repositories(connection);
		} catch (error) {
			return { refused: told(error) };
		}
	}

	async offered(): Promise<OfferedApps> {
		const composio = this.#composio();
		if (!composio) return { state: "off" };
		try {
			const [toolkits, configs] = await Promise.all([
				composio.toolkits(),
				composio.signInConfigs(),
			]);
			const apps = toolkits.flatMap((toolkit): App[] => {
				const app = appOf(describe(toolkit));
				if (configFor(toolkit, configs)) return [app];
				if (!toolkit.hasManagedSignIn) return [];
				if (!needsOwnApp(toolkit)) return [app];
				const missingSetup = `${toolkit.name} needs a Google app of its own, and whoever runs this Ditto hasn’t added one.`;
				return [{ ...app, missingSetup }];
			});
			return { state: "ready", apps };
		} catch (error) {
			return { state: told(error) };
		}
	}

	async start(
		sessionId: string,
		appId: string,
	): Promise<{ url: string } | { refused: AppConnectRefusal }> {
		const composio = this.#composio();
		if (!composio) return { refused: "off" };
		try {
			const [toolkit, configs] = await Promise.all([
				composio.toolkit(appId),
				composio.signInConfigs(appId),
			]);
			if (!toolkit) return { refused: "not-offered" };
			const existing = configFor(toolkit, configs);
			if (!existing && (needsOwnApp(toolkit) || !toolkit.hasManagedSignIn)) {
				return { refused: "not-offered" };
			}
			const scopes = PARTICULARS.get(toolkit.slug)?.narrowestScopes;
			const authConfigId =
				existing?.id ?? (await composio.createManagedConfig(toolkit.slug, scopes));

			const attemptId = crypto.randomUUID();
			const userId = this.#owner();
			const back = new URL("/api/apps/return", this.#env.BETTER_AUTH_URL);
			back.searchParams.set("owner", userId);
			back.searchParams.set("attempt", attemptId);
			const link = await composio.link(authConfigId, userId, back.href);
			const expiresAt = Math.min(link.expiresAt, Date.now() + LINK_LIFETIME_MS);
			const dueAt = expiresAt + ANSWERS_EXPIRED_FOR_MS;
			const attempt: Attempt = {
				app: describe(toolkit),
				accountId: link.accountId,
				userId,
				toolkit: toolkit.slug,
				authConfigId,
				sessionId,
				expiresAt,
			};
			const unadopted: UnadoptedAccount = { attemptId, dueAt, deleteTries: 0 };
			await this.#scheduleBy(dueAt);
			this.#storage.transactionSync(() => {
				this.#kv.put(attemptKey(attemptId), attempt);
				this.#kv.put(unadoptedKey(link.accountId), unadopted);
			});
			await this.#scheduleBy(dueAt);
			return { url: link.url };
		} catch (error) {
			return { refused: told(error) };
		}
	}

	async finish(sessionId: string, returned: AppReturn): Promise<ConnectReturn> {
		const attempt = this.#kv.get<Attempt>(attemptKey(returned.attemptId));
		if (!attempt) return { outcome: "spent" };
		const app = attempt.app.id;
		const ownReturn =
			attempt.sessionId === sessionId &&
			(returned.accountId === undefined || returned.accountId === attempt.accountId);
		if (!ownReturn || attempt.expiresAt <= Date.now()) {
			await this.abandon(returned.attemptId);
			return { outcome: ownReturn ? "expired" : "spent", app };
		}

		const adoptBy = Date.now() + ADOPTION_MS;
		this.#spend(returned.attemptId, attempt, adoptBy);
		await this.#scheduleBy(adoptBy);
		const account = await this.#settled(attempt, returned.failed);
		if (account?.usable && this.#adopt(attempt, account)) return { outcome: "connected", app };
		await this.#deleteSoon(attempt.accountId);
		return { outcome: problemOf(account), app };
	}

	async abandon(attemptId: string): Promise<void> {
		const attempt = this.#kv.get<Attempt>(attemptKey(attemptId));
		if (!attempt) return;
		const now = Date.now();
		this.#spend(attemptId, attempt, now);
		await this.#scheduleBy(now);
	}

	#spend(attemptId: string, { accountId }: Attempt, dueAt: number): void {
		const unadopted: UnadoptedAccount = { attemptId, dueAt, deleteTries: 0 };
		this.#storage.transactionSync(() => {
			this.#kv.delete(attemptKey(attemptId));
			this.#kv.put(unadoptedKey(accountId), unadopted);
		});
	}

	#adopt(attempt: Attempt, { who }: ConnectedAccount): boolean {
		const { app, accountId, userId, toolkit, authConfigId } = attempt;
		const connection: StoredConnection = {
			id: crypto.randomUUID(),
			app,
			accountId,
			userId,
			toolkit,
			authConfigId,
			...(who && { who }),
			connectedAt: new Date().toISOString(),
		};
		return this.#storage.transactionSync(() => {
			const unadopted = this.#kv.get<UnadoptedAccount>(unadoptedKey(accountId));
			const deleting = !unadopted || unadopted.deleteTries > 0;
			if (deleting) return false;
			this.#kv.delete(unadoptedKey(accountId));
			this.#kv.put(connectionKey(connection.id), connection);
			return true;
		});
	}

	async #deleteSoon(accountId: string): Promise<void> {
		const unadopted = this.#kv.get<UnadoptedAccount>(unadoptedKey(accountId));
		if (!unadopted) return;
		const dueAt = Date.now();
		this.#kv.put(unadoptedKey(accountId), { ...unadopted, dueAt });
		await this.#scheduleBy(dueAt);
	}

	async #settled(attempt: Attempt, failed: boolean): Promise<ConnectedAccount | null> {
		const composio = this.#composio();
		if (!composio) return null;
		const signal = AbortSignal.timeout(SETTLING_MS);
		try {
			for (let read = 1; ; read += 1) {
				const account = await composio.ownedAccount(attempt, signal);
				const pending = account && UNFINISHED.includes(account.status);
				if (pending && !failed && read < SETTLING_READS) {
					await pause(SETTLING_PAUSE_MS);
					continue;
				}
				if (!account?.usable) return account;
				const who = await composio.whoAmI(attempt).catch(told);
				return who && who !== "unavailable" ? { ...account, who } : account;
			}
		} catch (error) {
			told(error);
			return null;
		}
	}

	nextDue(): number {
		return Math.min(...this.#unadopted().map(([, { dueAt }]) => dueAt));
	}

	async cleanUp(): Promise<void> {
		for (const [key, unadopted] of this.#unadopted()) {
			if (unadopted.dueAt > Date.now()) continue;
			const accountId = key.slice(unadoptedKey("").length);
			const deleteTries = unadopted.deleteTries + 1;
			const dueAt = Date.now() + DELETE_AGAIN_MS * 2 ** unadopted.deleteTries;
			this.#storage.transactionSync(() => {
				this.#kv.delete(attemptKey(unadopted.attemptId));
				this.#kv.put(key, { ...unadopted, dueAt, deleteTries });
			});
			const deleted = await this.#deleteAccount(accountId);
			if (!deleted && deleteTries < MAX_DELETE_TRIES) continue;
			if (!deleted) {
				console.error(`An unused app account is still at Composio after ${deleteTries} tries`);
			}
			this.#kv.delete(key);
		}
	}

	#unadopted(): [string, UnadoptedAccount][] {
		return [...this.#kv.list<UnadoptedAccount>({ prefix: unadoptedKey("") })];
	}

	async #deleteAccount(accountId: string): Promise<boolean> {
		try {
			const composio = this.#composio();
			await composio?.deleteAccount(accountId);
			return composio !== null;
		} catch (error) {
			told(error);
			return false;
		}
	}
}
