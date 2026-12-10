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
	MovedFact,
	Pending,
	Queued,
	ResumeAnswer,
	Turn,
	TurnEvent,
	TurnRefusal,
	TurnShare,
	TurnSiteRequest,
	TurnStatus,
	Untrusted,
} from "./bot-rpc.ts";
import { refOf, searched, sharesOf } from "./bot-rpc.ts";
import {
	Conversation,
	type Earlier,
	historySearchTool,
	MessageLog,
	quotesUntrustedTurn,
	type Transport,
} from "./conversation.ts";
import { CoreMemory, memorySection, rememberTool, tidyPlan, tidyRequest } from "./core-memory.ts";
import type { Fault, Grant } from "./credentials-rpc.ts";
import { workspaceBot } from "./db/workspace-schema.ts";
import { readVerdict, REVIEW_ACTION, reviewPrompt } from "./lib/action-review.ts";
import type { AuthEnv } from "./lib/auth.ts";
import { INCLUDED, type Pair } from "./lib/model-access.ts";
import { openaiFetch } from "./lib/openai-upstream.ts";
import { faultOf } from "./lib/provider-fault.ts";
import { READ_SITE_LIST, readSiteList } from "./lib/site-list.ts";
import { SITE_SETS } from "./lib/site-sets.ts";
import { type KeptConversation, testScreenshot, testStageOnly } from "./lib/test-stage.ts";
import {
	excerpt,
	MemoryFiles,
	memorySearchTool,
	quotesUnverified,
	searchMemory,
	writeFileTool,
} from "./memory-files.ts";
import { followedTool, sharedProfileSection, shareTool } from "./shared-profile.ts";
import type {
	ActedOnScreen,
	ActionApproval,
	BlockedSite,
	GatedAction,
	GatedOutcome,
	OpenedPage,
	Published,
	ReadSiteList,
	ShellJob,
	SignInAsked,
	SignInRequest,
	Verdict,
	WorkspaceRpc,
} from "./workspace-rpc.ts";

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

/** The job function that carries on a paused turn once the owner answered its site request. */
const CARRY_ON = "carry-on";

/** How long an answer waits before it looks again while another turn holds the bot. */
const CARRY_ON_BUSY_MS = 5_000;

/**
 * How long an answer waits when something else must make it run: its pair's connection is
 * limited, or an interrupted turn goes first. A recovered connection, or the end of the bot's
 * next turn, tries it sooner.
 */
const CARRY_ON_FALLBACK_MS = 60 * 60_000;

/** An owner's answer that a paused turn waits on, as its carry-on job keeps it. */
interface CarryOn {
	accountId: string;
	request: BlockedSite;
}

/**
 * The storage key naming the turn the owner's take-over refused a screen action in, which
 * waits for their hand-back once its run ends, or once an eviction cuts the run off.
 */
const HELD_OFF = "heldOff";

/** How a paused turn carries on once what it waits for comes, as `#carryOnPaused` runs it. */
interface Resumption<W, C> {
	/** What paused `turn` still waits for, or null once it no longer waits for it. */
	waits: (turn: Turn) => W | null;
	/** What came as it stands, read once the grant is in, or the job's outcome without it. */
	came: () => Promise<{ came: C } | { outcome: LifecycleJobOutcome }>;
	/** Runs `turn` on, the bot claimed for it. */
	carry: (turn: Turn, waited: W, came: C, grant: Granted, signal: AbortSignal) => Promise<void>;
}

/** For a carry-on whose turn needs only to know that what it waited for came. */
const NOTHING_TO_READ = async () => ({ came: undefined });

/** The owner's hand-back that a turn their take-over paused waits on, as its job keeps it. */
interface ScreenBack {
	accountId: string;
	task: string;
}

function isScreenBack(payload: unknown): payload is ScreenBack {
	if (typeof payload !== "object" || payload === null) return false;
	const { accountId, task } = payload as Partial<Record<keyof ScreenBack, unknown>>;
	return typeof accountId === "string" && typeof task === "string";
}

function isCarryOn(payload: unknown): payload is CarryOn {
	if (typeof payload !== "object" || payload === null) return false;
	const { accountId, request } = payload as Partial<Record<keyof CarryOn, unknown>>;
	return (
		typeof accountId === "string" &&
		typeof request === "object" &&
		request !== null &&
		typeof (request as Partial<BlockedSite>).task === "string" &&
		typeof (request as Partial<BlockedSite>).host === "string"
	);
}

/** The page `url` names, as a fact read there says it: its host and path. */
function pageOf(url: string): string {
	const { hostname, pathname } = new URL(url);
	return `${hostname}${pathname.replace(/\/+$/, "")}`;
}

/** The owner's message that turn `id` answers, as Ditto's log keeps it. */
const ownerMessage = (id: string, text: string, at: string): LoggedMessage => ({
	id,
	turnId: id,
	speaker: "owner",
	text,
	at,
});

const NOT_OPENED: Record<Extract<OpenedPage, { refused: unknown }>["refused"], string> = {
	stopped: "The shared computer is stopped, so no page was opened. The owner can start it.",
	"not-a-page":
		"That is not an http or https URL of a site on its usual port, so no page was opened.",
	"not-a-member": "This bot is not a member of the workspace, so it can't use its computer.",
};

/** How a page load on the shared computer went, as the open_page tool tells the model. */
function describeOpened(opened: OpenedPage): string {
	if ("refused" in opened) return NOT_OPENED[opened.refused];
	const hosts = (status: BlockedSite["status"]) =>
		opened.blocked
			.filter((site) => site.status === status)
			.map((site) => site.host)
			.join(", ");
	const waiting = hosts("pending");
	if (waiting) {
		return `The page did not load: the shared computer blocked ${waiting}, which the owner has not allowed. A request to allow it is waiting for the owner, and this task waits for their answer.`;
	}
	const declined = hosts("declined");
	if (declined) {
		return `The page did not load: the shared computer blocked ${declined}, which the owner chose not to allow for this task.`;
	}
	// Allowed, yet refused: what the owner allowed hadn't reached the filter, or didn't cover it.
	const stillBlocked = hosts("allowed");
	if (stillBlocked) return `The page did not load: the shared computer blocked ${stillBlocked}.`;
	if (opened.error) return `The page did not load: ${opened.error}`;
	return `The page loaded through the shared computer's filter: the site answered HTTP ${opened.status ?? "with no status"}. This only shows the site can be reached: the page is not open in the computer's browser.`;
}

const NOT_ON_SCREEN: Record<Extract<ActedOnScreen, { refused: unknown }>["refused"], string> = {
	stopped:
		"The shared computer is stopped, so nothing happened on your screen. The owner can start it.",
	"not-a-member": "This bot is not a member of the workspace, so it can't use its computer.",
	"not-an-action": "That is not an action your screen takes, so nothing happened.",
	"taken-over":
		"The owner has taken over your screen, so nothing happened on it. This task waits until they hand it back.",
	"read-first":
		"The owner had your screen since your last look, so nothing happened. Read the screen first: it may show another page now.",
};

