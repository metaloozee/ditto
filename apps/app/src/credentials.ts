import { createAiBindingFetch } from "@earendil-works/pi-ai/api/cloudflare-ai-binding";
import { DurableObject } from "cloudflare:workers";
import * as z from "zod/mini";

import { AppConnections } from "./app-connections.ts";
import type { AppFailure, CatalogueAction, ChangeAnswer } from "./app-rpc.ts";
import { AppSessions } from "./app-sessions.ts";
import { BOT_ERASED } from "./bot-rpc.ts";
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
import { DeploymentBooks } from "./deployment-books.ts";
import { IncludedSpending } from "./included-spending.ts";
import { answerOrAbort } from "./lib/answer-or-abort.ts";
import type {
	ConnectedApp,
	ConnectReturn,
	Disconnected,
	OfferedApps,
	UnrevokedApp,
	WhyUnrevoked,
} from "./lib/apps.ts";
import type { AuthEnv } from "./lib/auth.ts";
import {
	type IncludedSource,
	includedSource,
	type OperatorModel,
} from "./lib/included-settings.ts";
import {
	type ConnectionState,
	INCLUDED,
	offeredPair,
	type Pair,
	withModelId,
} from "./lib/model-access.ts";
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
import { faultOf, limitReached, onOperatorsAccount } from "./lib/provider-fault.ts";
import {
	costOf,
	dearestRequest,
	type LimitScope,
	monthAfter,
	mostItCanCost,
	StreamedUsage,
	type TokensUsed,
	usageInAnswer,
} from "./lib/spending.ts";
import { type CredentialsFaults, type OfferedForTest, testStageOnly } from "./lib/test-stage.ts";
import { OpenRequests } from "./open-requests.ts";
import {
	askModel,
	checkKey,
	listModels,
	PROBE,
	type Provider,
	tryModel,
} from "./provider-check.ts";
import { ERROR_BODY_LIMIT, inOurWords, providerFetch, readUpTo } from "./provider-fetch.ts";
import { openCodeDefaults } from "./provider-model.ts";
import type { AnsweredVia } from "./workspace-rpc.ts";

const completionRequest = z.looseObject({
	model: z.string(),
	max_tokens: z.optional(z.number()),
	max_completion_tokens: z.optional(z.number()),
});
type CompletionRequest = z.infer<typeof completionRequest>;

interface IncludedRequest {
	model: string;
	body: string;
}

const LONGEST_PROBE_ANSWER = 256;

function capped(request: CompletionRequest, most: number): CompletionRequest {
	const { max_tokens, max_completion_tokens } = request;
	if (max_tokens === undefined) {
		return { ...request, max_completion_tokens: Math.min(max_completion_tokens ?? most, most) };
	}
	return {
		...request,
		max_tokens: Math.min(max_tokens, most),
		...(max_completion_tokens !== undefined && {
			max_completion_tokens: Math.min(max_completion_tokens, most),
		}),
	};
}

interface IncludedAsk {
	session?: string;
	askId: string;
	timeout?: AbortSignal;
	isProbe?: boolean;
}

const MAY_REFUSE_THE_OPERATOR = [401, 402, 403];

const includedUnavailable = () =>
	Response.json({ error: { message: "The included model isn't available" } }, { status: 503 });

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

type StoppedBots = Record<string, { wait: string; accountId: string }>;

const STOPPED_BOTS = "included:stopped-bots";
const LIMIT_CHECK_MS = 15 * 60_000;
const VIEWS_LOOK_AGAIN_MS = 15_000;
const ACCOUNTS_RETURN_WITHIN_MS = 60_000;

const IDLE_ON = "idle:on";
const IDLE_LAST = "idle:last";

const connectionKey = (connectionId: string) => `connection:${connectionId}`;
const faultKey = (source: string) => `fault:${source}`;
const heardKey = (source: string) => `heard:${source}`;

const INCLUDED_SOURCE = `${INCLUDED}:`;
const sourceOf = ({ connectionId, model }: Pair) =>
	connectionId === INCLUDED ? `${INCLUDED_SOURCE}${model}` : connectionId;
const includedIn = (source: string) =>
	source.startsWith(INCLUDED_SOURCE) ? source.slice(INCLUDED_SOURCE.length) : undefined;

