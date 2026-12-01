import { Lifecycle, type LifecycleJobContext, type LifecycleJobOutcome } from "agents/lifecycle";
import { DurableObject } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import type {
	BotRpc,
	ConversationEvent,
	Fact,
	FactChange,
	FactEdit,
	FactSource,
	Found,
	History,
	LoggedMessage,
	MemoryMatch,
	Pending,
	Queued,
	ResumeAnswer,
	Turn,
	TurnEvent,
	TurnRefusal,
	TurnStatus,
	Untrusted,
} from "./bot-rpc.ts";
import {
	Conversation,
	type Earlier,
	historySearchTool,
	MessageLog,
	type Transport,
} from "./conversation.ts";
import { CoreMemory, memorySection, rememberTool, tidyPlan, tidyRequest } from "./core-memory.ts";
import type { Fault, Grant } from "./credentials-rpc.ts";
import { workspaceBot } from "./db/workspace-schema.ts";
import type { AuthEnv } from "./lib/auth.ts";
import { INCLUDED, type Pair } from "./lib/model-access.ts";
import { openaiFetch } from "./lib/openai-upstream.ts";
import { faultOf } from "./lib/provider-fault.ts";
import { type KeptConversation, testScreenshot, testStageOnly } from "./lib/test-stage.ts";
import {
	excerpt,
	MemoryFiles,
	memorySearchTool,
	searchMemory,
	writeFileTool,
} from "./memory-files.ts";
import { followedTool, sharedProfileSection, shareTool } from "./shared-profile.ts";
import type { OpenedPage } from "./workspace-rpc.ts";

type Granted = Exclude<Grant, { refused: unknown }>;
type Ended = Exclude<TurnStatus, "running">;

const encoder = new TextEncoder();

/** The most turns one `pending` call reads, within storage's limit on one `get`. */
const PENDING_LIMIT = 100;

/** How many of the owner's messages one page of history holds. */
const HISTORY_PAGE = 20;

/** The most matches one search of the conversation answers the owner. */
const FOUND_LIMIT = 100;

/** The tag on every page's conversation socket. */
const SOCKET = "conversation";

/** How often a joining page's first frame is read again while the conversation changes. */
const SYNC_TRIES = 5;

/** The most memory files one search of the bot's memory answers the owner. */
const MEMORY_FOUND_LIMIT = 50;

/** The job, and its function, that tidies the bot's memory once it has been idle long enough. */
const IDLE_TIDY = "idle-tidy";

/** How long a bot goes without a turn before it may tidy its memory: an hour. */
const IDLE_AFTER_MS = 60 * 60_000;

/** The longest an idle tidy-up waits for its model's answer. */
const TIDY_TIMEOUT_MS = 60_000;

/** The page `url` names, as a fact read there says it: its host and path. */
function pageOf(url: string): string {
	const { hostname, pathname } = new URL(url);
	return `${hostname}${pathname.replace(/\/+$/, "")}`;
}

/** The owner's message that turn `id` answers, as Ditto's log keeps it. */
const asked = (id: string, text: string, at: string): LoggedMessage => ({
	id,
	turnId: id,
	speaker: "owner",
	text,
	at,
});

const NOT_OPENED: Record<Extract<OpenedPage, { refused: unknown }>["refused"], string> = {
	stopped: "The shared computer is stopped, so no page was opened. The owner can start it.",
	"not-a-page": "That is not an http or https URL of a site, so no page was opened.",
	"not-a-member": "This bot is not a member of the workspace, so it can't use its computer.",
};

/** How a page load on the shared computer went, as the open_page tool tells the model. */
function describeOpened(opened: OpenedPage): string {
	if ("refused" in opened) return NOT_OPENED[opened.refused];
	if (opened.blocked.length > 0) {
		const hosts = opened.blocked.map((site) => site.host).join(", ");
		return `The page did not load: the shared computer blocked ${hosts}, which the owner has not allowed. A request to allow it is waiting for the owner.`;
	}
	if (opened.error) return `The page did not load: ${opened.error}`;
	return `The page loaded on the shared computer (HTTP ${opened.status ?? "status unknown"}).`;
}

/** The bot's reply in `turn`, once nothing more will be added to it, as Ditto's log keeps it. */
const answered = (turn: Turn): LoggedMessage => ({
	id: `${turn.id}:reply`,
	turnId: turn.id,
	speaker: "bot",
	text: turn.reply,
	at: turn.endedAt ?? turn.startedAt,
});

/**
 * One per bot, holding its one lifetime conversation and running its turns through Pi. Holds no
 * credential: each turn asks the account's Credentials object for the one its call needs, and
 * drops it afterwards.
 *
 * A turn its connection interrupts stays stored as `unfinished`, with its pair and the reply so
 * far, and messages sent meanwhile wait in `queue`. Once Credentials sees the connection answer
 * again, `recover` resumes that turn on its own pair and then runs the queue in order. Only the
 * owner's Resume (`resumeOn`) moves it to another pair first.
 *
 * Each open page holds a conversation socket. It is sent where things stand when it joins,
 * then every turn, reply piece and queued message as it happens, whoever sent it.
 */
