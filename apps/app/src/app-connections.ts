import { asksOnlyToReadAndSend } from "./app-actions.ts";
import {
	type AccountOwnership,
	type AuthConfig,
	Composio,
	ComposioFault,
	type ConnectedAccount,
	type Identity,
	type ProviderUser,
	type Toolkit,
} from "./composio.ts";
import type { AppConnectRefusal, AppRepositories, AppReturn } from "./credentials-rpc.ts";
import type {
	App,
	ConnectedApp,
	ConnectProblem,
	ConnectReturn,
	Disconnected,
	OfferedApps,
} from "./lib/apps.ts";
import type { AuthEnv } from "./lib/auth.ts";
import type { AnsweredVia, Reconnected, WorkspaceRpc } from "./workspace-rpc.ts";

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
	providerUser?: ProviderUser;
	connectedAt: string;
}

type Grant = Pick<StoredConnection, "toolkit" | "providerUser">;

interface EndedConnection extends Grant {
	accountId: string;
	workspaceId: string;
	dueAt: number;
	tries: number;
	outcome?: "revoked" | "not-possible" | "shared";
}

type ReachWorkspace = (id: string) => Pick<WorkspaceRpc, "appReconnected" | "endAppAccess"> & {
	askedToReconnect(request: string): Promise<ReturnType<WorkspaceRpc["askedToReconnect"]>>;
};

interface Asked {
	workspaceId: string;
	request: string;
	via: AnsweredVia;
}

interface Replaced extends Asked {
	connection: string;
	bot: string;
}

interface UntoldReconnection extends Reconnected {
	workspaceId: string;
	accountId: string;
	ended?: Grant & { accountId: string };
	dueAt: number;
	tries: number;
}

interface Attempt extends AccountOwnership {
	app: AppDescription;
	replaces?: Replaced;
	sessionId: string;
	expiresAt: number;
}

interface AccountToDelete {
	attemptId?: string;
	toolkit: string;
	dueAt: number;
	deleteTries: number;
}

const connectionKey = (id: string) => `app-connection:${id}`;
const endedKey = (id: string) => `app-ended:${id}`;
const reconnectedKey = (id: string) => `app-reconnected:${id}`;
const attemptKey = (id: string) => `app-attempt:${id}`;
const toDeleteKey = (accountId: string) => `app-to-delete:${accountId}`;

const LINK_LIFETIME_MS = 10 * 60_000;
const ANSWERS_EXPIRED_FOR_MS = 10 * 60_000;
const ADOPTION_MS = 60_000;
const SETTLING_MS = 20_000;
const SETTLING_READS = 6;
const SETTLING_PAUSE_MS = 1000;
const DELETE_AGAIN_MS = 60_000;
const MAX_DELETE_TRIES = 6;
const END_AGAIN_MS = 60_000;
const MAX_END_TRIES = 6;
const TELL_AGAIN_MS = 60_000;
const LONGEST_TELL_AGAIN_MS = 60 * 60_000;
const OUTCOME_KEPT_MS = 10 * 60_000;

const ONE_GOOGLE_GRANT = /^(gmail$|google)/;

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

const asksForTooMuch = ({ toolkit, managed, scopes }: AuthConfig) =>
	toolkit === "gmail" && !managed && scopes !== undefined && !asksOnlyToReadAndSend(scopes);

function configFor(toolkit: Toolkit, configs: AuthConfig[]): AuthConfig | undefined {
	const usable = configs.filter((each) => each.toolkit === toolkit.slug && !asksForTooMuch(each));
	const own = usable.find((each) => !each.managed);
	return needsOwnApp(toolkit) ? own : (own ?? usable[0]);
}

const providerOf = ({ toolkit }: Grant) => (ONE_GOOGLE_GRANT.test(toolkit) ? "google" : toolkit);

