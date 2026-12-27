import { createAiBindingFetch } from "@earendil-works/pi-ai/api/cloudflare-ai-binding";
import { DurableObject } from "cloudflare:workers";
import * as z from "zod/mini";

import { AppConnections } from "./app-connections.ts";
import type { AppFailure, CatalogueAction, ChangeAnswer } from "./app-rpc.ts";
import { AppSessions } from "./app-sessions.ts";
import type {
	AppConnectRefusal,
	AppRepositories,
	AppReturn,
	CredentialsRpc,
	Fault,
	Grant,
	IdleBots,
	ModelAccessView,
	Tidy,
} from "./credentials-rpc.ts";
import type {
	ConnectedApp,
	ConnectReturn,
	Disconnected,
	OfferedApps,
	UnrevokedApp,
	WhyUnrevoked,
} from "./lib/apps.ts";
import type { AuthEnv } from "./lib/auth.ts";
import { type ConnectionState, INCLUDED, type Pair } from "./lib/model-access.ts";
import {
	type ConnectedModel,
	type ConnectFailure,
	type ConnectionEdit,
	type KeyAnswer,
	type NewConnection,
	type ProviderAccess,
	type ProviderKind,
	providerName,
	PROVIDERS,
} from "./lib/model-connections.ts";
import { baseAddress, FIXED_ADDRESSES } from "./lib/provider-address.ts";
import { faultOf } from "./lib/provider-fault.ts";
import { type CredentialsFaults, testStageOnly } from "./lib/test-stage.ts";
import {
	askModel,
	checkKey,
	listModels,
	PROBE,
	type Provider,
	tryModel,
} from "./provider-check.ts";
import { ERROR_BODY_LIMIT, readUpTo } from "./provider-fetch.ts";
import { openCodeDefaults } from "./provider-model.ts";
import type { AnsweredVia } from "./workspace-rpc.ts";

const completionRequest = z.record(z.string(), z.unknown());

const INCLUDED_MODELS = [
	{ id: "@cf/deepseek-ai/deepseek-v4.1-flash-1017", name: "DeepSeek V4.1 Flash" },
] as const;

type IncludedModel = (typeof INCLUDED_MODELS)[number];

interface Sealed {
	iv: string;
	data: string;
}

interface StoredConnection {
	kind: ProviderKind;
	name: string;
	url: string;
	models: readonly ConnectedModel[];
	key: Sealed;
	connectedAt: string;
}

type FirstOpenCodeConnection = Pick<StoredConnection, "key" | "connectedAt"> & {
	provider: "opencode";
};

interface OpenableConnection extends StoredConnection {
	sealedFor: string;
}

const isFirstOpenCode = (
	stored: StoredConnection | FirstOpenCodeConnection,
): stored is FirstOpenCodeConnection => "provider" in stored;

interface StoredFault extends Fault {
	revision?: string;
	accountId: string;
	model: string;
	attempt: number;
	probeAt: number;
	bots: string[];
}

const IDLE_ON = "idle:on";
const IDLE_LAST = "idle:last";

const connectionKey = (connectionId: string) => `connection:${connectionId}`;
const faultKey = (connectionId: string) => `fault:${connectionId}`;
const heardKey = (connectionId: string) => `heard:${connectionId}`;

const PROVIDER_TIMEOUT_MS = 15_000;
const PROBE_BASE_MS = 1000;
const PROBE_MAX_MS = 5 * 60_000;

function nextProbe(attempt: number, resetsAt: string | undefined, now = Date.now()): number {
	const backoff = Math.min(PROBE_BASE_MS * 2 ** attempt, PROBE_MAX_MS);
	return Math.max(now + backoff, resetsAt ? Date.parse(resetsAt) : 0);
}

const probed = (stored: StoredFault) => stored.state !== "ReconnectNeeded";

const bare = ({ state, resetsAt }: StoredFault): Fault =>
	resetsAt ? { state, resetsAt } : { state };

const REFUSED_ONLY_THE_REQUEST = [400, 404, 405, 410, 413, 422];