const NOT_SIGNED_IN: Record<Extract<SignInAsked, { refused: unknown }>["refused"], string> = {
	stopped:
		"The shared computer is stopped, so there is nothing to sign in on. The owner can start it.",
	"not-a-member": "This bot is not a member of the workspace, so it can't use its computer.",
	"not-an-origin":
		"That is not one exact https origin, such as https://www.linkedin.com, so the owner wasn't asked.",
	"private-sessions-unavailable":
		"The shared computer can't hold private sign-ins right now, so the owner wasn't asked to sign in.",
};

const NOT_PUBLISHED: Record<Extract<Published, { refused: unknown }>["refused"], string> = {
	stopped: "The shared computer is stopped, so the file was not published. The owner can start it.",
	"not-a-member": "This bot is not a member of the workspace, so it can't use its computer.",
	"not-a-file": "The file was not published.",
	"too-large": "The file was not published: it is larger than 100 MiB.",
	"computer-refused": "The shared computer refused to read it, so the file was not published.",
	"upload-failed":
		"The upload failed, so the file was not published and there is no link. Publishing it again may work.",
};

/** The job function that carries on a turn the owner's take-over paused, once they hand back. */
const SCREEN_BACK = "screen-back";

/** The job function that carries on a turn paused on an approval request, once it's answered. */
const APPROVAL_BACK = "approval-back";

/** The job function that carries on a turn whose sign-in request the owner answered Not now. */
const SIGN_IN_BACK = "sign-in-back";

/** The owner's Not now that a turn paused on its sign-in request waits on, as its job keeps it. */
interface SignInBack {
	accountId: string;
	request: SignInRequest;
}

function isSignInBack(payload: unknown): payload is SignInBack {
	if (typeof payload !== "object" || payload === null) return false;
	const { accountId, request } = payload as Partial<Record<keyof SignInBack, unknown>>;
	return (
		typeof accountId === "string" &&
		typeof request === "object" &&
		request !== null &&
		typeof (request as Partial<SignInRequest>).task === "string" &&
		typeof (request as Partial<SignInRequest>).origin === "string"
	);
}

/** What the model is told when its turn carries on after the owner chose not to sign in. */
function notSignedIn({ message, startedAt }: Turn, { origin }: SignInRequest): string {
	const quoted = message.length > TASK_QUOTED ? `${message.slice(0, TASK_QUOTED)}…` : message;
	return `The owner chose Not now for signing in to ${origin}, in the task they gave you at ${startedAt}, in this message:\n"""\n${quoted}\n"""\nThey did not sign in. Carry on with that task without it if you can, or stop; either way, say which.`;
}

/** The owner's answer that a turn paused on its approval request waits on, as its job keeps it. */
interface ApprovalBack {
	accountId: string;
	approval: ActionApproval;
}

function isApprovalBack(payload: unknown): payload is ApprovalBack {
	if (typeof payload !== "object" || payload === null) return false;
	const { accountId, approval } = payload as Partial<Record<keyof ApprovalBack, unknown>>;
	return (
		typeof accountId === "string" &&
		typeof approval === "object" &&
		approval !== null &&
		typeof (approval as Partial<ActionApproval>).id === "string" &&
		typeof (approval as Partial<ActionApproval>).task === "string"
	);
}

/** The longest a shell command's answer waits for it to end before the model reads it. */
const SHELL_WAIT_SECONDS = 30;

/** The longest the reviewer takes before the owner is asked instead. */
const REVIEW_TIMEOUT_MS = 30_000;

/** What the shell tool tells the model when its command didn't run. */
const NOT_RUN: Partial<Record<Extract<GatedOutcome, { refused: unknown }>["refused"], string>> = {
	stopped: "The shared computer is stopped, so the command didn't run. The owner can start it.",
	"not-a-member": "This bot is not a member of the workspace, so it can't use its computer.",
	"not-an-action": "That is not a command the shell runs.",
	"taken-over":
		"The owner has taken over the shared computer's screen, so the command didn't run. Try again once they hand it back.",
	denied: "The owner's rules never allow this command, so it didn't run. Don't try it another way.",
	declined:
		"The owner declined this command in this task, so it didn't run. Don't run it again; carry on without it or ask the owner.",
	expired:
		"The owner didn't answer the approval request for this command in time, so it didn't run.",
	"computer-refused": "The shared computer refused it, so it didn't happen.",
	"no-login": "There is no saved login for that origin.",
	"not-approved-site": "That origin isn't one of the approved sites.",
	"wrong-page": "None of the browser's tabs is on that origin: open its sign-in page first.",
	"private-sessions-unavailable":
		"The shared computer can't hold private sign-ins right now, so nothing was filled.",
};

/** How a shell job went, for the model. */
function describeJob(job: ShellJob): string {
	const state =
		job.state === "running"
			? `It is still running: read it again with job "${job.job}".`
			: job.state === "exited"
				? `It exited with code ${job.exit}.`
				: job.state === "timed-out"
					? "It ran out of time and was stopped, with everything it started."
					: "It was stopped.";
	const output = job.output === "" ? "It printed nothing." : `Its output:\n${job.output}`;
	const blocked = job.blocked?.length
		? `The shared computer's filter blocked ${job.blocked.join(", ")}. Use open_page on the address to ask the owner to allow it.`
		: "";
	return [
		state,
		blocked,
		job.truncated ? "Its output was long: only its start and end are kept." : "",
		output,
	]
		.filter(Boolean)
		.join("\n");
}

/** What the model is told when its turn carries on after the owner answered its approval request. */
function approvalAnswer({ message, startedAt }: Turn, approval: ActionApproval): string {
	const quoted = message.length > TASK_QUOTED ? `${message.slice(0, TASK_QUOTED)}…` : message;
	const { action } = approval;
	const what =
		action.kind === "shell"
			? `the command:\n"""\n${action.command}\n"""`
			: `filling your saved login on ${action.origin}`;
	const answer =
		approval.status === "approved"
			? "approved"
			: approval.status === "declined"
				? "declined"
				: "did not answer in time for";
	const next =
		approval.status === "approved"
			? "Run it again now, exactly as it was, then carry on."
			: "It did not run. Don't try it again: carry on without it, or tell the owner what you need.";
	return `The owner ${answer} ${what}\nThis was in the task they gave you at ${startedAt}, in this message:\n"""\n${quoted}\n"""\n${next}`;
}

/** What the model is told when its turn carries on after the owner handed the screen back. */
function handedBack({ message, startedAt }: Turn): string {
	const quoted = message.length > TASK_QUOTED ? `${message.slice(0, TASK_QUOTED)}…` : message;
	return `The owner handed your screen back, in the task they gave you at ${startedAt}, in this message:\n"""\n${quoted}\n"""\nWhat you tried on the screen while they had it did not happen. The screen may show another page now: read it before anything else, then carry on with that task only.`;
}

/** How an action on the bot's screen went, as the use_screen tool tells the model. */
function describeActed(acted: Exclude<ActedOnScreen, { refused: unknown }>): string {
	const lines = [`The screen shows ${acted.url}${acted.title ? `, titled "${acted.title}"` : ""}.`];
	if (acted.decision === "deny") {
		lines.push(
			"The shared computer's filter blocked that site, so the screen shows its refusal. Use open_page on the address to ask the owner to allow it.",
		);
	}
	if (acted.error) lines.push(`The browser reported: ${acted.error}`);
	if (acted.text !== undefined) lines.push(`The page reads:\n${acted.text}`);
	return lines.join("\n");
}