export class Bot extends DurableObject<AuthEnv> implements BotRpc {
	readonly #conversation = new Conversation(
		{ openPage: (turnId, url) => this.#openPage(turnId, url) },
		{
			tools: [
				historySearchTool(
					() => this.#log,
					() => this.#running?.id,
				),
				rememberTool(
					() => this.#memory,
					() => this.#source(),
				),
				writeFileTool(
					() => this.#files,
					() => this.#source(),
				),
				memorySearchTool(
					(query, limit) => searchMemory(this.#memory, this.#files, query, limit),
					(source) => this.#read(this.#running?.id, source),
				),
				shareTool(
					() => this.#memory,
					() => this.#running?.id,
					async (fact, turnId) => {
						const shared = await this.#share(fact, turnId);
						return "refused" in shared ? shared.refused : undefined;
					},
				),
				followedTool(
					() => this.#sharedPreferences(),
					async (followed) => {
						const turnId = this.#running?.id;
						if (!turnId) return false;
						return this.#annotate(turnId, (turn) => ({
							followed: [
								...(turn.followed ?? []).filter((each) => each.text !== followed.text),
								followed,
							],
						}));
					},
				),
				// Test stage only, since nothing else puts an image in a conversation yet.
				...(this.env.TEST_HOOKS === "on" ? [testScreenshot] : []),
			],
			sections: [
				memorySection(() => this.#memory),
				sharedProfileSection(() => this.#sharedPreferences()),
			],
		},
	);
	/** The shared profile as the running turn read it, so its rounds don't read it again. */
	#shared: { turnId: string | undefined; preferences: Promise<string[]> } | null = null;
	readonly #log: MessageLog;
	readonly #memory: CoreMemory;
	readonly #files: MemoryFiles;
	/** The first thing a turn took in that isn't the owner's word, which what it saves keeps. */
	#untrusted: { turnId: string; source: Untrusted } | null = null;
	/** Settles once what an earlier version stored is carried forward. */
	#opened: Promise<void> | null = null;
	#running: { id: string; controller: AbortController } | null = null;
	/** The record of the turn running now, which its tools note things on as it runs. */
	#turn: Turn | null = null;
	/** Set while the bot resumes its unfinished turn and runs its queue. */
	#draining = false;
	/** A recovery that arrived while a live turn ran, started once it ends. */
	#recoverAfter: string | null = null;
	/** The turn an owner's Resume is moving to a new pair, while it runs there. */
	#resuming: string | null = null;
	/** Counts what the open pages were sent, so a page joining can tell it read a moving target. */
	#changes = 0;
	/** The idle tidy-up running now, which a turn stops before it starts. */
	#tidying: { controller: AbortController; done: Promise<unknown> } | null = null;
	/** Owns the object's alarm and sockets: Pi's wake, the idle tidy-up and the open pages. */
	readonly #lifecycle: Lifecycle<AuthEnv>;

	constructor(ctx: DurableObjectState, env: AuthEnv) {
		super(ctx, env);
		this.#log = new MessageLog(ctx.storage.sql);
		this.#memory = new CoreMemory(ctx.storage.sql);
		this.#files = new MemoryFiles(ctx.storage.sql);
		// The turn running now, by ID: one a new instance finds here was cut off.
		ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS ditto_live_turns (turn_id TEXT PRIMARY KEY)");
		const ours = (socket: WebSocket) => ctx.getTags(socket).includes(SOCKET);
		// Pi's wake: a turn an eviction cut off is settled once the object runs again.
		this.#lifecycle = Lifecycle.install(this)
			.use(this.#conversation.harness)
			// The gateway admits a page's socket; the page only listens on it.
			.use({
				onWebSocketUpgrade: ({ request }) => this.#join(request),
				onWebSocketMessage: ours,
				onWebSocketClose: ours,
				onWebSocketError: ours,
			});
	}

	/** Runs the bot's own due jobs: its idle tidy-up. */
	async onJob({ job }: LifecycleJobContext): Promise<LifecycleJobOutcome> {
		if (job.fn !== IDLE_TIDY) return undefined;
		const { payload } = job;
		const accountId =
			typeof payload === "object" && payload !== null && "accountId" in payload
				? payload.accountId
				: undefined;
		if (typeof accountId !== "string") return undefined;
		return this.#tidy(accountId);
	}

	onRequest(): Response {
		return Response.json({ object: "Bot" });
	}

	async send(
		accountId: string,
		message: string,
		key?: string,
	): Promise<
		{ stream: ReadableStream<Uint8Array> } | { queued: string } | { refused: TurnRefusal }
	> {
		await this.#open();
		// Storage reads hold other calls back, so a second send can't slip in before the claim.
		const waiting = this.#draining || (await this.#waiting());
		if (!waiting && this.#running) return { refused: "busy" };
		// Claimed before the first call out, so a second send can't start beside this one.
		const running = waiting ? null : { id: crypto.randomUUID(), controller: new AbortController() };
		if (running) {
			this.#running = running;
			// The owner is back: an idle tidy-up gives way to their turn.
			await this.#yieldTidy();
		}
		// The pair is resolved once, here: a change to it from now on reaches only the next turn.
		const override = (await this.ctx.storage.get<Pair>("override")) ?? null;
		const grant = await this.#grant(accountId, override);
		if (!running || "refused" in grant) {
			if (running) this.#running = null;
			// No model could ever run it, so it is refused even behind waiting work.
			if ("refused" in grant && grant.refused === "no-model") return { refused: "no-model" };
			return this.#enqueue(accountId, message, key);
		}
		const turn: Turn = {
			id: running.id,
			pair: grant.pair,
			message,
			reply: "",
			status: "running",
			startedAt: new Date().toISOString(),
		};
		await this.#begin(turn, {}, key);
		this.#log.append(asked(turn.id, message, turn.startedAt));

		const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
		const writer = writable.getWriter();
		// Never awaited: a reader that went away must not hold up the turn or its record.
		const emit = (event: TurnEvent) => {
			writer.write(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)).catch(() => {});
		};
		emit({ type: "start", turnId: turn.id, pair: turn.pair });
		void this.#run(accountId, turn, grant, running.controller.signal, emit).finally(() => {
			if (this.#running === running) this.#running = null;
			writer.close().catch(() => {});
			const recovering = this.#recoverAfter;
			this.#recoverAfter = null;
			if (recovering) void this.recover(recovering);
		});
		return { stream: readable };
	}