function mayShareGrant(one: Grant, other: Grant): boolean {
	if (providerOf(one) !== providerOf(other)) return false;
	const [a, b] = [one.providerUser, other.providerUser];
	const knownToDiffer = a && b && a.kind === b.kind && a.id !== b.id;
	return !knownToDiffer;
}

function isSameAccount(one: Identity, other: Identity): boolean {
	const [a, b] = [one.providerUser, other.providerUser];
	if (a || b) return a !== undefined && a.kind === b?.kind && a.id === b.id;
	return one.who !== undefined && one.who === other.who;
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
	readonly #workspace: ReachWorkspace;
	readonly #ending = new Map<string, Promise<Disconnected | null>>();

	constructor(
		storage: DurableObjectStorage,
		env: AuthEnv,
		owner: () => string,
		scheduleBy: (due: number) => Promise<void>,
		workspace: ReachWorkspace,
	) {
		this.#storage = storage;
		this.#kv = storage.kv;
		this.#env = env;
		this.#owner = owner;
		this.#scheduleBy = scheduleBy;
		this.#workspace = workspace;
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
		| { composio: Composio; account: AccountOwnership & Pick<Identity, "who"> }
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
			const listed = await composio.repositories(connection);
			const stillConnected = this.#kv.get(connectionKey(connectionId)) !== undefined;
			return stillConnected ? listed : { refused: "not-connected" };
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
				const config = configFor(toolkit, configs);
				if (config) {
					const isUnconfirmed = toolkit.slug === "gmail" && !config.scopes;
					return [{ ...app, ...(isUnconfirmed && { hasUnconfirmedAccess: true }) }];
				}
				if (!toolkit.hasManagedSignIn) return [];
				if (!needsOwnApp(toolkit)) return [app];
				const missingSetup =
					configs.some(asksForTooMuch) && toolkit.slug === "gmail"
						? "The Google app added for Gmail asks for more than reading and sending email. Whoever runs this Ditto needs to remove the rest."
						: `${toolkit.name} needs a Google app of its own, and whoever runs this Ditto hasn’t added one.`;
				return [{ ...app, missingSetup }];
			});
			return { state: "ready", apps };
		} catch (error) {
			return { state: told(error) };
		}
	}

	async startAgain(
		sessionId: string,
		asked: Asked,
	): Promise<{ url: string } | { refused: AppConnectRefusal }> {
		const waiting = await this.#workspace(asked.workspaceId).askedToReconnect(asked.request);
		const lost = waiting && this.#kv.get<StoredConnection>(connectionKey(waiting.connection));
		if (!lost) return { refused: "not-asked" };
		return this.start(sessionId, lost.toolkit, { ...asked, ...waiting });
	}

	async start(
		sessionId: string,
		appId: string,
		replaces?: Replaced,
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
				...(replaces && { replaces }),
			};
			const owed: AccountToDelete = {
				attemptId,
				toolkit: toolkit.slug,
				dueAt,
				deleteTries: 0,
			};
			await this.#scheduleBy(dueAt);
			this.#storage.transactionSync(() => {
				this.#kv.put(attemptKey(attemptId), attempt);
				this.#kv.put(toDeleteKey(link.accountId), owed);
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
		const { replaces } = attempt;
		const app = attempt.app.id;
		const askedBy = replaces && { askedBy: { bot: replaces.bot, via: replaces.via } };
		const ownReturn =
			attempt.sessionId === sessionId &&
			(returned.accountId === undefined || returned.accountId === attempt.accountId);
		if (!ownReturn || attempt.expiresAt <= Date.now()) {
			await this.abandon(returned.attemptId);
			return ownReturn ? { outcome: "expired", app, ...askedBy } : { outcome: "spent", app };
		}

		const adoptBy = Date.now() + ADOPTION_MS;
		this.#spend(returned.attemptId, attempt, adoptBy);
		await this.#scheduleBy(adoptBy);
		const account = await this.#settled(attempt, returned.failed);
		const outcome = !account?.usable
			? problemOf(account)
			: replaces
				? await this.#replace(attempt, replaces, account)
				: this.#adopt(attempt, account);
		if (outcome !== "connected") await this.#deleteSoon(attempt.accountId);
		return { outcome, app, ...askedBy };
	}

	async abandon(attemptId: string): Promise<void> {
		const attempt = this.#kv.get<Attempt>(attemptKey(attemptId));
		if (!attempt) return;
		const now = Date.now();
		this.#spend(attemptId, attempt, now);
		await this.#scheduleBy(now);
	}

	#spend(attemptId: string, { accountId, toolkit }: Attempt, dueAt: number): void {
		const owed: AccountToDelete = {
			attemptId,
			toolkit,
			dueAt,
			deleteTries: 0,
		};
		this.#storage.transactionSync(() => {
			this.#kv.delete(attemptKey(attemptId));
			this.#kv.put(toDeleteKey(accountId), owed);
		});
	}

	#connectionFrom(attempt: Attempt, { who, providerUser }: ConnectedAccount): StoredConnection {
		const { app, accountId, userId, toolkit, authConfigId } = attempt;
		return {
			id: crypto.randomUUID(),
			app,
			accountId,
			userId,
			toolkit,
			authConfigId,
			...(who && { who }),
			...(providerUser && { providerUser }),
			connectedAt: new Date().toISOString(),
		};
	}

	#keepAccount(accountId: string): boolean {
		const owed = this.#kv.get<AccountToDelete>(toDeleteKey(accountId));
		if (!owed || owed.deleteTries > 0) return false;
		this.#kv.delete(toDeleteKey(accountId));
		return true;
	}

	#adopt(attempt: Attempt, account: ConnectedAccount): "connected" | "failed" {
		const connection = this.#connectionFrom(attempt, account);
		return this.#storage.transactionSync(() => {
			if (!this.#keepAccount(attempt.accountId)) return "failed";
			this.#kv.put(connectionKey(connection.id), connection);
			return "connected";
		});
	}

	async #replace(
		attempt: Attempt,
		{ workspaceId, request, via, connection }: Replaced,
		account: ConnectedAccount,
	): Promise<"connected" | "failed" | "not-asked"> {
		try {
			const waiting = await this.#workspace(workspaceId).askedToReconnect(request);
			if (!waiting) return "not-asked";
		} catch (error) {
			console.error("The request to reconnect an app wasn't read:", error);
			return "failed";
		}
		const fresh = this.#connectionFrom(attempt, account);
		const dueAt = Date.now();
		await this.#scheduleBy(dueAt + TELL_AGAIN_MS);
		const outcome = this.#storage.transactionSync(() => {
			const lost = this.#kv.get<StoredConnection>(connectionKey(connection));
			if (!lost) return "not-asked";
			if (!this.#keepAccount(attempt.accountId)) return "failed";
			const same = isSameAccount(lost, fresh);
			if (same) {
				const { id, connectedAt } = lost;
				this.#kv.put(connectionKey(id), { ...fresh, id, connectedAt });
				const old: AccountToDelete = { toolkit: lost.toolkit, dueAt, deleteTries: 0 };
				this.#kv.put(toDeleteKey(lost.accountId), old);
			} else {
				this.#kv.delete(connectionKey(connection));
				this.#kv.put(connectionKey(fresh.id), fresh);
			}
			const { accountId, toolkit, providerUser } = lost;
			this.#kv.put<UntoldReconnection>(reconnectedKey(connection), {
				workspaceId,
				accountId: attempt.accountId,
				connection,
				request,
				via,
				isSameAccount: same,
				...(fresh.who && { signedInAs: fresh.who }),
				...(!same && { ended: { accountId, toolkit, ...(providerUser && { providerUser }) } }),
				dueAt: dueAt + TELL_AGAIN_MS,
				tries: 0,
			});
			return "connected";
		});
		await this.#scheduleBy(dueAt);
		if (outcome === "connected") await this.#tellReconnected(connection);
		return outcome;
	}

	async #tellReconnected(connectionId: string): Promise<void> {
		const key = reconnectedKey(connectionId);
		const untold = this.#kv.get<UntoldReconnection>(key);
		if (!untold) return;
		const { workspaceId, accountId, connection, request, via, isSameAccount, signedInAs } = untold;
		const tries = untold.tries + 1;
		const wait = Math.min(TELL_AGAIN_MS * 2 ** untold.tries, LONGEST_TELL_AGAIN_MS);
		this.#kv.put<UntoldReconnection>(key, { ...untold, tries, dueAt: Date.now() + wait });
		try {
			await this.#workspace(workspaceId).appReconnected({
				connection,
				request,
				via,
				isSameAccount,
				...(signedInAs && { signedInAs }),
			});
		} catch (error) {
			console.error("The Workspace wasn't told that an app is connected again:", error);
			return;
		}
		const dueAt = Date.now();
		await this.#scheduleBy(dueAt);
		this.#storage.transactionSync(() => {
			if (this.#kv.get<UntoldReconnection>(key)?.accountId !== accountId) return;
			this.#kv.delete(key);
			if (!untold.ended) return;
			const ended: EndedConnection = { ...untold.ended, workspaceId, dueAt, tries: 0 };
			this.#kv.put(endedKey(connectionId), ended);
		});
		await this.#scheduleBy(dueAt);
	}

	async #deleteSoon(accountId: string): Promise<void> {
		const owed = this.#kv.get<AccountToDelete>(toDeleteKey(accountId));
		if (!owed) return;
		const dueAt = Date.now();
		this.#kv.put(toDeleteKey(accountId), { ...owed, dueAt });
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
				const known = await composio.whoAmI(attempt).catch(told);
				return known === "unavailable" ? account : { ...account, ...known };
			}
		} catch (error) {
			told(error);
			return null;
		}
	}

	async disconnect(connectionId: string, workspaceId: string): Promise<Disconnected | null> {
		if (this.#kv.get(connectionKey(connectionId))) {
			const dueAt = Date.now() + END_AGAIN_MS;
			await this.#scheduleBy(dueAt);
			this.#storage.transactionSync(() => {
				const connection = this.#kv.get<StoredConnection>(connectionKey(connectionId));
				if (!connection) return;
				const { accountId, toolkit, providerUser } = connection;
				const ended: EndedConnection = {
					accountId,
					toolkit,
					...(providerUser && { providerUser }),
					workspaceId,
					dueAt,
					tries: 0,
				};
				this.#kv.delete(connectionKey(connectionId));
				this.#kv.put(endedKey(connectionId), ended);
			});
			await this.#scheduleBy(dueAt);
		}
		return this.#end(connectionId);
	}

	#end(connectionId: string): Promise<Disconnected | null> {
		const underWay = this.#ending.get(connectionId);
		if (underWay) return underWay;
		const ending = this.#tryToEnd(connectionId).finally(() => this.#ending.delete(connectionId));
		this.#ending.set(connectionId, ending);
		return ending;
	}

	async #tryToEnd(connectionId: string): Promise<Disconnected | null> {
		const key = endedKey(connectionId);
		const ended = this.#kv.get<EndedConnection>(key);
		if (!ended) return null;
		let { outcome } = ended;
		if (!outcome) {
			const tries = ended.tries + 1;
			const dueAt = Date.now() + END_AGAIN_MS * 2 ** ended.tries;
			this.#kv.put(key, { ...ended, tries, dueAt });
			const revoked =
				tries > MAX_END_TRIES ? "trying-again" : await this.#revoke(connectionId, ended);
			if (revoked === "trying-again" && tries < MAX_END_TRIES) {
				return { revoked: false, why: "trying-again" };
			}
			outcome = revoked === "trying-again" ? "not-possible" : revoked;
			await this.#settle(key, { ...ended, tries, outcome });
		}
		return outcome === "revoked" ? { revoked: true } : { revoked: false, why: outcome };
	}

	async #revoke(
		connectionId: string,
		ended: EndedConnection,
	): Promise<NonNullable<EndedConnection["outcome"]> | "trying-again"> {
		try {
			await this.#workspace(ended.workspaceId).endAppAccess(connectionId);
		} catch (error) {
			console.error("The bots' access to a disconnected app wasn't deleted yet:", error);
			return "trying-again";
		}
		const connections = this.#kv.list<StoredConnection>({ prefix: connectionKey("") });
		if ([...connections].some(([, other]) => mayShareGrant(ended, other))) return "shared";
		const beingConnected = this.#toDelete().some(
			([, { attemptId, toolkit, deleteTries }]) =>
				attemptId !== undefined && deleteTries === 0 && mayShareGrant(ended, { toolkit }),
		);
		const composio = this.#composio();
		if (beingConnected || !composio) return "trying-again";
		try {
			return (await composio.revokeAccount(ended.accountId)) ? "revoked" : "not-possible";
		} catch (error) {
			told(error);
			return "trying-again";
		}
	}

	async #settle(key: string, ended: EndedConnection): Promise<void> {
		const now = Date.now();
		const owed: AccountToDelete = { toolkit: ended.toolkit, dueAt: now, deleteTries: 0 };
		this.#storage.transactionSync(() => {
			this.#kv.put(key, { ...ended, dueAt: now + OUTCOME_KEPT_MS });
			this.#kv.put(toDeleteKey(ended.accountId), owed);
		});
		await this.#scheduleBy(now);
	}

	nextDue(): number {
		const owed = [...this.#untold(), ...this.#ended(), ...this.#toDelete()];
		return Math.min(...owed.map(([, { dueAt }]) => dueAt));
	}

	async makeCleanUpDue(): Promise<void> {
		const dueAt = Date.now();
		for (const [key, untold] of this.#untold()) this.#kv.put(key, { ...untold, dueAt });
		for (const [key, ended] of this.#ended()) {
			if (!ended.outcome) this.#kv.put(key, { ...ended, dueAt });
		}
		for (const [key, owed] of this.#toDelete()) this.#kv.put(key, { ...owed, dueAt });
		await this.#scheduleBy(dueAt);
	}

	async cleanUp(): Promise<void> {
		for (const [, { connection, dueAt }] of this.#untold()) {
			if (dueAt <= Date.now()) await this.#tellReconnected(connection);
		}
		for (const [key, { dueAt, outcome }] of this.#ended()) {
			if (dueAt > Date.now()) continue;
			if (outcome) this.#kv.delete(key);
			else await this.#end(key.slice(endedKey("").length));
		}
		for (const [key, owed] of this.#toDelete()) {
			if (owed.dueAt > Date.now()) continue;
			const accountId = key.slice(toDeleteKey("").length);
			const deleteTries = owed.deleteTries + 1;
			const dueAt = Date.now() + DELETE_AGAIN_MS * 2 ** owed.deleteTries;
			this.#storage.transactionSync(() => {
				if (owed.attemptId) this.#kv.delete(attemptKey(owed.attemptId));
				this.#kv.put(key, { ...owed, dueAt, deleteTries });
			});
			const deleted = await this.#deleteAccount(accountId);
			if (!deleted && deleteTries < MAX_DELETE_TRIES) continue;
			if (!deleted) {
				console.error(`An unused app account is still at Composio after ${deleteTries} tries`);
			}
			this.#kv.delete(key);
		}
	}

	#untold(): [string, UntoldReconnection][] {
		return [...this.#kv.list<UntoldReconnection>({ prefix: reconnectedKey("") })];
	}

	#ended(): [string, EndedConnection][] {
		return [...this.#kv.list<EndedConnection>({ prefix: endedKey("") })];
	}

	#toDelete(): [string, AccountToDelete][] {
		return [...this.#kv.list<AccountToDelete>({ prefix: toDeleteKey("") })];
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