/** What the owner allowed in answer to the request for `host`, as the model is told. */
function allowedBy({ host, answer }: BlockedSite): string {
	if (answer?.kind === "all") return `every site, ${host} included`;
	if (answer?.kind === "set") {
		const name = SITE_SETS.find((set) => set.id === answer.set)?.name ?? answer.set;
		return `${host} with the site set ${name}`;
	}
	if (answer?.kind === "list") {
		const count = answer.hosts.length;
		return `a list of ${count} ${count === 1 ? "site" : "sites"}`;
	}
	return host;
}

/** What the model is told when the owner answered Not now to the request for `host`. */
const notNow = (host: string) =>
	`The owner chose Not now for ${host}, so the shared computer still can't reach it. Carry on with the task without it if you can, or stop; either way, say which.`;

/** The most of a paused task's message the model is reminded of when it carries on. */
const TASK_QUOTED = 1_000;

/**
 * Which task an answer is about, as the model is told before it: the owner's message that
 * started it, so two tasks paused on one host are told apart.
 */
function aboutTask({ message, startedAt }: Turn, host: string): string {
	const quoted = message.length > TASK_QUOTED ? `${message.slice(0, TASK_QUOTED)}…` : message;
	return `The owner answered your request to reach ${host} in the task they gave you at ${startedAt}, in this message:\n"""\n${quoted}\n"""\nCarry on with that task only.`;
}

/**
 * The bot's reply in `turn` from position `from`, once nothing more will be added to it, as
 * Ditto's log keeps it. A paused turn's reply is logged up to its pause, then from there on.
 */