async function answered(
	answer: Response | "unreachable" | null,
	own: boolean,
): Promise<"ok" | Fault | null> {
	if (answer === "unreachable" || answer === null) return faultOf(answer);
	if (answer.ok) {
		await answer.body?.cancel();
		return "ok";
	}
	const fault = faultOf(answer, await readUpTo(answer, ERROR_BODY_LIMIT).catch(() => ""));
	if (fault?.state === "OutOfCredit") return own ? fault : null;
	return own && REFUSED_ONLY_THE_REQUEST.includes(answer.status) ? "ok" : fault;
}

const base64 = (bytes: ArrayBuffer | Uint8Array) =>
	btoa(String.fromCharCode(...new Uint8Array(bytes)));

const bytes = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

async function stageKey(secret: string, usage: "encrypt" | "decrypt") {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
	return crypto.subtle.importKey("raw", digest, "AES-GCM", false, [usage]);
}

async function open(secret: string, sealed: Sealed, scope: string): Promise<string> {
	const plain = await crypto.subtle.decrypt(
		{ name: "AES-GCM", iv: bytes(sealed.iv), additionalData: new TextEncoder().encode(scope) },
		await stageKey(secret, "decrypt"),
		bytes(sealed.data),
	);
	return new TextDecoder().decode(plain);
}

async function seal(secret: string, plain: string, scope: string): Promise<Sealed> {
	const key = await stageKey(secret, "encrypt");
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const data = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(scope) },
		key,
		new TextEncoder().encode(plain),
	);
	return { iv: base64(iv), data: base64(data) };
}