	async recover(accountId: string): Promise<void> {
		if (this.#draining || this.#running) {
			this.#recoverAfter = accountId;
			return;
		}
		this.#draining = true;
		try {
			do {
				this.#recoverAfter = null;
				await this.#drain(accountId);
			} while (this.#recoverAfter);
		} finally {
			this.#draining = false;
		}
	}

	async resumeOn(accountId: string, turnId: string, pair: Pair): Promise<ResumeAnswer> {
		const [unfinished, turn] = await Promise.all([
			this.ctx.storage.get<string>("unfinished"),
			this.ctx.storage.get<Turn>(`turn:${turnId}`),
		]);
		if (!turn) return "unknown";
		// A repeat, or a turn its own connection already carried on: nothing starts again.
		if (this.#resuming === turnId || turn.status !== "interrupted") return "resumed";
		if (unfinished !== turnId || this.#draining || this.#running) return "refused";
		// Claimed before the first call out, so a second Resume can't start it beside this one.
		this.#draining = true;
		this.#resuming = turnId;
		const release = () => {
			this.#draining = false;
			this.#resuming = null;
			if (this.#recoverAfter) this.ctx.waitUntil(this.recover(accountId));
		};
		try {
			const grant = await this.#grant(accountId, pair);
			if ("refused" in grant) {
				release();
				return "refused";
			}
			// The drain resumes the unfinished turn on whatever pair its record names.
			await this.ctx.storage.put(`turn:${turnId}`, { ...turn, pair: grant.pair });
		} catch (error) {
			release();
			throw error;
		}
		this.ctx.waitUntil(this.#drain(accountId).finally(release));
		return "resumed";
	}

	async pending(ids: string[]): Promise<Pending> {
		await this.#open();
		const names = ids.slice(0, PENDING_LIMIT).map((id) => `turn:${id}`);
		const unfinished = (await this.ctx.storage.get<string>("unfinished")) ?? null;
		if (unfinished && !names.includes(`turn:${unfinished}`)) names.push(`turn:${unfinished}`);
		const turns = await this.ctx.storage.get<Turn>(names);
		return {
			turns: [...turns.values()],
			unfinished,
			queue: (await this.ctx.storage.get<Queued[]>("queue")) ?? [],
		};
	}

	async history(before: number | null, reach?: number): Promise<History> {
		await this.#open();
		const { turnIds, earlier } = this.#log.turns(before, HISTORY_PAGE, reach);
		const turns: Turn[] = [];
		// Reaching far back reads more turns than storage gives in one `get`.
		for (let at = 0; at < turnIds.length; at += PENDING_LIMIT) {
			const ids = turnIds.slice(at, at + PENDING_LIMIT);
			const stored = await this.ctx.storage.get<Turn>(ids.map((id) => `turn:${id}`));
			turns.push(...ids.flatMap((id) => stored.get(`turn:${id}`) ?? []));
		}
		return { turns, earlier };
	}

	async search(query: string): Promise<Found> {
		await this.#open();
		return { messages: this.#log.search(query, FOUND_LIMIT) };
	}

	stop(): boolean {
		if (!this.#running) return false;
		this.#running.controller.abort();
		return true;
	}

	async override(): Promise<Pair | null> {
		return (await this.ctx.storage.get<Pair>("override")) ?? null;
	}

	async chooseOverride(accountId: string, pair: Pair | null): Promise<boolean> {
		if (pair === null) {
			await this.ctx.storage.delete("override");
			this.ctx.waitUntil(this.recover(accountId));
			return true;
		}
		const { connections, included } = await this.#credentials(accountId).view();
		const connection = connections.find((each) => each.id === pair.connectionId);
		const offered =
			pair.connectionId === INCLUDED
				? pair.model === included
				: Boolean(connection?.models.includes(pair.model));
		if (!offered) return false;
		await this.ctx.storage.put("override", { connectionId: pair.connectionId, model: pair.model });
		this.ctx.waitUntil(this.recover(accountId));
		return true;
	}

	memory(): Fact[] {
		return this.#memory.facts();
	}

	changeFact(id: string, change: FactEdit): { change: FactChange; facts: Fact[] } | null {
		const memory = this.#memory;
		const made =
			"edit" in change
				? memory.edit(id, change.edit)
				: "restore" in change
					? memory.restore(id, change.restore)
					: "confirm" in change
						? memory.confirm(id)
						: memory.forget(id);
		return made ? { change: made, facts: memory.facts() } : null;
	}

	undoFactChange(id: string): Fact[] | null {
		return this.#memory.undo(id) ? this.#memory.facts() : null;
	}

	searchMemory(query: string): MemoryMatch[] {
		return searchMemory(this.#memory, this.#files, query, MEMORY_FOUND_LIMIT).map((match) =>
			match.kind === "file" ? { ...match, text: excerpt(match.text, query.trim()) } : match,
		);
	}

	async shareFact(
		id: string,
		turnId: string,
	): Promise<{ shared: string } | { refused: string } | null> {
		await this.#open();
		const fact = this.#memory.facts().find((each) => each.id === id && !each.forgotten);
		const turn = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		if (!fact || fact.unverified || !turn) return null;
		const shared = await this.#share(fact, turnId);
		if ("refused" in shared) return shared;
		this.#memory.remove(fact.id);
		return shared;
	}

	async takeBack(
		fact: { text: string; source: FactSource },
		turnId: string,
	): Promise<{ kept: string } | { refused: string }> {
		await this.#open();
		const kept = this.#memory.keep(fact.text, fact.source);
		if ("refused" in kept) return kept;
		await this.#annotate(turnId, (turn) =>
			turn.shared ? { shared: { ...turn.shared, returned: kept.saved } } : {},
		);
		return { kept: kept.saved };
	}

	async stored(): Promise<Record<string, unknown>> {
		testStageOnly(this.env);
		return Object.fromEntries(await this.ctx.storage.list());
	}

	evict(): void {
		testStageOnly(this.env);
		this.ctx.abort("evicted by the test stage");
	}

	async writeStored(records: Record<string, unknown>): Promise<void> {
		testStageOnly(this.env);
		await this.ctx.storage.put(records);
	}

	async upgrade(): Promise<void> {
		testStageOnly(this.env);
		await this.#upgrade(true);
	}

	async conversation(): Promise<KeptConversation> {
		testStageOnly(this.env);
		await this.#open();
		return {
			log: this.#log.all(),
			transcript: await this.#conversation.transcript(),
			usage: await this.#conversation.usage(),
			images: await this.#conversation.images(),
		};
	}

	heldCredentials(): Promise<string[]> {
		testStageOnly(this.env);
		return this.#conversation.heldCredentials();
	}

	idleDue(): number | null {
		testStageOnly(this.env);
		return this.#lifecycle.jobs.get(IDLE_TIDY)?.time ?? null;
	}

	makeIdleDue(): Promise<boolean> {
		testStageOnly(this.env);
		return this.#lifecycle.jobs.reschedule(IDLE_TIDY, Date.now());
	}

	keepMemoryFile(name: string, text: string, source: Untrusted): boolean {
		testStageOnly(this.env);
		return "written" in this.#files.write(name, text, { ...source, at: new Date().toISOString() });
	}

	/** Where what the running turn saves comes from: the owner's message, unless it read otherwise. */
	#source(): FactSource | undefined {
		const turnId = this.#running?.id;
		if (!turnId) return undefined;
		const at = new Date().toISOString();
		const read = this.#untrusted?.turnId === turnId ? this.#untrusted.source : undefined;
		return read ? { ...read, turnId, at } : { kind: "message", turnId, at };
	}

	/** Notes that turn `turnId` took in `source`, unless it took in something untrusted already. */
	#read(turnId: string | undefined, source: Untrusted): void {
		if (turnId && this.#untrusted?.turnId !== turnId) this.#untrusted = { turnId, source };
	}

	/** This bot's ID: the name its object was reached by. */
	get #botId(): string {
		return this.ctx.id.name ?? this.ctx.id.toString();
	}

	#credentials(accountId: string) {
		return this.env.CREDENTIALS.getByName(accountId);
	}

	/**
	 * Accepts a page's conversation socket and sends it where things stand: the newest page, the
	 * turns named by `?ids=`, the unfinished turn and the queue. Read again while anything
	 * changed during the read, then accepted at once, so the page misses no change.
	 */
	async #join(request: Request): Promise<Response> {
		const ids = new URL(request.url).searchParams.get("ids")?.split(",").filter(Boolean) ?? [];
		let tries = 0;
		let seen: number;
		let synced: ConversationEvent;
		do {
			seen = this.#changes;
			const [page, pending] = await Promise.all([this.history(null), this.pending(ids)]);
			const more = pending.turns.filter((turn) => !page.turns.some((each) => each.id === turn.id));
			synced = { type: "sync", ...pending, turns: [...page.turns, ...more] };
		} while (seen !== this.#changes && ++tries < SYNC_TRIES);
		const { 0: client, 1: server } = new WebSocketPair();
		this.ctx.acceptWebSocket(server, [SOCKET]);
		server.send(JSON.stringify(synced));
		return new Response(null, { status: 101, webSocket: client });
	}

	/** Sends `event` to every open page. */
	#broadcast(event: ConversationEvent): void {
		this.#changes += 1;
		const frame = JSON.stringify(event);
		for (const socket of this.ctx.getWebSockets(SOCKET)) {
			try {
				socket.send(frame);
			} catch {
				// Closing: its page rejoins and is sent where things stand.
			}
		}
	}

	/**
	 * This bot's workspace, as the D1 projection names it, or null when none does. Its object
	 * checks the membership itself.
	 */
	async #workspace() {
		const [membership] = await drizzle(this.env.DB)
			.select({ workspaceId: workspaceBot.workspaceId })
			.from(workspaceBot)
			.where(eq(workspaceBot.botId, this.#botId));
		return membership ? this.env.WORKSPACE.getByName(membership.workspaceId) : null;
	}

	/**
	 * Passes `fact`, the owner's own, to Ditto for the workspace's shared profile, as the owner
	 * asked in turn `turnId`, and notes it on that turn for its card. Answers the shared fact's ID
	 * in the profile, or why not.
	 */
	async #share(fact: Fact, turnId: string): Promise<{ shared: string } | { refused: string }> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) {
				return { refused: "This bot belongs to no workspace, so it has no team to share with." };
			}
			const text = fact.versions.at(-1)?.text ?? "";
			const shared = await workspace.share(this.#botId, { text, source: fact.source }, turnId);
			if ("refused" in shared) return shared;
			await this.#annotate(turnId, () => ({ shared: { factId: shared.shared, text } }));
			return shared;
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			return { refused: `Ditto couldn't be reached: ${why}` };
		}
	}

	/**
	 * Notes `note(turn)` on turn `turnId`'s record, the running turn's as it runs, and shows open
	 * pages the turn as it now stands. False when the bot has no such turn.
	 */
	async #annotate(
		turnId: string,
		note: (turn: Turn) => Pick<Turn, "shared" | "followed">,
	): Promise<boolean> {
		const turn =
			this.#turn?.id === turnId ? this.#turn : await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		if (!turn) return false;
		Object.assign(turn, note(turn));
		await this.ctx.storage.put(`turn:${turnId}`, turn);
		this.#broadcast({ type: "turn", turn: { ...turn } });
		return true;
	}