const PROVIDER_TIMEOUT_MS = 15_000;
const PROBE_BASE_MS = 1000;
const PROBE_MAX_MS = 5 * 60_000;

function nextProbe(attempt: number, resetsAt: string | undefined, now = Date.now()): number {
	const backoff = Math.min(PROBE_BASE_MS * 2 ** attempt, PROBE_MAX_MS);
	return Math.max(now + backoff, resetsAt ? Date.parse(resetsAt) : 0);
}

const probed = (stored: StoredFault) => stored.state !== "ReconnectNeeded";

const bare = ({ state, resetsAt }: Fault): Fault => (resetsAt ? { state, resetsAt } : { state });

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
	if (!own) return onOperatorsAccount(fault);
	const isRequestsFault = REFUSED_ONLY_THE_REQUEST.includes(answer.status);
	return isRequestsFault && fault?.state !== "OutOfCredit" ? "ok" : fault;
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
	readonly #waking = new Set<string>();
	#lookedAt = 0;
	readonly #spending = new IncludedSpending({
		kv: this.ctx.storage.kv,
		books: new DeploymentBooks(this.env.DB),
		accountId: () => this.#accountId(),
		limits: () => {
			const { accountLimit, deploymentLimit, models = [] } = this.#included() ?? {};
			const dearest = Math.max(0, ...models.map(dearestRequest));
			return { account: accountLimit, deployment: deploymentLimit, dearestRequest: dearest };
		},
		scheduleReport: () => this.#schedule(),
		changed: () => void this.#limitReached(),
	});
	readonly #open = new OpenRequests((id, cost) => this.#settle(id, cost));
	readonly #apps = new AppConnections(
		this.ctx.storage,
		this.env,
		() => this.#accountId(),
		(due) => this.#schedule(due),
		(workspaceId) => this.env.WORKSPACE.getByName(workspaceId),
		(connection) => this.#appSessions.forget(connection),
	);
	readonly #configured = includedSource(this.env, this.env.BETTER_AUTH_URL);
	readonly #appSessions: AppSessions = new AppSessions(this.ctx.storage.kv, this.#apps);

	constructor(ctx: DurableObjectState, env: AuthEnv) {
		super(ctx, env);
		this.#forgetChatGPTPlan();
		this.#keepIncludedFaultByModel();
		this.#spending.countWhatAResetCutOff();
		this.#limitReached();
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

	#keepIncludedFaultByModel(): void {
		const { kv } = this.ctx.storage;
		const fault = kv.get<StoredFault>(faultKey(INCLUDED));
		if (!fault) return;
		const pair = withModelId({ connectionId: INCLUDED, model: fault.model });
		kv.put<StoredFault>(faultKey(sourceOf(pair)), { ...fault, model: pair.model });
		kv.delete(faultKey(INCLUDED));
		kv.delete(heardKey(INCLUDED));
	}

	#limitReached(): LimitScope | undefined {
		const reached = this.#spending.reached();
		if (!reached) this.#wakeStoppedBots();
		return reached;
	}

	async #lookForRoom(): Promise<void> {
		this.#lookedAt = Date.now();
		await this.#spending.look();
	}

	#nextMonth(): Date {
		return monthAfter(this.#spending.month().month);
	}

	#limitFault(spendingLimit: LimitScope): Fault {
		return { state: "Throttled", resetsAt: this.#nextMonth().toISOString(), spendingLimit };
	}

	#nextLimitCheck(): number {
		const spread =
			this.#spending.reached() === "deployment" ? Math.random() * ACCOUNTS_RETURN_WITHIN_MS : 0;
		return Math.min(Date.now() + LIMIT_CHECK_MS, this.#nextMonth().getTime() + spread);
	}

	#wakeStoppedBots(): void {
		const { kv } = this.ctx.storage;
		const stopped = kv.get<StoppedBots>(STOPPED_BOTS) ?? {};
		for (const [botId, { wait, accountId }] of Object.entries(stopped)) {
			if (this.#waking.has(wait)) continue;
			this.#waking.add(wait);
			const woken = this.#bot(botId)
				.recover(accountId)
				.catch((error: unknown) => {
					if (!(error instanceof Error && error.message.includes(BOT_ERASED))) throw error;
				})
				.then(() => {
					const { [botId]: still, ...others } = kv.get<StoppedBots>(STOPPED_BOTS) ?? {};
					if (still?.wait === wait) kv.put(STOPPED_BOTS, others);
				})
				.catch((error: unknown) => console.error("A stopped bot is woken again later:", error))
				.finally(() => this.#waking.delete(wait));
			this.ctx.waitUntil(woken);
		}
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
		if (Date.now() - this.#lookedAt > VIEWS_LOOK_AGAIN_MS) await this.#lookForRoom();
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
		const included = this.#included()?.models.map(({ id, name }) => {
			const source = sourceOf({ connectionId: INCLUDED, model: id });
			const isDown =
				this.ctx.storage.kv.get<StoredFault>(faultKey(source))?.state === "Unavailable";
			return { id, name, ...(isDown && { unavailable: true }) };
		});
		const defaultPair = this.#defaultPair();
		const shown =
			defaultPair?.connectionId === INCLUDED ||
			connections.some((each) => each.id === defaultPair?.connectionId);
		return {
			connections,
			defaultPair: shown ? defaultPair : null,
			...(included && { included: { models: included, ...this.#monthView() } }),
		};
	}

	#monthView(): Omit<NonNullable<ModelAccessView["included"]>, "models"> {
		const reached = this.#limitReached();
		const limit = this.#included()?.accountLimit;
		return {
			used: this.#spending.month().spent,
			...(limit !== undefined && { limit }),
			...(reached && { reached }),
			resetsAt: this.#nextMonth().toISOString(),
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

	#included(): IncludedSource | null {
		const source = this.env.TEST_HOOKS === "on" ? this.#limitedForTest() : this.#configured;
		if (source?.through !== "workers-ai") return source;
		const retired = this.ctx.storage.kv.get<string[]>("included:retired") ?? [];
		const models = source.models.filter(({ id }) => !retired.includes(id));
		return this.env.AI && models.length > 0 ? { ...source, models } : null;
	}

	#limitedForTest(): IncludedSource | null {
		const source = this.#offeredForTest();
		const accountLimit = this.ctx.storage.kv.get<number>("test:limit:account");
		const deploymentLimit = this.ctx.storage.kv.get<number>("test:limit:deployment");
		return (
			source && {
				...source,
				...(accountLimit !== undefined && { accountLimit }),
				...(deploymentLimit !== undefined && { deploymentLimit }),
			}
		);
	}

	#offeredForTest(): IncludedSource | null {
		const offered = this.ctx.storage.kv.get<OfferedForTest>("test:includedOffered") ?? false;
		if (typeof offered === "boolean") {
			return offered ? includedSource({ INCLUDED_MODEL: "on" }, this.env.BETTER_AUTH_URL) : null;
		}
		if (this.#configured?.through !== "provider") return null;
		const models = this.#configured.models.filter(({ id }) => offered.includes(id));
		return models.length > 0 ? { ...this.#configured, models } : null;
	}

	#includes(model: string): boolean {
		return this.#included()?.models.some(({ id }) => id === model) === true;
	}

	#defaultPair(): Pair | null {
		const chosen = this.ctx.storage.kv.get<Pair>("defaultPair");
		return chosen ? withModelId(chosen) : null;
	}

	#accountId(): string {
		const accountId = this.ctx.id.name;
		if (!accountId) throw new Error("Credentials is reached by its account ID");
		return accountId;
	}

	async included(body: string, askId: string, session?: string): Promise<Response> {
		return this.#sendIncluded(completionRequest.parse(JSON.parse(body)), { askId, session });
	}

	async stopIncluded(askId: string): Promise<void> {
		this.#open.stop(askId, "The bot stopped this request");
	}

	async #sendIncluded(asked: CompletionRequest, ask: IncludedAsk): Promise<Response> {
		const source = this.#included();
		const model = source?.models.find(({ id }) => id === asked.model);
		if (!source || !model) return includedUnavailable();
		const longestAnswer = ask.isProbe
			? Math.min(LONGEST_PROBE_ANSWER, model.maxTokens)
			: model.maxTokens;
		const request = { model: model.id, body: JSON.stringify(capped(asked, longestAnswer)) };
		const { askId } = ask;
		const stopped = this.#open.open(askId);
		const signal = ask.timeout ? AbortSignal.any([stopped, ask.timeout]) : stopped;
		const mostCost = mostItCanCost(request.body, model, longestAnswer);
		const reservation = await this.#spending.reserve(askId, mostCost);
		if (reservation !== "reserved") {
			this.#open.close(askId);
			if (reservation === "uncounted") return includedUnavailable();
			return limitReached(reservation, this.#nextMonth());
		}
		if (signal.aborted) {
			this.#settle(askId, 0);
			throw signal.reason;
		}
		let response: Response;
		try {
			response = await answerOrAbort(
				() =>
					source.through === "workers-ai"
						? this.#askWorkersAi(request, signal, ask.session)
						: this.#askOperatorsProvider(source, request, signal),
				signal,
			);
		} catch (error) {
			this.#settle(askId);
			if (source.through === "workers-ai") throw error;
			console.error("The included models' provider didn't answer");
			return includedUnavailable();
		}
		if (response.ok) return this.#counted(response, askId, model);
		this.#settle(askId, 0);
		const { status } = response;
		if (!MAY_REFUSE_THE_OPERATOR.includes(status)) return response;
		await response.body?.cancel();
		if (!ask.isProbe && (await this.#probeIncluded(request.model)).ok) {
			return Response.json(
				{ error: { message: "The provider refused the request." } },
				{ status: 400 },
			);
		}
		console.error(`The included models' provider refused the operator with status ${status}`);
		return includedUnavailable();
	}

	#settle(reservation: string, cost?: number): void {
		this.#open.close(reservation);
		this.#spending.settle(reservation, cost);
		this.ctx.waitUntil(this.#spending.catchUp());
		this.#limitReached();
	}

	async #counted(response: Response, reservation: string, model: OperatorModel): Promise<Response> {
		const settleWith = (used: TokensUsed | undefined) =>
			this.#settle(reservation, used && costOf(used, model.prices));
		const settleWhole = (used: TokensUsed | undefined) => {
			if (!used) console.error(`${model.id} reported no usage, so its answer counts in full`);
			settleWith(used);
		};
		const { status, headers } = response;
		if (!response.body || !headers.get("content-type")?.includes("event-stream")) {
			try {
				const body = await response.text();
				settleWhole(usageInAnswer(body));
				return new Response(body, { status, headers });
			} catch (error) {
				this.#settle(reservation);
				throw error;
			}
		}
		const usage = new StreamedUsage();
		this.#open.costs(reservation, () => {
			const used = usage.ofWholeAnswer();
			return used && costOf(used, model.prices);
		});
		const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>({
			transform: (chunk, controller) => {
				this.#open.heard(reservation);
				usage.read(chunk);
				controller.enqueue(chunk);
			},
			flush: () => settleWhole(usage.ofWholeAnswer()),
		});
		const passed = response.body.pipeTo(writable);
		this.ctx.waitUntil(passed.catch(() => settleWith(usage.ofWholeAnswer())));
		return new Response(readable, { status, headers });
	}

	async #askWorkersAi(
		{ model, body }: IncludedRequest,
		signal: AbortSignal,
		session?: string,
	): Promise<Response> {
		if (!this.env.AI) return includedUnavailable();
		const response = await createAiBindingFetch(this.env.AI)(
			`https://workers-binding.ai/ai-gateway/gateways/${this.env.AI_GATEWAY_ID}/workers-ai/v1/chat/completions`,
			{
				method: "POST",
				signal,
				headers: {
					"content-type": "application/json",
					"cf-aig-metadata": JSON.stringify({ dittoAccount: this.#accountId() }),
					...(session ? { "x-session-affinity": session } : {}),
				},
				body,
			},
		);
		if (response.status !== 410) return response;
		await response.body?.cancel();
		const { kv } = this.ctx.storage;
		const retired = kv.get<string[]>("included:retired") ?? [];
		kv.put("included:retired", [...new Set([...retired, model])]);
		return includedUnavailable();
	}

	async #askOperatorsProvider(
		{ url, key }: IncludedSource & { through: "provider" },
		{ model, body }: IncludedRequest,
		signal: AbortSignal,
	): Promise<Response> {
		const response = await providerFetch(this.env, url)(`${url}/chat/completions`, {
			method: "POST",
			signal,
			headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
			body,
		});
		if (!response.ok) {
			console.error(
				`The included models' provider answered ${model} with status ${response.status}`,
			);
		}
		return inOurWords(response);
	}

	async offerIncluded(offered: OfferedForTest): Promise<void> {
		testStageOnly(this.env);
		await this.ctx.storage.put("test:includedOffered", offered);
	}

	async limitIncluded(scope: LimitScope, microDollars: number | null): Promise<void> {
		testStageOnly(this.env);
		this.#lookedAt = 0;
		if (microDollars === null) await this.ctx.storage.delete(`test:limit:${scope}`);
		else await this.ctx.storage.put(`test:limit:${scope}`, microDollars);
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
			const offered = offeredPair(
				{ connections: [], included: this.#included() ?? undefined },
				pair,
			);
			if (!offered) return false;
			await this.ctx.storage.put("defaultPair", offered);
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
		this.#wakeStoppedBots();
		const waiting = await this.ctx.storage.list<string>({ prefix: "waiting:" });
		for (const [key, accountId] of waiting) {
			await this.ctx.storage.delete(key);
			this.ctx.waitUntil(this.#bot(key.slice("waiting:".length)).recover(accountId));
		}
	}

	async #resolveGrant(pair: Pair | null): Promise<Grant> {
		const wanted = pair ? withModelId(pair) : this.#defaultPair();
		if (wanted?.connectionId === INCLUDED) {
			if (this.#limitReached() === "deployment") await this.#lookForRoom();
			return this.#grantIncluded(wanted);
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

	#grantIncluded(wanted: Pair): Grant {
		const source = this.#included();
		const pair = offeredPair({ connections: [], included: source ?? undefined }, wanted);
		if (!source || !pair) return { refused: "no-model", gone: "model" };
		const reached = this.#limitReached();
		if (reached) return { refused: "interrupted", pair, fault: this.#limitFault(reached) };
		const stored = this.ctx.storage.kv.get<StoredFault>(faultKey(sourceOf(pair)));
		if (stored) return { refused: "interrupted", pair, fault: bare(stored) };
		if (source.through === "workers-ai") return { pair, included: "workers-ai" };
		const model = source.models.find(({ id }) => id === pair.model);
		if (!model) return { refused: "no-model", gone: "model" };
		const { id, contextWindow, maxTokens } = model;
		return { pair, included: { url: source.url, model: { id, contextWindow, maxTokens } } };
	}

	#offered({ connectionId, model }: Pair): boolean {
		if (connectionId === INCLUDED) return this.#includes(model);
		return this.#connection(connectionId)?.models.some((each) => each.id === model) === true;
	}

	async recordFault(
		accountId: string,
		botId: string | null,
		met: Pair,
		fault?: Fault,
		metAt?: string,
	): Promise<Fault | null> {
		this.#failIfAsked("records");
		const pair = withModelId(met);
		if (!this.#offered(pair)) return null;
		const reached = pair.connectionId === INCLUDED && this.#limitReached();
		if (reached) return this.#waitForTheMonth(reached, botId, accountId);
		if (fault?.spendingLimit) return null;
		const source = sourceOf(pair);
		const heard = await this.ctx.storage.get<string>(heardKey(source));
		if (metAt && heard && metAt <= heard) fault = undefined;
		const known = await this.ctx.storage.get<StoredFault>(faultKey(source));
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
			[faultKey(source)]: stored,
			...(fault ? { [heardKey(source)]: metAt ?? new Date().toISOString() } : {}),
		});
		await this.#scheduleAgainIfLost();
		return bare(stored);
	}

	async #waitForTheMonth(
		reached: LimitScope,
		botId: string | null,
		accountId: string,
	): Promise<Fault> {
		const { kv } = this.ctx.storage;
		if (botId) {
			const stopped = kv.get<StoppedBots>(STOPPED_BOTS) ?? {};
			const wait = crypto.randomUUID();
			kv.put<StoppedBots>(STOPPED_BOTS, { ...stopped, [botId]: { wait, accountId } });
			await this.#scheduleAgainIfLost();
		}
		return this.#limitFault(reached);
	}

	#scheduleAgainIfLost(): Promise<void> {
		return this.#schedule().catch((error: unknown) => {
			console.error("A fault's probe wasn't scheduled, so its alarm is set again:", error);
			return this.#schedule();
		});
	}

	async check(accountId: string, connectionId: string): Promise<ConnectionState | null> {
		if (connectionId === INCLUDED) return this.#checkIncluded(accountId);
		if (!this.#connection(connectionId)) return null;
		const stored = await this.ctx.storage.get<StoredFault>(faultKey(connectionId));
		if (!stored) return "Connected";
		if (stored.state === "ReconnectNeeded") return stored.state;
		const { state } = await this.#probeOnce(connectionId, { ...stored, accountId });
		await this.#schedule();
		return state;
	}

	async #checkIncluded(accountId: string): Promise<ConnectionState | null> {
		if (!this.#included()) return null;
		await this.#lookForRoom();
		const faults = await this.ctx.storage.list<StoredFault>({ prefix: faultKey(INCLUDED_SOURCE) });
		const probes = await Promise.all(
			[...faults].map(([name, stored]) =>
				this.#probeOnce(name.slice(faultKey("").length), { ...stored, accountId }),
			),
		);
		await this.#schedule();
		await this.#wakeQueues();
		if (this.#limitReached()) return "Throttled";
		return probes.find(({ state }) => state !== "Connected")?.state ?? "Connected";
	}

	override async alarm(): Promise<void> {
		await this.#spending.catchUp();
		this.#limitReached();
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
		source: string,
		stored: StoredFault,
	): Promise<{ state: ConnectionState; woken?: Promise<void> }> {
		const asked = new Date().toISOString();
		const model = includedIn(source);
		if (model !== undefined && !this.#includes(model)) {
			await this.ctx.storage.delete(faultKey(source));
			return { state: "Unavailable", woken: this.#wake(stored) };
		}
		if (model !== undefined && this.#limitReached()) {
			return this.#probeAfterTheLimit(source, stored);
		}
		const outcome = await answered(
			model === undefined
				? await this.#probeOwn(source, stored)
				: await this.#probeIncluded(model).catch(() => "unreachable" as const),
			model === undefined,
		);
		if (outcome !== "ok" && outcome?.spendingLimit) {
			return this.#probeAfterTheLimit(source, stored);
		}
		const latest = await this.ctx.storage.get<StoredFault>(faultKey(source));
		if (!latest) return { state: "Connected" };
		if (latest.revision !== stored.revision || latest.attempt !== stored.attempt) {
			return { state: latest.state };
		}
		if (outcome) await this.ctx.storage.put(heardKey(source), asked);
		if (outcome === "ok") {
			await this.ctx.storage.delete(faultKey(source));
			return { state: "Connected", woken: this.#wake(latest) };
		}
		if (outcome && outcome.state !== latest.state) delete latest.resetsAt;
		if (outcome) Object.assign(latest, outcome);
		latest.attempt += 1;
		latest.probeAt = nextProbe(latest.attempt, latest.resetsAt);
		await this.ctx.storage.put(faultKey(source), latest);
		return { state: latest.state };
	}

	#probeAfterTheLimit(source: string, { state }: StoredFault): { state: ConnectionState } {
		const { kv } = this.ctx.storage;
		const latest = kv.get<StoredFault>(faultKey(source));
		if (!latest) return { state: "Connected" };
		kv.put<StoredFault>(faultKey(source), { ...latest, probeAt: this.#nextLimitCheck() });
		return { state };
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
		const stopped = this.ctx.storage.kv.get<StoppedBots>(STOPPED_BOTS) ?? {};
		const due = Math.min(
			planned,
			Object.keys(stopped).length > 0 ? this.#nextLimitCheck() : Infinity,
			this.#spending.nextReport(),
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

	async #probeIncluded(model: string): Promise<Response> {
		const answer = await this.#sendIncluded(
			{ model, messages: [{ role: "user", content: PROBE }] },
			{
				askId: crypto.randomUUID(),
				timeout: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
				isProbe: true,
			},
		);
		if (!answer.ok) return answer;
		await answer.text();
		return new Response(null, { status: answer.status });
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