export class Credentials extends DurableObject<AuthEnv> implements CredentialsRpc {
	#faults: Required<CredentialsFaults> = { alarms: 0, records: 0 };
	readonly #apps = new AppConnections(
		this.ctx.storage,
		this.env,
		() => this.#accountId(),
		(due) => this.#schedule(due),
		(workspaceId) => this.env.WORKSPACE.getByName(workspaceId),
		(connection) => this.#appSessions.forget(connection),
	);
	readonly #appSessions: AppSessions = new AppSessions(this.ctx.storage.kv, this.#apps);

	constructor(ctx: DurableObjectState, env: AuthEnv) {
		super(ctx, env);
		this.#forgetChatGPTPlan();
	}

	override fetch(): Response {
		return Response.json({ object: "Credentials" });
	}

	#forgetChatGPTPlan(): void {
		const { kv } = this.ctx.storage;
		const fault = kv.get<StoredFault>(faultKey("chatgpt"));
		if (kv.get<Pair>("defaultPair")?.connectionId === "chatgpt") kv.delete("defaultPair");
		kv.delete(connectionKey("chatgpt"));
		kv.delete(faultKey("chatgpt"));
		kv.delete(heardKey("chatgpt"));
		if (fault) void this.#wake(fault);
	}

	#connection(connectionId: string): OpenableConnection | undefined {
		const stored = this.ctx.storage.kv.get<StoredConnection | FirstOpenCodeConnection>(
			connectionKey(connectionId),
		);
		if (!stored) return undefined;
		if (!isFirstOpenCode(stored)) {
			return { ...stored, sealedFor: this.#sealedFor(connectionId, stored.url) };
		}
		return {
			kind: "opencode",
			name: PROVIDERS.opencode.name,
			url: FIXED_ADDRESSES.opencode,
			models: openCodeDefaults(),
			key: stored.key,
			connectedAt: stored.connectedAt,
			sealedFor: `${this.#accountId()}:opencode`,
		};
	}

	#connections(): [string, OpenableConnection][] {
		const prefix = connectionKey("");
		return [...this.ctx.storage.kv.list({ prefix })]
			.flatMap(([name]): [string, OpenableConnection][] => {
				const id = name.slice(prefix.length);
				const connection = this.#connection(id);
				return connection ? [[id, connection]] : [];
			})
			.sort(([, a], [, b]) => a.connectedAt.localeCompare(b.connectedAt));
	}

	#sealedFor(connectionId: string, url: string): string {
		return `${this.#accountId()}:${connectionId}:${url}`;
	}

	#openKey({ key, sealedFor }: OpenableConnection): Promise<string> {
		return open(this.env.CREDENTIALS_ENCRYPTION_KEY, key, sealedFor);
	}

	async view(): Promise<ModelAccessView> {
		const included = await this.#includedModel();
		const connections = this.#connections().map(([id, { kind, name, url, models }]) => {
			const fault = this.ctx.storage.kv.get<StoredFault>(faultKey(id));
			return {
				id,
				kind,
				name,
				url,
				models,
				...(fault && { trouble: fault.state }),
				...(fault?.resetsAt && { resetsAt: fault.resetsAt }),
			};
		});
		const defaultPair = await this.#defaultPair(included);
		const shown =
			defaultPair?.connectionId === INCLUDED ||
			connections.some((each) => each.id === defaultPair?.connectionId);
		return {
			connections,
			defaultPair: shown ? defaultPair : null,
			...(included ? { included: included.name } : {}),
		};
	}

	async idleBots(): Promise<IdleBots> {
		const stored = await this.ctx.storage.get<unknown>([IDLE_ON, IDLE_LAST]);
		const last = stored.get(IDLE_LAST) as Tidy | undefined;
		return { on: stored.get(IDLE_ON) === true, ...(last ? { last } : {}) };
	}

	async letIdleBotsTidy(on: boolean): Promise<void> {
		if (on) await this.ctx.storage.put(IDLE_ON, true);
		else await this.ctx.storage.delete(IDLE_ON);
	}

	async idleGrant(pair: Pair | null): Promise<Grant | { refused: "off" }> {
		if ((await this.ctx.storage.get(IDLE_ON)) !== true) return { refused: "off" };
		return this.#resolveGrant(pair);
	}

	async tidied(tidy: Tidy): Promise<void> {
		await this.ctx.storage.put(IDLE_LAST, tidy);
	}

	async connectedApps(): Promise<ConnectedApp[]> {
		return this.#apps.connected();
	}

	async unrevokedApps(): Promise<UnrevokedApp[]> {
		return this.#apps.unrevoked();
	}

	async sawUnrevokedApp(connection: string, why: WhyUnrevoked): Promise<void> {
		this.#apps.sawUnrevoked(connection, why);
	}

	offeredApps(): Promise<OfferedApps> {
		return this.#apps.offered();
	}

	connectApp(
		sessionId: string,
		app: string,
	): Promise<{ url: string } | { refused: AppConnectRefusal }> {
		return this.#apps.start(sessionId, app);
	}

	reconnectApp(
		sessionId: string,
		asked: { workspaceId: string; request: string; via: AnsweredVia },
	): Promise<{ url: string } | { refused: AppConnectRefusal }> {
		return this.#apps.startAgain(sessionId, asked);
	}

	reconnectAppFromSettings(
		sessionId: string,
		connection: string,
		workspaceId: string,
	): Promise<{ url: string } | { refused: AppConnectRefusal }> {
		return this.#apps.startAgainFromSettings(sessionId, connection, workspaceId);
	}

	finishConnectingApp(sessionId: string, returned: AppReturn): Promise<ConnectReturn> {
		return this.#apps.finish(sessionId, returned);
	}

	abandonConnectingApp(attemptId: string): Promise<void> {
		return this.#apps.abandon(attemptId);
	}

	appRepositories(connection: string): Promise<AppRepositories> {
		return this.#apps.repositories(connection);
	}

	appRepositoryId(
		connection: string,
		owner: string,
		repo: string,
	): Promise<{ id: number } | AppFailure> {
		return this.#appSessions.repositoryId(connection, owner, repo);
	}

	findAppActions(
		connection: string,
		query: string,
	): Promise<{ actions: CatalogueAction[] } | AppFailure> {
		return this.#appSessions.find(connection, query);
	}

	appAction(connection: string, slug: string): Promise<{ action: CatalogueAction } | AppFailure> {
		return this.#appSessions.action(connection, slug);
	}

	openAppSession(connection: string, bot: string, change?: string): Promise<AppFailure | null> {
		return this.#appSessions.open(connection, bot, change);
	}

	sendAppChange(
		connection: string,
		bot: string,
		slug: string,
		args: Record<string, unknown>,
	): Promise<ChangeAnswer> {
		return this.#appSessions.change(connection, bot, slug, args);
	}

	sendAppCall(
		connection: string,
		bot: string,
		slug: string,
		args: Record<string, unknown>,
	): Promise<{ result: string | null } | AppFailure> {
		return this.#appSessions.send(connection, bot, slug, args);
	}

	async disconnectApp(connection: string, workspaceId: string): Promise<Disconnected | null> {
		return this.#apps.disconnect(connection, workspaceId);
	}

	async makeAppCleanUpDue(): Promise<void> {
		testStageOnly(this.env);
		await this.#apps.makeCleanUpDue();
	}

	evict(): void {
		testStageOnly(this.env);
		this.ctx.abort("evicted by the test stage");
	}

	async loseComposioKey(): Promise<void> {
		testStageOnly(this.env);
		await this.ctx.storage.put("test:noComposioKey", true);
	}

	async #includedModel(): Promise<IncludedModel | null> {
		const override =
			this.env.TEST_HOOKS === "on"
				? await this.ctx.storage.get<boolean>("test:includedOffered")
				: undefined;
		if (!(override ?? this.env.INCLUDED_MODEL === "on") || !this.env.AI) return null;
		const retired = (await this.ctx.storage.get<string[]>("included:retired")) ?? [];
		return INCLUDED_MODELS.find((model) => !retired.includes(model.id)) ?? null;
	}

	async #defaultPair(included: IncludedModel | null): Promise<Pair | null> {
		const chosen = await this.ctx.storage.get<Pair>("defaultPair");
		if (chosen?.connectionId !== INCLUDED) return chosen ?? null;
		return included ? { connectionId: INCLUDED, model: included.name } : null;
	}

	#accountId(): string {
		const accountId = this.ctx.id.name;
		if (!accountId) throw new Error("Credentials is reached by its account ID");
		return accountId;
	}

	async included(body: string, session?: string): Promise<Response> {
		return this.#sendIncluded(this.#accountId(), body, { session });
	}

	async #sendIncluded(
		accountId: string,
		body: string,
		{ session, signal }: { session?: string; signal?: AbortSignal },
	): Promise<Response> {
		const request = completionRequest.parse(JSON.parse(body));
		const send = this.env.AI && createAiBindingFetch(this.env.AI);
		for (
			let model = await this.#includedModel();
			send && model;
			model = await this.#includedModel()
		) {
			const response = await send(
				`https://workers-binding.ai/ai-gateway/gateways/${this.env.AI_GATEWAY_ID}/workers-ai/v1/chat/completions`,
				{
					method: "POST",
					signal,
					headers: {
						"content-type": "application/json",
						"cf-aig-metadata": JSON.stringify({ dittoAccount: accountId }),
						...(session ? { "x-session-affinity": session } : {}),
					},
					body: JSON.stringify({ ...request, model: model.id }),
				},
			);
			if (response.status !== 410) return response;
			await response.body?.cancel();
			const retired = (await this.ctx.storage.get<string[]>("included:retired")) ?? [];
			await this.ctx.storage.put("included:retired", [...retired, model.id]);
		}
		return Response.json({ error: "No included model is offered" }, { status: 403 });
	}

	async offerIncluded(offered: boolean): Promise<void> {
		testStageOnly(this.env);
		await this.ctx.storage.put("test:includedOffered", offered);
	}

	#provider({ kind, url, key }: ProviderAccess): Provider | null {
		const address =
			kind === "custom" ? baseAddress(url, this.env.BETTER_AUTH_URL) : FIXED_ADDRESSES[kind];
		return address === null ? null : { kind, url: address, key };
	}

	async checkKey(access: ProviderAccess): Promise<KeyAnswer | { failure: ConnectFailure }> {
		const provider = this.#provider(access);
		if (!provider) return { failure: "AddressRefused" };
		const answer = await checkKey(this.env, provider);
		return typeof answer === "string" ? { failure: answer } : answer;
	}

	async listModels(connectionId: string): Promise<KeyAnswer["listed"] | null> {
		const connection = this.#connection(connectionId);
		if (!connection) return null;
		const { kind, url } = connection;
		const key = await this.#openKey(connection);
		const listed = await listModels(this.env, { kind, url, key });
		return typeof listed === "string" ? "none" : listed;
	}

	async connectProvider({
		models,
		...access
	}: NewConnection): Promise<{ id: string } | { failure: ConnectFailure }> {
		const provider = this.#provider(access);
		if (!provider) return { failure: "AddressRefused" };
		const [first] = models;
		if (!first) return { failure: "ModelUnknown" };
		const failure = await tryModel(this.env, provider, first);
		if (failure) return { failure };
		const { kind, url, key } = provider;
		const id = crypto.randomUUID();
		const sealed = await seal(this.env.CREDENTIALS_ENCRYPTION_KEY, key, this.#sealedFor(id, url));
		const { kv } = this.ctx.storage;
		kv.put<StoredConnection>(connectionKey(id), {
			kind,
			name: providerName(kind, url),
			url,
			models,
			key: sealed,
			connectedAt: new Date().toISOString(),
		});
		if (!kv.get("defaultPair")) kv.put<Pair>("defaultPair", { connectionId: id, model: first.id });
		await this.#wakeQueues();
		return { id };
	}

	async edit(
		connectionId: string,
		edit: ConnectionEdit,
	): Promise<{ saved: true } | { failure: ConnectFailure } | null> {
		const before = this.#connection(connectionId);
		if (!before) return null;
		const { kind } = before;
		const isMoved = edit.url !== before.url;
		if (isMoved && kind !== "custom") return { failure: "AddressRefused" };
		const url = isMoved ? baseAddress(edit.url, this.env.BETTER_AUTH_URL) : before.url;
		if (!url) return { failure: "AddressRefused" };
		if (url !== before.url && !edit.key) return { failure: "KeyRefused" };
		const [first] = edit.models;
		if (!first) return { failure: "ModelUnknown" };
		const key = edit.key ?? (await this.#openKey(before));
		const isTried = !edit.key && before.models.some((each) => each.id === first.id);
		const failure = isTried ? null : await tryModel(this.env, { kind, url, key }, first);
		if (failure) return { failure };
		const sealed = await seal(
			this.env.CREDENTIALS_ENCRYPTION_KEY,
			key,
			this.#sealedFor(connectionId, url),
		);
		const now = this.#connection(connectionId);
		if (!now) return null;
		if (now.key.data !== before.key.data) return this.edit(connectionId, edit);
		this.#keepEdit(connectionId, Boolean(edit.key), {
			kind,
			name: edit.name || providerName(kind, url),
			url,
			models: edit.models,
			key: sealed,
			connectedAt: now.connectedAt,
		});
		await this.#wakeQueues();
		return { saved: true };
	}

	#keepEdit(connectionId: string, isNewKey: boolean, connection: StoredConnection): void {
		const { kv } = this.ctx.storage;
		const isOffered = (model: string) => connection.models.some((each) => each.id === model);
		kv.put(connectionKey(connectionId), connection);
		const chosen = kv.get<Pair>("defaultPair");
		if (chosen?.connectionId === connectionId && !isOffered(chosen.model)) kv.delete("defaultPair");
		if (isNewKey) kv.put(heardKey(connectionId), new Date().toISOString());
		const fault = kv.get<StoredFault>(faultKey(connectionId));
		if (!fault) return;
		const [first] = connection.models;
		if (isNewKey) kv.delete(faultKey(connectionId));
		else if (first && !isOffered(fault.model)) {
			kv.put<StoredFault>(faultKey(connectionId), { ...fault, model: first.id });
		}
		void this.#wake(fault);
	}

	async chooseDefault(pair: Pair): Promise<boolean> {
		if (pair.connectionId === INCLUDED) {
			const included = await this.#includedModel();
			if (pair.model !== included?.name) return false;
			await this.ctx.storage.put("defaultPair", { connectionId: INCLUDED, model: included.name });
			await this.#wakeQueues();
			return true;
		}
		if (!this.#offered(pair)) return false;
		await this.ctx.storage.put("defaultPair", {
			connectionId: pair.connectionId,
			model: pair.model,
		});
		await this.#wakeQueues();
		return true;
	}

	async disconnect(connectionId: string): Promise<boolean> {
		if (!(await this.ctx.storage.delete(connectionKey(connectionId)))) return false;
		const defaultPair = await this.ctx.storage.get<Pair>("defaultPair");
		if (defaultPair?.connectionId === connectionId) await this.ctx.storage.delete("defaultPair");
		await this.#clearFault(connectionId);
		await this.ctx.storage.delete(heardKey(connectionId));
		return true;
	}

	async #clearFault(connectionId: string): Promise<void> {
		await this.ctx.storage.put(heardKey(connectionId), new Date().toISOString());
		const stored = await this.ctx.storage.get<StoredFault>(faultKey(connectionId));
		if (!stored) return;
		await this.ctx.storage.delete(faultKey(connectionId));
		void this.#wake(stored);
	}

	async grant(accountId: string, pair: Pair | null, waitingBot?: string): Promise<Grant> {
		const waiter = waitingBot && `waiting:${waitingBot}`;
		if (waiter) await this.ctx.storage.put(waiter, accountId);
		const grant = await this.#resolveGrant(pair);
		if (waiter && !("refused" in grant && grant.refused === "no-model")) {
			await this.ctx.storage.delete(waiter);
		}
		return grant;
	}

	async #wakeQueues(): Promise<void> {
		const waiting = await this.ctx.storage.list<string>({ prefix: "waiting:" });
		for (const [key, accountId] of waiting) {
			await this.ctx.storage.delete(key);
			this.ctx.waitUntil(this.#bot(key.slice("waiting:".length)).recover(accountId));
		}
	}

	async #resolveGrant(pair: Pair | null): Promise<Grant> {
		const included = await this.#includedModel();
		const wanted = pair ?? (await this.#defaultPair(included));
		if (wanted?.connectionId === INCLUDED) {
			if (!included) return { refused: "no-model", gone: "model" };
			const granted = { connectionId: INCLUDED, model: included.name };
			const stored = await this.ctx.storage.get<StoredFault>(faultKey(INCLUDED));
			if (stored) return { refused: "interrupted", pair: granted, fault: bare(stored) };
			return { pair: granted, included: included.id };
		}
		if (!wanted) return { refused: "no-model" };
		const connection = this.#connection(wanted.connectionId);
		if (!connection) return { refused: "no-model", gone: "connection" };
		const model = connection.models.find((each) => each.id === wanted.model);
		if (!model) return { refused: "no-model", gone: "model" };
		const granted = { connectionId: wanted.connectionId, model: model.id };
		const stored = await this.ctx.storage.get<StoredFault>(faultKey(granted.connectionId));
		if (stored) return { refused: "interrupted", pair: granted, fault: bare(stored) };
		const { kind, url } = connection;
		const key = await this.#openKey(connection);
		return { pair: granted, key, kind, url, model };
	}

	#offered({ connectionId, model }: Pair): boolean {
		return this.#connection(connectionId)?.models.some((each) => each.id === model) === true;
	}

	async #exists(connectionId: string): Promise<boolean> {
		return connectionId === INCLUDED
			? (await this.#includedModel()) !== null
			: this.#connection(connectionId) !== undefined;
	}

	async recordFault(
		accountId: string,
		botId: string | null,
		pair: Pair,
		fault?: Fault,
		metAt?: string,
	): Promise<Fault | null> {
		this.#failIfAsked("records");
		if (!(await this.#exists(pair.connectionId))) return null;
		if (pair.connectionId !== INCLUDED && !this.#offered(pair)) return null;
		const heard = await this.ctx.storage.get<string>(heardKey(pair.connectionId));
		if (metAt && heard && metAt <= heard) fault = undefined;
		const known = await this.ctx.storage.get<StoredFault>(faultKey(pair.connectionId));
		if (!known && !fault) return null;
		const stored: StoredFault = known ?? {
			state: "Throttled",
			accountId,
			model: pair.model,
			attempt: 0,
			probeAt: 0,
			bots: [],
		};
		if (fault) {
			stored.revision = crypto.randomUUID();
			if (fault.state !== stored.state) delete stored.resetsAt;
			stored.state = fault.state;
			if (fault.resetsAt) stored.resetsAt = fault.resetsAt;
		}
		if (botId && !stored.bots.includes(botId)) stored.bots.push(botId);
		if (!known) stored.probeAt = nextProbe(0, stored.resetsAt);
		await this.ctx.storage.put({
			[faultKey(pair.connectionId)]: stored,
			...(fault ? { [heardKey(pair.connectionId)]: metAt ?? new Date().toISOString() } : {}),
		});
		await this.#schedule().catch((error: unknown) => {
			console.error("A fault's probe wasn't scheduled, so its alarm is set again:", error);
			return this.#schedule();
		});
		return bare(stored);
	}

	async check(accountId: string, connectionId: string): Promise<ConnectionState | null> {
		if (!(await this.#exists(connectionId))) return null;
		const stored = await this.ctx.storage.get<StoredFault>(faultKey(connectionId));
		if (!stored) return "Connected";
		if (stored.state === "ReconnectNeeded") return stored.state;
		const { state } = await this.#probeOnce(connectionId, { ...stored, accountId });
		await this.#schedule();
		return state;
	}

	override async alarm(): Promise<void> {
		const faults = await this.ctx.storage.list<StoredFault>({ prefix: faultKey("") });
		const wakes: Promise<void>[] = [];
		for (const [name, stored] of faults) {
			if (!probed(stored) || stored.probeAt > Date.now()) continue;
			const { woken } = await this.#probeOnce(name.slice(faultKey("").length), stored);
			if (woken) wakes.push(woken);
		}
		await this.#apps.cleanUp();
		await this.#schedule();
		await Promise.all(wakes);
	}

	async #probeOnce(
		connectionId: string,
		stored: StoredFault,
	): Promise<{ state: ConnectionState; woken?: Promise<void> }> {
		const asked = new Date().toISOString();
		const outcome = await answered(
			connectionId === INCLUDED
				? await this.#probeIncluded(stored)
				: await this.#probeOwn(connectionId, stored),
			connectionId !== INCLUDED,
		);
		const latest = await this.ctx.storage.get<StoredFault>(faultKey(connectionId));
		if (!latest) return { state: "Connected" };
		if (latest.revision !== stored.revision || latest.attempt !== stored.attempt) {
			return { state: latest.state };
		}
		if (outcome) await this.ctx.storage.put(heardKey(connectionId), asked);
		if (outcome === "ok") {
			await this.ctx.storage.delete(faultKey(connectionId));
			return { state: "Connected", woken: this.#wake(latest) };
		}
		if (outcome && outcome.state !== latest.state) delete latest.resetsAt;
		if (outcome) Object.assign(latest, outcome);
		latest.attempt += 1;
		latest.probeAt = nextProbe(latest.attempt, latest.resetsAt);
		await this.ctx.storage.put(faultKey(connectionId), latest);
		return { state: latest.state };
	}

	#wake(stored: StoredFault): Promise<void> {
		const woken = Promise.all(
			stored.bots.map((botId) =>
				this.#bot(botId)
					.recover(stored.accountId)
					.catch((error: unknown) => console.error("A bot didn’t recover:", error)),
			),
		).then(() => {});
		this.ctx.waitUntil(woken);
		return woken;
	}

	failNext(faults: CredentialsFaults): void {
		testStageOnly(this.env);
		this.#faults = { alarms: 0, records: 0, ...faults };
	}

	#failIfAsked(of: keyof CredentialsFaults): void {
		if (!this.#faults[of]) return;
		this.#faults[of] -= 1;
		throw new Error(`The test stage failed one of Credentials' ${of}`);
	}

	async #schedule(planned = Infinity): Promise<void> {
		this.#failIfAsked("alarms");
		const faults = await this.ctx.storage.list<StoredFault>({ prefix: faultKey("") });
		const due = Math.min(
			planned,
			this.#apps.nextDue(),
			...[...faults.values()].filter(probed).map((stored) => stored.probeAt),
		);
		if (Number.isFinite(due)) await this.ctx.storage.setAlarm(due);
		else await this.ctx.storage.deleteAlarm();
	}

	async #probeOwn(
		connectionId: string,
		{ model: id }: StoredFault,
	): Promise<Response | "unreachable" | null> {
		const connection = this.#connection(connectionId);
		const model = connection?.models.find((each) => each.id === id);
		if (!connection || !model) return null;
		const { kind, url } = connection;
		const key = await this.#openKey(connection);
		const answer = await askModel(this.env, { kind, url, key }, model);
		return answer === "silent" || answer === "slow" ? "unreachable" : answer;
	}

	async #probeIncluded(stored: StoredFault): Promise<Response | "unreachable" | null> {
		if (!(await this.#includedModel())) return null;
		const body = JSON.stringify({ messages: [{ role: "user", content: PROBE }] });
		const response = await this.#sendIncluded(stored.accountId, body, {
			signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
		}).catch(() => "unreachable" as const);
		return response;
	}

	#bot(botId: string) {
		return this.env.BOT.getByName(botId);
	}

	async stored(): Promise<Record<string, unknown>> {
		testStageOnly(this.env);
		return Object.fromEntries(await this.ctx.storage.list());
	}

	async writeStored(records: Record<string, unknown>): Promise<void> {
		testStageOnly(this.env);
		await this.ctx.storage.put(records);
	}
}