	/**
	 * What every bot of the workspace follows, read once per turn. A profile that can't be read
	 * leaves the turn without it rather than failing it.
	 */
	#sharedPreferences(): Promise<string[]> {
		const turnId = this.#running?.id;
		if (!this.#shared || this.#shared.turnId !== turnId) {
			const read = async () => {
				const workspace = await this.#workspace();
				return workspace ? await workspace.sharedPreferences() : [];
			};
			this.#shared = {
				turnId,
				preferences: read().catch((error: unknown) => {
					console.error("The shared profile wasn't read:", error);
					return [];
				}),
			};
		}
		return this.#shared.preferences;
	}

	/** Asks this bot's workspace to load `url` on its shared computer for turn `turnId` (#49). */
	async #openPage(turnId: string, url: string): Promise<string> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) return NOT_OPENED["not-a-member"];
			const opened = await workspace.openPage(this.#botId, turnId, url);
			// The computer went to the page, so what the turn saves from now on may come from it.
			if (!("refused" in opened)) this.#read(turnId, { kind: "site", host: pageOf(url) });
			return describeOpened(opened);
		} catch (error) {
			return `The page could not be opened: ${error instanceof Error ? error.message : String(error)}`;
		}
	}

	/**
	 * Carries an earlier version's records forward and settles the turn an eviction cut off, once
	 * per instance before it runs any turn, again after a failure.
	 */
	#open(): Promise<void> {
		this.#opened ??= this.#upgrade(false)
			.then(() => this.#settle())
			.catch((error: unknown) => {
				this.#opened = null;
				throw error;
			});
		return this.#opened;
	}

	/**
	 * Stores `turn` as running, with `also`, and notes it as the live turn in the same write.
	 * Open pages see it start, the sender's under `key`.
	 */
	async #begin(turn: Turn, also: Record<string, unknown> = {}, key?: string): Promise<void> {
		this.ctx.storage.sql.exec(
			"INSERT OR IGNORE INTO ditto_live_turns (turn_id) VALUES (?)",
			turn.id,
		);
		await this.ctx.storage.put({ [`turn:${turn.id}`]: turn, ...also });
		this.#broadcast({ type: "turn", turn, key });
	}

	/**
	 * Ends the turn a cut-off instance left running: no turn runs in this one yet. The reply so
	 * far is all it says, unless it was carrying on the unfinished turn: that one waits to carry
	 * on again, behind whatever the owner sends next.
	 */
	async #settle(): Promise<void> {
		const live = this.ctx.storage.sql
			.exec<{ turn_id: string }>("SELECT turn_id FROM ditto_live_turns")
			.toArray();
		if (live.length === 0) return;
		const unfinished = await this.ctx.storage.get<string>("unfinished");
		for (const { turn_id: id } of live) {
			const turn = await this.ctx.storage.get<Turn>(`turn:${id}`);
			if (turn?.status === "running" && id === unfinished) {
				const waiting: Turn = { ...turn, status: "interrupted" };
				await this.ctx.storage.put(`turn:${id}`, waiting);
				this.#broadcast({ type: "turn", turn: waiting });
			} else if (turn?.status === "running") {
				const ended: Turn = { ...turn, status: "failed", endedAt: new Date().toISOString() };
				await this.ctx.storage.put(`turn:${id}`, ended);
				this.#broadcast({ type: "turn", turn: ended });
				if (ended.reply) this.#log.append(answered(ended));
				// Only what the model sees next is at stake, so it never holds the bot shut.
				await this.#conversation.keepCutOff(id, ended.reply).catch((error: unknown) => {
					console.error("A cut-off reply wasn't kept for the model:", error);
				});
			}
			this.ctx.storage.sql.exec("DELETE FROM ditto_live_turns WHERE turn_id = ?", id);
		}
	}

	/**
	 * Carries forward what the Bot stored before it kept a conversation: each turn's message and
	 * reply into Ditto's log, then the queue in order, and the earlier exchanges into Pi's new
	 * transcript. Each step writes nothing it wrote before, so a retry adds no second copy.
	 * `again` repeats the log's step even once the log holds messages.
	 */
	async #upgrade(again: boolean): Promise<void> {
		// What the earlier version stored. Its unfinished turn is still being answered: it reaches
		// the log and Pi when it ends, with its reply so far. Every other reply is final.
		const legacy = async () => {
			const stored = await this.ctx.storage.list<Turn>({ prefix: "turn:" });
			const [unfinished, queue] = await Promise.all([
				this.ctx.storage.get<string>("unfinished"),
				this.ctx.storage.get<Queued[]>("queue"),
			]);
			return {
				turns: [...stored.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt)),
				final: (turn: Turn) => turn.id !== unfinished,
				queue: queue ?? [],
			};
		};
		if (again || this.#log.empty()) {
			const { turns, final, queue } = await legacy();
			this.ctx.storage.transactionSync(() =>
				this.#log.append(
					...turns.flatMap((turn) => [
						asked(turn.id, turn.message, turn.startedAt),
						...(final(turn) && turn.reply ? [answered(turn)] : []),
					]),
					...queue.map((queued) => asked(queued.id, queued.message, queued.queuedAt)),
				),
			);
		}
		await this.#conversation.open(async (): Promise<Earlier[]> => {
			const { turns, final } = await legacy();
			return turns.filter(final);
		});
	}

	/**
	 * Asks Credentials for a grant, and once more on a fresh stub if the call broke: its object
	 * may have been reset after saving a rotation, and the saved token answers the retry.
	 */
	async #grant(accountId: string, pair: Pair | null, waitingBot?: string): Promise<Grant> {
		try {
			return await this.#credentials(accountId).grant(accountId, pair, waitingBot);
		} catch {
			return this.#credentials(accountId).grant(accountId, pair, waitingBot);
		}
	}

	/** Whether earlier work still waits: an unfinished turn, or anything queued. */
	async #waiting(): Promise<boolean> {
		const stored = await this.ctx.storage.get<unknown>(["unfinished", "queue"]);
		const queue = stored.get("queue") as Queued[] | undefined;
		return stored.has("unfinished") || Boolean(queue?.length);
	}

	/**
	 * Queues `message` behind the waiting work, then tries to recover: that registers the bot
	 * with Credentials while the connection still has a fault, and runs the work once it has none.
	 */
	async #enqueue(accountId: string, message: string, key?: string): Promise<{ queued: string }> {
		const queued: Queued = { id: crypto.randomUUID(), message, queuedAt: new Date().toISOString() };
		const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
		await this.ctx.storage.put("queue", [...queue, queued]);
		this.#log.append(asked(queued.id, message, queued.queuedAt));
		this.#broadcast({ type: "queued", queued, key });
		void this.recover(accountId);
		return { queued: queued.id };
	}

	/**
	 * Resumes the unfinished turn on its own pair, then starts each queued message as a turn on
	 * the pair the bot uses now, in order. Stops at the first turn its connection interrupts.
	 */
	async #drain(accountId: string): Promise<void> {
		await this.#open();
		const credentials = this.#credentials(accountId);
		for (;;) {
			const unfinishedId = await this.ctx.storage.get<string>("unfinished");
			const unfinished = unfinishedId
				? await this.ctx.storage.get<Turn>(`turn:${unfinishedId}`)
				: undefined;
			const next = unfinished ? undefined : (await this.ctx.storage.get<Queued[]>("queue"))?.[0];
			if (!unfinished && !next) return;

			// An unfinished turn keeps its pair; a queued message takes the pair the bot uses now.
			const pair = unfinished?.pair ?? (await this.ctx.storage.get<Pair>("override")) ?? null;
			const grant = await this.#grant(accountId, pair, next ? this.#botId : undefined);
			if ("refused" in grant) {
				// Still faulted: Credentials wakes the bot again.
				if (grant.refused === "interrupted") {
					if (!(await credentials.recordFault(accountId, this.#botId, grant.pair))) continue;
					return;
				}
				// Its connection is gone: the turn stays interrupted and no longer holds the queue, and
				// its reply so far is all it will say.
				if (unfinished) {
					await this.ctx.storage.delete("unfinished");
					if (unfinished.reply) this.#log.append(answered(unfinished));
					continue;
				}
				// Without a model, the queue waits.
				return;
			}
			let turn: Turn;
			if (unfinished) {
				turn = { ...unfinished, status: "running" };
				await this.#begin(turn);
			} else if (next) {
				turn = {
					id: next.id,
					pair: grant.pair,
					message: next.message,
					reply: "",
					status: "running",
					startedAt: new Date().toISOString(),
				};
				// Read again: a message may have been queued while the grant was out.
				const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
				await this.#begin(turn, {
					unfinished: turn.id,
					queue: queue.filter((queued) => queued.id !== next.id),
				});
			} else return;

			const running = { id: turn.id, controller: new AbortController() };
			this.#running = running;
			try {
				await this.#yieldTidy();
				const status = await this.#run(accountId, turn, grant, running.controller.signal, () => {});
				if (status === "interrupted") return;
			} finally {
				if (this.#running === running) this.#running = null;
			}
		}
	}

	/**
	 * Where the granted pair's requests go, holding only what the grant gave. `seen.fault` takes
	 * the fault a call met outside the provider's answer.
	 */
	#transport(accountId: string, grant: Granted, seen: { fault: Fault | null }): Transport {
		if ("included" in grant) {
			// Each request goes to the account's Credentials object, which adds what the gateway needs.
			const through = this.#credentials(accountId);
			return {
				provider: "cloudflare-workers-ai",
				model: grant.included,
				fetch: async (_url, init) =>
					through.included(typeof init?.body === "string" ? init.body : ""),
				tools: true,
			};
		}
		// A ChatGPT plan pair runs on Pi's `openai` provider against the plan-usage Responses
		// endpoint, never the Codex backend. Its grant is the access token alone, which Pi sends
		// as a bearer token exactly as it would an OAuth credential's.
		if (grant.pair.connectionId === "chatgpt") {
			const upstream = openaiFetch(this.env.OAUTH_UPSTREAM);
			let key = grant.credential.key;
			// A token OpenAI refuses before it expires gets one rotation and one more try.
			const fetch: typeof globalThis.fetch = async (input, init) => {
				const request = new Request(input, init);
				const response = await upstream(request.clone());
				if (response.status !== 401) return response;
				const replaced = await this.#credentials(accountId).replaceAccess(accountId, key);
				if (!replaced) return response;
				if ("fault" in replaced) {
					seen.fault = replaced.fault;
					return response;
				}
				await response.body?.cancel();
				key = replaced.key;
				const headers = new Headers(request.headers);
				headers.set("authorization", `Bearer ${key}`);
				return upstream(new Request(request, { headers }));
			};
			// Pi drops the fields the plan-usage flow rejects only for api.openai.com itself, so that
			// base URL stays as catalogued and the test stage reroutes through `fetch` instead.
			return {
				provider: "openai",
				model: grant.pair.model,
				credential: grant.credential,
				fetch,
				tools: false,
			};
		}
		return {
			provider: "opencode",
			model: grant.pair.model,
			credential: grant.credential,
			fetch: (input, init) => fetch(input, init),
			baseUrl: this.env.OPENCODE_BASE_URL,
			tools: false,
		};
	}

	/**
	 * Runs `turn` on its granted pair, continuing from the reply so far when it resumes. Saves
	 * the reply as it streams, so an interruption or an eviction keeps it.
	 */
	async #run(
		accountId: string,
		turn: Turn,
		grant: Granted,
		signal: AbortSignal,
		emit: (event: TurnEvent) => void,
	): Promise<Ended> {
		let status: Ended;
		let fault: Fault | null = null;
		// The provider's last answer, which says whether a failed call met a limit, an outage or
		// a refused key.
		const seen: { answer: Response | "unreachable" | null; fault: Fault | null } = {
			answer: null,
			fault: null,
		};
		// A limit or an outage holds the turn for its source; the included model has no connection
		// for the owner to reconnect, so anything else just fails its turn.
		const faultFrom = (error?: string) => {
			const found = seen.fault ?? faultOf(seen.answer, error);
			return "included" in grant && found?.state === "ReconnectNeeded" ? null : found;
		};
		this.#turn = turn;
		try {
			const transport = this.#transport(accountId, grant, seen);
			// Where requests go, watched for the provider's answer.
			const observed: typeof fetch = async (input, init) => {
				try {
					const response = await transport.fetch(input, init);
					seen.answer = response;
					return response;
				} catch (error) {
					if (!signal.aborted) seen.answer = "unreachable";
					throw error;
				}
			};
			const outcome = await this.#conversation.run(
				{ id: turn.id, message: turn.message, reply: turn.reply },
				{ ...transport, fetch: observed },
				signal,
				(text) => {
					const at = turn.reply.length;
					turn.reply += text;
					void this.ctx.storage.put(`turn:${turn.id}`, turn).catch(() => {});
					emit({ type: "delta", text });
					this.#broadcast({ type: "delta", turnId: turn.id, at, text });
				},
			);
			const failed = outcome.ended === "failed" ? outcome.error : null;
			if (failed !== null && !signal.aborted) fault = faultFrom(failed);
			status =
				signal.aborted || outcome.ended === "stopped"
					? "stopped"
					: fault
						? "interrupted"
						: failed !== null
							? "failed"
							: "completed";
			if (status === "failed") console.error("A turn failed:", failed);
		} catch (error) {
			if (!signal.aborted) fault = faultFrom(String(error));
			status = signal.aborted ? "stopped" : fault ? "interrupted" : "failed";
			if (status === "failed") console.error("A turn failed:", error);
		}
		if (fault) turn.interruption = fault.state;
		Object.assign(turn, { status, endedAt: new Date().toISOString() });
		if (this.#turn === turn) this.#turn = null;
		await this.ctx.storage.put(`turn:${turn.id}`, turn);
		this.ctx.storage.sql.exec("DELETE FROM ditto_live_turns WHERE turn_id = ?", turn.id);
		if (fault) {
			await this.ctx.storage.put("unfinished", turn.id);
			await this.#credentials(accountId).recordFault(accountId, this.#botId, turn.pair, fault);
		} else {
			await this.ctx.storage.delete("unfinished");
			if (turn.reply) this.#log.append(answered(turn));
		}
		emit({ type: "end", status });
		this.#broadcast({ type: "turn", turn });
		await this.#idleFromNow(accountId);
		return status;
	}

	/**
	 * Makes the bot's idle tidy-up due an hour from now, on `accountId`'s connections, in place
	 * of any due before. Whether it may call a model is the owner's choice, read once it is due.
	 */
	async #idleFromNow(accountId: string): Promise<void> {
		await this.#lifecycle.jobs
			.push({
				id: IDLE_TIDY,
				fn: IDLE_TIDY,
				time: Date.now() + IDLE_AFTER_MS,
				payload: { accountId },
			})
			.catch((error: unknown) => console.error("The idle tidy-up wasn't scheduled:", error));
	}

	/** Stops the idle tidy-up, if one runs, and waits until it has let go of the conversation. */
	async #yieldTidy(): Promise<void> {
		const tidying = this.#tidying;
		if (!tidying) return;
		tidying.controller.abort();
		await tidying.done;
	}

	/**
	 * Tidies the bot's memory once it has been idle for an hour, in one request on its own pair,
	 * if the owner lets idle bots do that: merges duplicates and drops stale facts, keeping each
	 * fact's source, audience and versions. Anything less than a whole, valid answer changes
	 * nothing. A turn that starts meanwhile stops it.
	 */
	async #tidy(accountId: string): Promise<LifecycleJobOutcome> {
		const busy = () => Boolean(this.#running || this.#draining || this.#tidying);
		// Not idle: a turn runs or waits. Its end makes the tidy-up due an hour later again.
		if (busy() || (await this.#waiting()) || busy()) {
			return { rescheduleAt: Date.now() + IDLE_AFTER_MS };
		}
		const facts = this.#memory.inUse();
		if (facts.length === 0) return undefined;
		const controller = new AbortController();
		let release = () => {};
		const done = new Promise<void>((resolve) => {
			release = resolve;
		});
		this.#tidying = { controller, done };
		try {
			const override = (await this.ctx.storage.get<Pair>("override")) ?? null;
			const grant = await this.#credentials(accountId).idleGrant(accountId, override);
			// Off, or the pair can't take a call now: nothing is sent until the next idle hour.
			if ("refused" in grant || controller.signal.aborted) return undefined;
			const answer = await this.#conversation.ask(
				this.#transport(accountId, grant, { fault: null }),
				tidyRequest(facts, new Date().toISOString().slice(0, 10)),
				AbortSignal.any([controller.signal, AbortSignal.timeout(TIDY_TIMEOUT_MS)]),
			);
			const plan = tidyPlan(answer, facts);
			if (!plan) {
				console.error("An idle tidy-up's answer wasn't one:", answer.slice(0, 500));
				return undefined;
			}
			// The owner changed the memory while the model read it: what it answered is out of date.
			if (
				controller.signal.aborted ||
				JSON.stringify(this.#memory.inUse()) !== JSON.stringify(facts)
			) {
				return undefined;
			}
			const tidied = this.ctx.storage.transactionSync(() => this.#memory.tidy(plan));
			await this.#credentials(accountId).tidied({
				botId: this.#botId,
				at: new Date().toISOString(),
				...tidied,
			});
			return undefined;
		} catch (error) {
			if (!controller.signal.aborted) console.error("An idle tidy-up failed:", error);
			return undefined;
		} finally {
			this.#tidying = null;
			release();
		}
	}
}
