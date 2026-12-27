import { createAiBindingFetch } from "@earendil-works/pi-ai/api/cloudflare-ai-binding";
import { OPENCODE_MODELS as PI_OPENCODE_MODELS } from "@earendil-works/pi-ai/providers/opencode.models";
import { DurableObject } from "cloudflare:workers";
import * as z from "zod/mini";

import { AppConnections } from "./app-connections.ts";
import type { AppFailure, CatalogueAction, ChangeAnswer } from "./app-rpc.ts";
import { AppSessions } from "./app-sessions.ts";
import type {
	AppConnectRefusal,
	AppRepositories,
	AppReturn,
	ConnectRefusal,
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
import { type ConnectionState, INCLUDED, OPENCODE_MODELS, type Pair } from "./lib/model-access.ts";
import { faultOf } from "./lib/provider-fault.ts";
import { type CredentialsFaults, testStageOnly } from "./lib/test-stage.ts";
import type { AnsweredVia } from "./workspace-rpc.ts";

const OPENCODE = "https://opencode.ai/inference/openai/v1";
const completionRequest = z.record(z.string(), z.unknown());
const PROBE = "Reply with exactly one word: pong";

const INCLUDED_MODELS = [
	{ id: "@cf/deepseek-ai/deepseek-v4.1-flash-1017", name: "DeepSeek V4.1 Flash" },
] as const;

type IncludedModel = (typeof INCLUDED_MODELS)[number];

interface Sealed {
	iv: string;
	data: string;
}

interface StoredConnection {
	provider: "opencode";
	key: Sealed;
	connectedAt: string;
}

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

const answered = (answer: Response | "unreachable" | null): "ok" | Fault | null =>
	answer !== "unreachable" && answer?.ok ? "ok" : faultOf(answer);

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

async function askOpenCode(
	base: string,
	key: string,
	model: string,
): Promise<Response | "unreachable"> {
	const responses =
		Object.values(PI_OPENCODE_MODELS).find((each) => each.id === model)?.api === "openai-responses";
	const response = await fetch(`${base}/${responses ? "responses" : "chat/completions"}`, {
		method: "POST",
		signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
		headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
		body: JSON.stringify(
			responses
				? { model, input: PROBE, store: false }
				: { model, messages: [{ role: "user", content: PROBE }] },
		),
	}).catch(() => "unreachable" as const);
	if (response !== "unreachable") await response.body?.cancel();
	return response;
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

	async view(): Promise<ModelAccessView> {
		const opencode = await this.ctx.storage.get<StoredConnection>(connectionKey("opencode"));
		const included = await this.#includedModel();
		const health = async (connectionId: string) => {
			const stored = await this.ctx.storage.get<StoredFault>(faultKey(connectionId));
			return {
				state: stored?.state ?? ("Connected" as const),
				...(stored?.resetsAt ? { resetsAt: stored.resetsAt } : {}),
			};
		};
		const connections: ModelAccessView["connections"] = [];
		if (opencode) {
			connections.push({
				id: "opencode",
				provider: "opencode",
				...(await health("opencode")),
				models: OPENCODE_MODELS,
			});
		}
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

	async idleGrant(accountId: string, pair: Pair | null): Promise<Grant | { refused: "off" }> {
		if ((await this.ctx.storage.get(IDLE_ON)) !== true) return { refused: "off" };
		return this.#resolveGrant(accountId, pair);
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

	async #defaultIfNone(pair: Pair): Promise<void> {
		if (!(await this.ctx.storage.get("defaultPair"))) {
			await this.ctx.storage.put("defaultPair", pair);
		}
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

	async connectOpenCode(
		accountId: string,
		key: string,
		model: string,
	): Promise<{ connected: true } | { refused: ConnectRefusal }> {
		if (!OPENCODE_MODELS.includes(model)) return { refused: "unknown-model" };
		const answer = await askOpenCode(this.env.OPENCODE_BASE_URL ?? OPENCODE, key, model);
		if (answer !== "unreachable" && (answer.status === 401 || answer.status === 403)) {
			return { refused: "rejected" };
		}
		if (answer === "unreachable" || !answer.ok) return { refused: "unavailable" };
		const connection: StoredConnection = {
			provider: "opencode",
			key: await seal(this.env.CREDENTIALS_ENCRYPTION_KEY, key, `${accountId}:opencode`),
			connectedAt: new Date().toISOString(),
		};
		await this.ctx.storage.put(connectionKey("opencode"), connection);
		await this.#defaultIfNone({ connectionId: "opencode", model });
		await this.#clearFault("opencode");
		await this.#wakeQueues();
		return { connected: true };
	}

	async chooseDefault(pair: Pair): Promise<boolean> {
		if (pair.connectionId === INCLUDED) {
			const included = await this.#includedModel();
			if (pair.model !== included?.name) return false;
			await this.ctx.storage.put("defaultPair", { connectionId: INCLUDED, model: included.name });
			await this.#wakeQueues();
			return true;
		}
		const { connections } = await this.view();
		const connection = connections.find((each) => each.id === pair.connectionId);
		if (!connection?.models.includes(pair.model)) return false;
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
		const grant = await this.#resolveGrant(accountId, pair);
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

	async #resolveGrant(accountId: string, pair: Pair | null): Promise<Grant> {
		const included = await this.#includedModel();
		const wanted = pair ?? (await this.#defaultPair(included));
		if (wanted?.connectionId === INCLUDED) {
			if (!included) return { refused: "no-model" };
			const granted = { connectionId: INCLUDED, model: included.name };
			const stored = await this.ctx.storage.get<StoredFault>(faultKey(INCLUDED));
			if (stored) return { refused: "interrupted", pair: granted, fault: bare(stored) };
			return { pair: granted, included: included.id };
		}
		const opencode = await this.ctx.storage.get<StoredConnection>(connectionKey("opencode"));
		if (
			wanted?.connectionId !== "opencode" ||
			!opencode ||
			!OPENCODE_MODELS.includes(wanted.model)
		) {
			return { refused: "no-model" };
		}
		const granted = { connectionId: wanted.connectionId, model: wanted.model };
		const stored = await this.ctx.storage.get<StoredFault>(faultKey(granted.connectionId));
		if (stored) return { refused: "interrupted", pair: granted, fault: bare(stored) };
		const key = await open(
			this.env.CREDENTIALS_ENCRYPTION_KEY,
			opencode.key,
			`${accountId}:opencode`,
		);
		return { pair: granted, credential: { type: "api_key", key } };
	}

	async #exists(connectionId: string): Promise<boolean> {
		return connectionId === INCLUDED
			? (await this.#includedModel()) !== null
			: (await this.ctx.storage.get(connectionKey(connectionId))) !== undefined;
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
		const outcome = answered(
			connectionId === INCLUDED
				? await this.#probeIncluded(stored)
				: await this.#probeOpenCode(stored),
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

	async #probeOpenCode(stored: StoredFault): Promise<Response | "unreachable" | null> {
		const opencode = await this.ctx.storage.get<StoredConnection>(connectionKey("opencode"));
		if (!opencode) return null;
		const key = await open(
			this.env.CREDENTIALS_ENCRYPTION_KEY,
			opencode.key,
			`${stored.accountId}:opencode`,
		);
		return askOpenCode(this.env.OPENCODE_BASE_URL ?? OPENCODE, key, stored.model);
	}

	async #probeIncluded(stored: StoredFault): Promise<Response | "unreachable" | null> {
		if (!(await this.#includedModel())) return null;
		const body = JSON.stringify({ messages: [{ role: "user", content: PROBE }] });
		const response = await this.#sendIncluded(stored.accountId, body, {
			signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
		}).catch(() => "unreachable" as const);
		if (response !== "unreachable") await response.body?.cancel();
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