const botReply = (turn: Turn, from = 0): LoggedMessage => ({
	id: from ? `${turn.id}:reply:${from}` : `${turn.id}:reply`,
	turnId: turn.id,
	speaker: "bot",
	text: turn.reply.slice(from),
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
		{
			openPage: (turnId, url) => this.#openPage(turnId, url),
			useScreen: (turnId, action) => this.#useScreen(turnId, action),
			shell: (turnId, sent) => this.#shell(turnId, sent),
			fillLogin: (turnId, origin) => this.#fillLogin(turnId, origin),
			askToSignIn: (turnId, origin) => this.#askToSignIn(turnId, origin),
			publish: (turnId, path) => this.#publish(turnId, path),
		},
		{
			tools: [
				historySearchTool(
					() => this.#log,
					() => this.#running?.id,
					(turnIds) => this.#quoted(turnIds),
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
					() => this.#source(),
					async (fact, turnId) => {
						const shared = await this.#moveToTeam(fact, turnId);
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
				...(this.env.TEST_HOOKS === "on"
					? [
							// Unsure who holds the screen, it takes no screenshot.
							testScreenshot(async () =>
								this.#workspace().then(
									async (workspace) => (await workspace?.screenHeld()) ?? false,
									() => true,
								),
							),
						]
					: []),
			],
			sections: [
				memorySection(() => this.#memory),
				sharedProfileSection(() => this.#sharedPreferences()),
			],
			// Unverified notes, and earlier replies that may repeat them, reach the model only in
			// the turn that searched, which that marks.
			untrusted: (message) => quotesUnverified(message) || quotesUntrustedTurn(message),
		},
	);
	/** The bot's own facts on their way to the shared profile, each move under way once. */
	readonly #moving = new Map<string, Promise<{ shared: string } | { refused: string }>>();
	/** Set while a pasted list is read, which takes the conversation's one transport. */
	#reading = false;
	/** The shared profile as the running turn read it, so its rounds don't read it again. */
	#shared: { turnId: string | undefined; preferences: Promise<string[]> } | null = null;
	readonly #log: MessageLog;
	readonly #memory: CoreMemory;
	readonly #files: MemoryFiles;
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
	/** The site requests the page loads of turn `turnId` raised, which pause it once its run ends. */
	#raised: { turnId: string; requests: { host: string; url: string }[] } | null = null;
	/** The approval request a turn's command waits on, which pauses it once its run ends. */
	#asked: { turnId: string; approval: string } | null = null;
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

	/** Runs the bot's own due jobs: its idle tidy-up, and carrying on a paused turn. */
	async onJob({ job }: LifecycleJobContext): Promise<LifecycleJobOutcome> {
		const { payload } = job;
		if (job.fn === CARRY_ON) return isCarryOn(payload) ? this.#carryOn(payload) : undefined;
		if (job.fn === SCREEN_BACK)
			return isScreenBack(payload) ? this.#screenBack(payload) : undefined;
		if (job.fn === APPROVAL_BACK) {
			return isApprovalBack(payload) ? this.#approvalBack(payload) : undefined;
		}
		if (job.fn === SIGN_IN_BACK && isSignInBack(payload)) {
			const { accountId, request } = payload;
			return this.#carryOnPaused(accountId, request.task, {
				waits: (turn) => (turn.waitsForScreen ? true : null),
				came: NOTHING_TO_READ,
				carry: this.#telling(accountId, (turn) => notSignedIn(turn, request)),
			});
		}
		if (job.fn !== IDLE_TIDY) return undefined;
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
		if (!waiting && (this.#running || this.#reading)) return { refused: "busy" };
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
			...(key ? { key } : {}),
		};
		await this.#begin(turn, {}, key);
		this.#log.append(ownerMessage(turn.id, message, turn.startedAt));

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
			else this.#carryOnSoon();
		});
		return { stream: readable };
	}

	async recover(accountId: string): Promise<void> {
		if (this.#draining || this.#running || this.#reading) {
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
			this.#carryOnSoon();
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
		if (unfinished !== turnId || this.#draining || this.#running || this.#reading) {
			return "refused";
		}
		// Claimed before the first call out, so a second Resume can't start it beside this one.
		this.#draining = true;
		this.#resuming = turnId;
		const release = () => {
			this.#draining = false;
			this.#resuming = null;
			if (this.#recoverAfter) this.ctx.waitUntil(this.recover(accountId));
			else this.#carryOnSoon();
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
		// A fact on its way to the shared profile goes with the wording it had.
		if (this.#moving.has(id)) return null;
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
		const fact = this.#memory.changedBy(id);
		if (fact === undefined || this.#moving.has(fact)) return null;
		return this.#memory.undo(id) ? this.#memory.facts() : null;
	}

	searchMemory(query: string): MemoryMatch[] {
		// Quoted as matched: quote marks around the whole query only mark it as a phrase.
		const needle = searched(query);
		return searchMemory(this.#memory, this.#files, query, MEMORY_FOUND_LIMIT).map((match) =>
			match.kind === "file" ? { ...match, text: excerpt(match.text, needle) } : match,
		);
	}

	async idleSoon(accountId: string): Promise<void> {
		if (this.#lifecycle.jobs.get(IDLE_TIDY)) return;
		await this.#idleFromNow(accountId);
	}

	async siteRequestChanged(accountId: string, request: BlockedSite): Promise<void> {
		this.#broadcast({ type: "site", request });
		// Kept as a job, so the answer outlives an eviction; Undo takes it back before it runs.
		const id = `${CARRY_ON}:${request.task}:${request.host}`;
		if (request.status === "pending") await this.#lifecycle.jobs.cancel(id);
		else {
			const payload: CarryOn = { accountId, request };
			await this.#lifecycle.jobs.push({ id, fn: CARRY_ON, time: Date.now(), payload });
		}
	}

	async screenHandedBack(accountId: string, task: string): Promise<void> {
		// Kept as a job, so the hand-back outlives an eviction; one per task, however often told.
		const payload: ScreenBack = { accountId, task };
		await this.#lifecycle.jobs.push({
			id: `${SCREEN_BACK}:${task}`,
			fn: SCREEN_BACK,
			time: Date.now(),
			payload,
		});
	}

	async signInAnswered(accountId: string, request: SignInRequest): Promise<void> {
		this.#broadcast({ type: "sign-in", request });
		// A hand-back carries the task on itself; Not now does here. Kept as a job, so the answer
		// outlives an eviction.
		if (request.status !== "declined") return;
		const payload: SignInBack = { accountId, request };
		await this.#lifecycle.jobs.push({
			id: `${SIGN_IN_BACK}:${request.task}`,
			fn: SIGN_IN_BACK,
			time: Date.now(),
			payload,
		});
	}

	async approvalAnswered(accountId: string, approval: ActionApproval): Promise<void> {
		this.#broadcast({ type: "approval", approval });
		// Kept as a job, so the answer outlives an eviction; one per task, however often told.
		const payload: ApprovalBack = { accountId, approval };
		await this.#lifecycle.jobs.push({
			id: `${APPROVAL_BACK}:${approval.task}`,
			fn: APPROVAL_BACK,
			time: Date.now(),
			payload,
		});
	}

	async readSiteList(accountId: string, text: string): Promise<ReadSiteList | { refused: string }> {
		// The reading takes the conversation's one transport, so it claims the bot as a turn
		// does, before its first call out: nothing else starts until it lets go.
		if (this.#running || this.#draining || this.#tidying || this.#reading) {
			return { refused: "Ditto is busy with a reply. Try again once it ends." };
		}
		this.#reading = true;
		try {
			const override = (await this.ctx.storage.get<Pair>("override")) ?? null;
			const grant = await this.#grant(accountId, override);
			if ("refused" in grant) return { refused: "Ditto has no model to read the list with now." };
			const transport = this.#transport(accountId, grant, { fault: null });
			const prompt = { system: READ_SITE_LIST, prompt: text };
			const answer = await this.#conversation.ask(transport, prompt, AbortSignal.timeout(60_000));
			const read = readSiteList(answer);
			return read ?? { refused: "Ditto couldn’t read that as sites. Try one site per line." };
		} catch (error) {
			console.error("A pasted list wasn't read:", error);
			return { refused: "Ditto couldn’t read the list. Try again." };
		} finally {
			this.#reading = false;
			// What waited for the bot runs now.
			const recovering = this.#recoverAfter;
			if (recovering) this.ctx.waitUntil(this.recover(recovering));
			else this.#carryOnSoon();
		}
	}

	async shareFact(
		id: string,
		turnId: string,
	): Promise<{ shared: string } | { refused: string } | null> {
		await this.#open();
		// Under way from another page: the same move.
		const moving = this.#moving.get(id);
		if (moving) return moving;
		const turn = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		const fact = this.#memory.facts().find((each) => each.id === id && !each.forgotten);
		if (!fact) {
			// Shared again already, from this page or another: the same shared fact, as the turn
			// notes it now.
			const now = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
			const again = (now ? sharesOf(now) : []).find(
				(share) => share.from === id && !share.returned,
			);
			return again ? { shared: again.factId } : null;
		}
		const shares = turn ? sharesOf(turn) : [];
		// Only the fact an undone share from this turn gave back: its card offers Share again.
		if (fact.unverified || !shares.some((share) => share.returned === id)) return null;
		return this.#moveToTeam(fact, turnId);
	}

	async takeBack(
		sharedId: string,
		fact: MovedFact,
		turnId: string,
	): Promise<{ kept: string } | { refused: string }> {
		await this.#open();
		// Kept with the fact in one write, so a retry finds the fact it kept the first time.
		const taken = `taken:${sharedId}`;
		const { kv } = this.ctx.storage;
		const kept =
			kv.get<string>(taken) ??
			this.ctx.storage.transactionSync(() => {
				const saved = this.#memory.keep(fact);
				if ("saved" in saved) kv.put(taken, saved.saved);
				return saved;
			});
		if (typeof kept !== "string" && "refused" in kept) return kept;
		const returned = typeof kept === "string" ? kept : kept.saved;
		await this.#annotate(turnId, (turn) => {
			const shares = sharesOf(turn);
			if (!shares.some((share) => share.factId === sharedId)) return {};
			return {
				shares: shares.map((share) => (share.factId === sharedId ? { ...share, returned } : share)),
			};
		});
		return { kept: returned };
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

	carryOnsWaiting(): number {
		testStageOnly(this.env);
		return this.#lifecycle.jobs.list().filter((job) => job.fn === CARRY_ON).length;
	}

	keepMemoryFile(name: string, text: string, source: Untrusted): boolean {
		testStageOnly(this.env);
		return "written" in this.#files.write(name, text, { ...source, at: new Date().toISOString() });
	}

	/**
	 * Where what the running turn saves comes from: the owner's message, unless it read otherwise.
	 * What an earlier turn read is no longer in front of the model, so it marks no later turn.
	 */
	#source(): FactSource | undefined {
		const turnId = this.#running?.id;
		if (!turnId) return undefined;
		const at = new Date().toISOString();
		const read = this.#turn?.id === turnId ? this.#turn.read : undefined;
		return read ? { ...read, turnId, at } : { kind: "message", turnId, at };
	}

	/**
	 * Marks the running turn with what any of turns `turnIds` took in, as a history search quotes
	 * them to it: their replies may repeat it. Whether any took in anything.
	 */
	async #quoted(turnIds: string[]): Promise<boolean> {
		const turnId = this.#running?.id;
		if (!turnId || !turnIds.length) return false;
		const turns = await this.ctx.storage.get<Turn>(turnIds.map((id) => `turn:${id}`));
		const read = turnIds.map((id) => turns.get(`turn:${id}`)?.read).find(Boolean);
		if (read) this.#read(turnId, read);
		return Boolean(read);
	}

	/**
	 * Notes on turn `turnId`'s record that it took in `source`, unless it took in something
	 * untrusted already. The record keeps it, so a turn carried on after a pause still has it.
	 */
	#read(turnId: string | undefined, source: Untrusted): void {
		if (turnId && this.#turn?.id === turnId && !this.#turn.read) this.#turn.read = source;
	}

	/** This bot's ID: the name its object was reached by. */
	get #botId(): string {
		return this.ctx.id.name ?? this.ctx.id.toString();
	}

	#credentials(accountId: string) {
		return this.env.CREDENTIALS.getByName(accountId);
	}

	/**
	 * Accepts a page's conversation socket and sends it where things stand: the newest page,
	 * reaching back to the exchange `?after=` names, the newest the page shows, so a page that
	 * was away misses none; the turns named by `?ids=`; the unfinished turn and the queue; and
	 * the site requests its turns raised, as the Workspace keeps them. Read again while anything
	 * changed during the read, then accepted at once, so the page misses no change. A Workspace
	 * that can't be read fails the join, which the page tries again.
	 */
	async #join(request: Request): Promise<Response> {
		const params = new URL(request.url).searchParams;
		const ids = params.get("ids")?.split(",").filter(Boolean) ?? [];
		const after = params.get("after");
		let tries = 0;
		let seen: number;
		let synced: ConversationEvent;
		do {
			seen = this.#changes;
			const reach = after ? this.#log.positionOf(after) : undefined;
			const [page, pending, siteRequests, approvals, signIns] = await Promise.all([
				this.history(null, reach),
				this.pending(ids),
				this.#siteRequests(),
				this.#approvals(),
				this.#signIns(),
			]);
			const more = pending.turns.filter((turn) => !page.turns.some((each) => each.id === turn.id));
			const turns = [...page.turns, ...more];
			synced = { type: "sync", ...pending, turns, siteRequests, approvals, signIns };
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

	/** The sign-in requests this bot's turns raised, as its workspace keeps them. */
	async #signIns(): Promise<SignInRequest[]> {
		const workspace = await this.#workspace();
		return workspace ? await workspace.signInsOf(this.#botId) : [];
	}

	/** The approval requests this bot's actions raised, as its workspace keeps them. */
	async #approvals(): Promise<ActionApproval[]> {
		const workspace = await this.#workspace();
		return workspace ? await workspace.approvalsOf(this.#botId) : [];
	}

	/** The site requests this bot's turns raised, as its workspace keeps them; none without one. */
	async #siteRequests(): Promise<BlockedSite[]> {
		const workspace = await this.#workspace();
		return workspace ? await workspace.siteRequests(this.#botId) : [];
	}

	/**
	 * Moves `fact`, the owner's own, to the workspace's shared profile, as the owner asked in
	 * turn `turnId`: passes it on, then takes it out of the bot's own memory. The fact is claimed
	 * until then, so the owner can't change it meanwhile, and asking again while it moves answers
	 * the same move.
	 */
	#moveToTeam(fact: Fact, turnId: string): Promise<{ shared: string } | { refused: string }> {
		const moving = this.#moving.get(fact.id);
		if (moving) return moving;
		const move = (async () => {
			try {
				const shared = await this.#share(fact, turnId);
				if (!("refused" in shared)) this.#memory.remove(fact.id);
				return shared;
			} finally {
				this.#moving.delete(fact.id);
			}
		})();
		this.#moving.set(fact.id, move);
		return move;
	}

	/**
	 * Passes `fact`, the owner's own, to Ditto for the workspace's shared profile, as the owner
	 * asked in turn `turnId`, and notes it on that turn for its card: in place of the card it was
	 * shared on before, if it was. Passed on again, the workspace answers the shared fact it
	 * became the first time. Answers the shared fact's ID in the profile, or why not.
	 */
	async #share(fact: Fact, turnId: string): Promise<{ shared: string } | { refused: string }> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) {
				return { refused: "This bot belongs to no workspace, so it has no team to share with." };
			}
			const text = fact.versions.at(-1)?.text ?? "";
			const moved = { source: fact.source, versions: fact.versions };
			const shared = await workspace.share(this.#botId, moved, turnId, fact.id);
			if ("refused" in shared) return shared;
			const share: TurnShare = { factId: shared.shared, text, from: fact.id };
			await this.#annotate(turnId, (turn) => {
				const shares = sharesOf(turn);
				const at = shares.findIndex(
					(each) => each.returned === fact.id || each.factId === shared.shared,
				);
				return {
					shares:
						at === -1 ? [...shares, share] : shares.map((each, i) => (i === at ? share : each)),
				};
			});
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
		note: (turn: Turn) => Pick<Turn, "shares" | "followed" | "publications">,
	): Promise<boolean> {
		const turn =
			this.#turn?.id === turnId ? this.#turn : await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		if (!turn) return false;
		const noted = note(turn);
		// A record from before turns kept several shares keeps its one in `shares` from now on.
		if (noted.shares) delete turn.shared;
		Object.assign(turn, noted);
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

	/**
	 * Asks this bot's workspace to load `url` on its shared computer for turn `turnId` (#49). A
	 * page load the filter refused raises a site request for each host still waiting for the
	 * owner, which pauses the turn (#51).
	 */
	async #openPage(turnId: string, url: string): Promise<{ text: string; pause: boolean }> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) return { text: NOT_OPENED["not-a-member"], pause: false };
			const opened = await workspace.openPage(this.#botId, turnId, url);
			if ("refused" in opened) return { text: describeOpened(opened), pause: false };
			// The computer went to the page, so what the turn saves from now on may come from it.
			this.#read(turnId, { kind: "site", host: pageOf(url) });
			const waiting = opened.blocked.filter((site) => site.status === "pending");
			if (waiting.length > 0) {
				if (this.#raised?.turnId !== turnId) this.#raised = { turnId, requests: [] };
				this.#raised.requests.push(...waiting.map(({ host }) => ({ host, url })));
				// Open pages learn the request before the paused turn places its card.
				for (const request of waiting) this.#broadcast({ type: "site", request });
			}
			return { text: describeOpened(opened), pause: waiting.length > 0 };
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			return { text: `The page could not be opened: ${why}`, pause: false };
		}
	}

	/**
	 * Asks the owner to sign in to `origin` again for turn `turnId` (#89), which then waits for
	 * their hand-back, as a screen action the take-over refused does.
	 */
	async #askToSignIn(turnId: string, origin: string): Promise<{ text: string; pause: boolean }> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) return { text: NOT_SIGNED_IN["not-a-member"], pause: false };
			const asked = await workspace.askToSignIn(this.#botId, turnId, origin);
			if ("refused" in asked) return { text: NOT_SIGNED_IN[asked.refused], pause: false };
			this.ctx.storage.kv.put(HELD_OFF, turnId);
			// Its card goes where the reply has got to; asked again, it moves there.
			const turn = this.#turn?.id === turnId ? this.#turn : null;
			if (turn) turn.signIn = { at: turn.reply.length };
			this.#broadcast({ type: "sign-in", request: asked.request });
			return {
				text: `The owner is asked to take over your screen and sign in to ${asked.request.origin}. This task waits until they hand the screen back.`,
				pause: true,
			};
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			return { text: `The owner couldn't be asked to sign in: ${why}`, pause: false };
		}
	}

	/**
	 * Takes `action` on its workspace's screen for turn `turnId` (#85). What a page shows is the site's
	 * word, not the owner's, so the turn is marked as having read from it.
	 */
	async #useScreen(
		turnId: string,
		action: Record<string, unknown>,
	): Promise<{ text: string; pause: boolean }> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) return { text: NOT_ON_SCREEN["not-a-member"], pause: false };
			const acted = await workspace.act(this.#botId, turnId, action);
			if ("refused" in acted) {
				const text = [NOT_ON_SCREEN[acted.refused], acted.detail].filter(Boolean).join(" ");
				const pause = acted.refused === "taken-over";
				// The Workspace keeps the turn waiting, and tells the bot once the owner hands back.
				if (pause) this.ctx.storage.kv.put(HELD_OFF, turnId);
				return { text, pause };
			}
			if (URL.canParse(acted.url) && /^https?:$/.test(new URL(acted.url).protocol)) {
				this.#read(turnId, { kind: "site", host: pageOf(acted.url) });
			}
			return { text: describeActed(acted), pause: false };
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			return { text: `The action failed: ${why}`, pause: false };
		}
	}

	/**
	 * Runs `sent`'s command on the shared computer for turn `turnId`, once ADR-0015's review lets
	 * it, or reads back `sent`'s job. A command that waits for the owner's approval pauses the
	 * turn until they answer.
	 */
	async #shell(
		turnId: string,
		sent: { command?: string; job?: string },
	): Promise<{ text: string; pause: boolean }> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) return { text: NOT_RUN["not-a-member"] ?? "", pause: false };
			if (sent.job !== undefined) {
				const job = await workspace.job(this.#botId, sent.job, SHELL_WAIT_SECONDS);
				if (job) this.#readPages(turnId, job);
				return { text: job ? describeJob(job) : "There is no such job of yours.", pause: false };
			}
			const action = { kind: "shell", command: sent.command ?? "" } as const;
			const outcome = await this.#gated(workspace, turnId, action);
			if ("text" in outcome) return outcome;
			const { answer } = outcome.ran as { answer: unknown };
			const started = answer as { job?: unknown } | null;
			const job =
				typeof started?.job === "string"
					? await workspace.job(this.#botId, started.job, SHELL_WAIT_SECONDS)
					: null;
			if (job) this.#readPages(turnId, job);
			return { text: job ? describeJob(job) : "The command started.", pause: false };
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			return { text: `The command failed: ${why}`, pause: false };
		}
	}

	/**
	 * Fills the owner's saved login for `origin` into the one tab on it, for turn `turnId`, once
	 * ADR-0015's review lets it. The model never sees the login: only which fields were filled.
	 */
	async #fillLogin(turnId: string, origin: string): Promise<{ text: string; pause: boolean }> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) return { text: NOT_RUN["not-a-member"] ?? "", pause: false };
			const outcome = await this.#gated(workspace, turnId, { kind: "fill-login", origin });
			if ("text" in outcome) return outcome;
			const { answer } = outcome.ran as { answer: unknown };
			const filled = (answer as { filled?: unknown } | null)?.filled;
			const fields = Array.isArray(filled) ? filled.join(" and ") : "the login";
			return {
				text: `Filled the owner's saved ${fields} on ${origin}. Nothing was submitted: press the page's sign-in button.`,
				pause: false,
			};
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			return { text: `The fill failed: ${why}`, pause: false };
		}
	}

	/** Publishes the file at `path` for turn `turnId` (#91): the link only once R2 has it. */
	async #publish(turnId: string, path: string): Promise<string> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) return NOT_PUBLISHED["not-a-member"];
			const outcome = await workspace.publish(this.#botId, turnId, path);
			if ("refused" in outcome) {
				return [NOT_PUBLISHED[outcome.refused], outcome.detail].filter(Boolean).join(" ");
			}
			const { name, bytes, link } = outcome.published;
			// The turn keeps the file, so its chip shows under the reply, after a reload too.
			await this.#annotate(turnId, (turn) => ({
				publications: [...(turn.publications ?? []), { name, bytes, link }],
			}));
			return `Published ${name} (${bytes} bytes). The owner can open it at ${link}, even once the computer stops.`;
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			return `The file was not published: ${why}`;
		}
	}

	/**
	 * Takes gated `action` for turn `turnId` as ADR-0015 orders, asking the reviewer only when no
	 * rule or answer of the owner's decides it: the outcome once it ran, or what to tell the model
	 * when it didn't. One that waits for the owner's approval pauses the turn until they answer.
	 */
	async #gated(
		workspace: Pick<WorkspaceRpc, "gated">,
		turnId: string,
		action: GatedAction,
	): Promise<Extract<GatedOutcome, { ran: unknown }> | { text: string; pause: boolean }> {
		let outcome: GatedOutcome = await workspace.gated(this.#botId, turnId, action, "unreviewed");
		if ("refused" in outcome && outcome.refused === "needs-review") {
			const verdict = await this.#review(turnId, action);
			outcome = await workspace.gated(this.#botId, turnId, action, verdict);
		}
		if (!("refused" in outcome)) return outcome;
		if (outcome.refused === "needs-approval" || outcome.refused === "awaiting-approval") {
			// The Workspace keeps the request, and tells the bot once the owner answers it.
			const { approval } = outcome;
			this.#asked = { turnId, approval: approval.id };
			// Its card goes where the reply has got to, as a site request's does.
			const turn = this.#turn?.id === turnId ? this.#turn : null;
			if (turn && !turn.approvals?.some((each) => each.id === approval.id)) {
				turn.approvals = [...(turn.approvals ?? []), { id: approval.id, at: turn.reply.length }];
			}
			this.#broadcast({ type: "approval", approval });
			return {
				text: "This needs the owner's approval, so it hasn't happened. Your task waits for their answer; you'll be told it.",
				pause: true,
			};
		}
		const why = NOT_RUN[outcome.refused] ?? "It didn't happen.";
		const detail = "detail" in outcome ? outcome.detail : undefined;
		return { text: [why, detail].filter(Boolean).join(" "), pause: false };
	}

	/**
	 * Marks turn `turnId` as having read the first page `job` printed, as agent-browser marks a
	 * page's words, or the first host its traffic reached through the filter: either way what came
	 * back is the site's, not the owner's.
	 */
	#readPages(turnId: string, job: ShellJob): void {
		const origin = /AGENT_BROWSER_PAGE_CONTENT nonce=\S+ origin=(\S+)/.exec(job.output)?.[1];
		if (origin && URL.canParse(origin) && /^https?:$/.test(new URL(origin).protocol)) {
			this.#read(turnId, { kind: "site", host: pageOf(origin) });
		}
		// Anything a command fetched is outside content too; unknown counts as read.
		if (job.reached === null) this.#read(turnId, { kind: "site", host: "the web" });
		const [host] = job.reached ?? [];
		if (host) this.#read(turnId, { kind: "site", host });
	}

	/**
	 * The reviewer's verdict on `action` in turn `turnId`, from the owner's own message: `ask`
	 * when it gives none, or fails.
	 */
	async #review(turnId: string, action: GatedAction): Promise<Verdict> {
		const turn =
			this.#turn?.id === turnId ? this.#turn : await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		if (!turn) return "ask";
		try {
			const prompt = reviewPrompt({
				message: turn.message,
				action,
				folder: `/work/${this.#botId}`,
				readFrom: turn.read ? refOf(turn.read) : null,
			});
			const answer = await this.#conversation.beside(
				{ system: REVIEW_ACTION, prompt },
				AbortSignal.timeout(REVIEW_TIMEOUT_MS),
			);
			return readVerdict(answer) ?? "ask";
		} catch (error) {
			console.error("An action wasn't reviewed, so the owner is asked:", error);
			return "ask";
		}
	}

	/**
	 * Carries on turn `task`, which the owner's take-over paused, now that they handed the screen
	 * back, as a site request's answer carries on a turn.
	 */
	#screenBack({ accountId, task }: ScreenBack): Promise<LifecycleJobOutcome> {
		return this.#carryOnPaused(accountId, task, {
			waits: (turn) => (turn.waitsForScreen ? true : null),
			came: NOTHING_TO_READ,
			carry: this.#telling(accountId, handedBack),
		});
	}

	/**
	 * Carries on turn `approval.task`, paused on `approval`, now that the owner answered it, as a
	 * hand-back carries on a turn. The model is told the answer: an approved action runs when it
	 * is sent again, under the approval it spends.
	 */
	#approvalBack({ accountId, approval }: ApprovalBack): Promise<LifecycleJobOutcome> {
		return this.#carryOnPaused(accountId, approval.task, {
			waits: (turn) => (turn.waitsForApproval === approval.id ? true : null),
			came: NOTHING_TO_READ,
			carry: this.#telling(accountId, (turn) => approvalAnswer(turn, approval)),
		});
	}

	/**
	 * Carries on the turn that raised `request` now that the owner answered it. Only a turn still
	 * paused on its host carries on: one that already ran on or ended is never run again, whatever
	 * the owner answers later.
	 */
	#carryOn({ accountId, request: answered }: CarryOn): Promise<LifecycleJobOutcome> {
		return this.#carryOnPaused<TurnSiteRequest, BlockedSite>(accountId, answered.task, {
			waits: (turn) => turn.siteRequests?.find((each) => each.host === answered.host) ?? null,
			// The answer as the Workspace keeps it now: one undone since waits for the next, and one
			// changed since carries on as it stands.
			came: async () => {
				try {
					const current = (await this.#siteRequests()).find(
						(each) => each.task === answered.task && each.host === answered.host,
					);
					return !current || current.status === "pending"
						? { outcome: undefined }
						: { came: current };
				} catch (error) {
					console.error("An answered site request wasn't read again:", error);
					return { outcome: { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS } };
				}
			},
			carry: (turn, asked, request, grant, signal) =>
				this.#carryOnRun(accountId, request, { turn, asked }, grant, signal),
		});
	}

	/**
	 * Carries on paused turn `task` on its own pair, once `waits` says it still waits for what
	 * came and `came` reads it as it stands, with `carry`. Every hand-back and answer a paused
	 * turn waits on comes in this way. While another turn runs, or the pair is refused a grant,
	 * it waits for the bot to be free or the connection to answer.
	 */
	async #carryOnPaused<W, C>(
		accountId: string,
		task: string,
		{ waits, came, carry }: Resumption<W, C>,
	): Promise<LifecycleJobOutcome> {
		await this.#open();
		const busy = () => Boolean(this.#running || this.#draining || this.#reading);
		const paused = async () => {
			const turn = await this.ctx.storage.get<Turn>(`turn:${task}`);
			const waited = turn?.status === "paused" ? waits(turn) : null;
			return turn && waited !== null ? { turn, waited } : null;
		};
		if (busy()) return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		// An interrupted turn goes first: its recovery makes this due again once it has run.
		if (await this.ctx.storage.get<string>("unfinished")) {
			return { rescheduleAt: Date.now() + CARRY_ON_FALLBACK_MS };
		}
		const before = await paused();
		if (!before) return undefined;
		const grant = await this.#grant(accountId, before.turn.pair);
		const now = await came();
		if ("outcome" in now) return now.outcome;
		// Read again after the last wait, so nothing can start beside it or run it twice.
		const found = busy() ? null : await paused();
		if (busy()) return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		if (!found) return undefined;
		// Its pair has no model any more: the reply so far is all it says, as for an interrupted
		// turn whose connection is gone.
		if ("refused" in grant && grant.refused === "no-model") {
			await this.#fail(found.turn);
			return undefined;
		}
		if ("refused" in grant) {
			// Credentials wakes the bot once the connection answers, which makes this due again.
			const recorded = await this.#credentials(accountId).recordFault(
				accountId,
				this.#botId,
				grant.pair,
			);
			return recorded ? { rescheduleAt: Date.now() + CARRY_ON_FALLBACK_MS } : "yield";
		}
		const { turn, waited } = found;
		const running = { id: turn.id, controller: new AbortController() };
		this.#running = running;
		// A turn runs far longer than a job should hold the alarm: the job ends once it is claimed.
		this.ctx.waitUntil(
			(async () => {
				try {
					// The owner answered: an idle tidy-up gives way, as it does to their message.
					await this.#yieldTidy();
					await carry(turn, waited, now.came, grant, running.controller.signal);
				} catch (error) {
					console.error("A paused turn didn't carry on:", error);
				} finally {
					if (this.#turn?.id === turn.id) this.#turn = null;
					if (this.#running === running) this.#running = null;
					this.#carryOnSoon();
				}
			})(),
		);
		return undefined;
	}

	/** Carries a paused turn on by telling the model `told`, on the turn's own pair. */
	#telling(accountId: string, told: (turn: Turn) => string): Resumption<unknown, unknown>["carry"] {
		return async (turn, _waited, _came, grant, signal) => {
			const { endedAt: _, waitsForScreen: __, waitsForApproval: ___, ...rest } = turn;
			const resumed: Turn = { ...rest, status: "running" };
			await this.#begin(resumed);
			await this.#run(accountId, resumed, grant, signal, () => {}, told(turn));
		};
	}

	/**
	 * Moves the site requests `turn`'s page loads raised onto it, where its card is placed: at the
	 * end of its reply so far. Whether there were any.
	 */
	#takeRaised(turn: Turn): boolean {
		const raised = this.#raised;
		if (raised?.turnId !== turn.id || raised.requests.length === 0) return false;
		this.#raised = null;
		const at = turn.reply.length;
		// One card per host: a host asked about again moves its card to where it was asked last.
		const byHost = new Map((turn.siteRequests ?? []).map((request) => [request.host, request]));
		for (const { host, url } of raised.requests) {
			byHost.delete(host);
			byHost.set(host, { host, url, at });
		}
		turn.siteRequests = [...byHost.values()];
		return true;
	}

	/** Makes every answer or hand-back that waited for the bot to be free due now, once it is free. */
	#carryOnSoon(): void {
		if (this.#running || this.#draining || this.#reading) return;
		const jobs = this.#lifecycle.jobs;
		const now = Date.now();
		for (const job of jobs.list()) {
			const carries = [CARRY_ON, SCREEN_BACK, APPROVAL_BACK, SIGN_IN_BACK].includes(job.fn);
			if (!carries || job.time <= now) continue;
			this.ctx.waitUntil(
				jobs.reschedule(job.id, now).catch((error: unknown) => {
					console.error("A paused turn's carry-on wasn't made due:", error);
				}),
			);
		}
	}

	/**
	 * Runs the paused turn on after the owner's answer to `request`. After an allow it loads the
	 * page again, and tells the model how that went; after Not now, that the site stays blocked.
	 * A load blocked again pauses the turn again at once.
	 */
	async #carryOnRun(
		accountId: string,
		request: BlockedSite,
		{ turn, asked }: { turn: Turn; asked: TurnSiteRequest },
		grant: Granted,
		signal: AbortSignal,
	): Promise<void> {
		const { endedAt: _, ...rest } = turn;
		const resumed: Turn = { ...rest, status: "running" };
		await this.#begin(resumed);
		// Its record from here: what loading the page again takes in is noted on it.
		this.#turn = resumed;
		// Every paused task's answer comes in the same way, so it names its task first.
		const task = aboutTask(turn, request.host);
		let note = `${task}\n\n${notNow(request.host)}`;
		if (request.status === "allowed") {
			const reopened = await this.#openPage(turn.id, asked.url);
			if (reopened.pause) {
				this.#takeRaised(resumed);
				Object.assign(resumed, { status: "paused", endedAt: new Date().toISOString() });
				await this.ctx.storage.put(`turn:${resumed.id}`, resumed);
				this.ctx.storage.sql.exec("DELETE FROM ditto_live_turns WHERE turn_id = ?", turn.id);
				this.#broadcast({ type: "turn", turn: resumed });
				this.#turn = null;
				return;
			}
			note = `${task}\n\nThe owner allowed ${allowedBy(request)}. ${reopened.text} Carry on with the task.`;
		}
		await this.#run(accountId, resumed, grant, signal, () => {}, note);
	}

	/** Pauses `turn` for the owner's hand-back, with its reply so far, for every open page. */
	async #waitForScreen(turn: Turn): Promise<Turn> {
		const paused: Turn = {
			...turn,
			status: "paused",
			waitsForScreen: true,
			endedAt: new Date().toISOString(),
		};
		await this.ctx.storage.put(`turn:${paused.id}`, paused);
		this.ctx.storage.kv.delete(HELD_OFF);
		this.#broadcast({ type: "turn", turn: paused });
		return paused;
	}

	/** Ends `turn` as failed, with its reply so far, for every open page. */
	async #fail(turn: Turn): Promise<Turn> {
		const ended: Turn = { ...turn, status: "failed", endedAt: new Date().toISOString() };
		await this.ctx.storage.put(`turn:${ended.id}`, ended);
		this.#broadcast({ type: "turn", turn: ended });
		return ended;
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
	 * on again, behind whatever the owner sends next. One the owner's take-over held off waits
	 * for their hand-back instead.
	 */
	async #settle(): Promise<void> {
		const live = this.ctx.storage.sql
			.exec<{ turn_id: string }>("SELECT turn_id FROM ditto_live_turns")
			.toArray();
		if (live.length === 0) return;
		const unfinished = await this.ctx.storage.get<string>("unfinished");
		const heldOff = this.ctx.storage.kv.get<string>(HELD_OFF);
		for (const { turn_id: id } of live) {
			const turn = await this.ctx.storage.get<Turn>(`turn:${id}`);
			if (turn?.status === "running" && id === unfinished) {
				const waiting: Turn = { ...turn, status: "interrupted" };
				await this.ctx.storage.put(`turn:${id}`, waiting);
				this.#broadcast({ type: "turn", turn: waiting });
			} else if (turn?.status === "running") {
				// One the take-over held off waits for the hand-back, as it would once its run ended.
				const ended = id === heldOff ? await this.#waitForScreen(turn) : await this.#fail(turn);
				if (ended.reply.length > (ended.logged ?? 0)) {
					this.#log.append(botReply(ended, ended.logged ?? 0));
				}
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
						ownerMessage(turn.id, turn.message, turn.startedAt),
						...(final(turn) && turn.reply ? [botReply(turn)] : []),
					]),
					...queue.map((queued) => ownerMessage(queued.id, queued.message, queued.queuedAt)),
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
		const queued: Queued = {
			id: crypto.randomUUID(),
			message,
			queuedAt: new Date().toISOString(),
			...(key ? { key } : {}),
		};
		const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
		await this.ctx.storage.put("queue", [...queue, queued]);
		this.#log.append(ownerMessage(queued.id, message, queued.queuedAt));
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
					if (unfinished.reply.length > (unfinished.logged ?? 0)) {
						this.#log.append(botReply(unfinished, unfinished.logged ?? 0));
					}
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
					...(next.key ? { key: next.key } : {}),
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
	 * Runs `turn` on its granted pair, continuing from the reply so far when it resumes, or after
	 * its pause with `note`, what the owner answered. Saves the reply as it streams, so an
	 * interruption or an eviction keeps it. A page load that raised a site request ends it paused.
	 */
	async #run(
		accountId: string,
		turn: Turn,
		grant: Granted,
		signal: AbortSignal,
		emit: (event: TurnEvent) => void,
		note?: string,
	): Promise<Ended> {
		// What this run adds to the reply goes to Ditto's log on its own.
		const from = turn.logged ?? (note === undefined ? 0 : turn.reply.length);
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
				note === undefined
					? { id: turn.id, message: turn.message, reply: turn.reply }
					: { id: turn.id, message: note, reply: "", operation: crypto.randomUUID() },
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
		// The request's card shows whatever way the run ended; only a turn that ended on it waits.
		if (this.#takeRaised(turn) && status === "completed") status = "paused";
		if (this.ctx.storage.kv.get<string>(HELD_OFF) === turn.id) {
			this.ctx.storage.kv.delete(HELD_OFF);
			if (status === "completed" || status === "paused") {
				status = "paused";
				turn.waitsForScreen = true;
			}
		}
		if (this.#asked?.turnId === turn.id) {
			const { approval } = this.#asked;
			this.#asked = null;
			if (status === "completed" || status === "paused") {
				status = "paused";
				turn.waitsForApproval = approval;
			}
		}
		Object.assign(turn, { status, endedAt: new Date().toISOString() });
		if (this.#turn === turn) this.#turn = null;
		// An interrupted turn logs nothing yet: what it says reaches the log once it ends.
		if (!fault && turn.reply.length > from) {
			this.#log.append(botReply(turn, from));
			turn.logged = turn.reply.length;
		}
		await this.ctx.storage.put(`turn:${turn.id}`, turn);
		this.ctx.storage.sql.exec("DELETE FROM ditto_live_turns WHERE turn_id = ?", turn.id);
		if (fault) {
			await this.ctx.storage.put("unfinished", turn.id);
			await this.#credentials(accountId).recordFault(accountId, this.#botId, turn.pair, fault);
		} else {
			// Only its own mark: a turn carried on after a pause never drops another's.
			if ((await this.ctx.storage.get<string>("unfinished")) === turn.id) {
				await this.ctx.storage.delete("unfinished");
			}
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
		const busy = () => Boolean(this.#running || this.#draining || this.#tidying || this.#reading);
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
			if (controller.signal.aborted) return undefined;
			// Off: letting idle bots tidy makes it due again. The pair can't take a call now:
			// nothing is sent until the next idle hour.
			if ("refused" in grant) {
				return grant.refused === "off" ? undefined : { rescheduleAt: Date.now() + IDLE_AFTER_MS };
			}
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
				this.#moving.size > 0 ||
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
