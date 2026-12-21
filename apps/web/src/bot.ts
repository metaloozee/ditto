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
	TurnStatus,
	Untrusted,
} from "./bot-rpc.ts";
import { BOT_ERASED, refOf, searched, sharesOf } from "./bot-rpc.ts";
import {
	Conversation,
	type Earlier,
	historySearchTool,
	MessageLog,
	type Outcome,
	quotesUntrustedTurn,
	type Transport,
} from "./conversation.ts";
import { CoreMemory, memorySection, rememberTool, tidyPlan, tidyRequest } from "./core-memory.ts";
import type { Fault, Grant } from "./credentials-rpc.ts";
import { workspaceBot } from "./db/workspace-schema.ts";
import { readVerdict, REVIEW_ACTION, reviewPrompt, withSteers } from "./lib/action-review.ts";
import type { AuthEnv } from "./lib/auth.ts";
import { INCLUDED, type Pair } from "./lib/model-access.ts";
import { openaiFetch } from "./lib/openai-upstream.ts";
import { faultOf } from "./lib/provider-fault.ts";
import { READ_SITE_LIST, readSiteList } from "./lib/site-list.ts";
import { SITE_SETS } from "./lib/site-sets.ts";
import {
	type BotFaults,
	type KeptConversation,
	testScreenshot,
	testStageOnly,
} from "./lib/test-stage.ts";
import {
	excerpt,
	MemoryFiles,
	memorySearchTool,
	quotesUnverified,
	searchMemory,
	writeFileTool,
} from "./memory-files.ts";
import { followedTool, sharedProfileSection, shareTool } from "./shared-profile.ts";
import {
	bringsBotWords,
	instructions,
	openingPrompt,
	type Orders,
	READ_RESULT_FILE,
	teamTools,
	threadSource,
} from "./team.ts";
import type {
	ActedOnScreen,
	ActionApproval,
	AnsweredAction,
	Assignment,
	BlockedSite,
	GatedAction,
	GatedOutcome,
	Member,
	OpenedPage,
	OrderingTurn,
	PublishOutcome,
	ReadSiteList,
	ReturnedResult,
	SaidToBot,
	ShellJob,
	TaskView,
	Team,
	ThreadDelivery,
	ThreadPost,
	ThreadReply,
	TurnStanding,
	Verdict,
	WorkspaceRpc,
} from "./workspace-rpc.ts";
import { saidToBotSchema, threadReplySchema } from "./workspace-rpc.ts";

type Granted = Exclude<Grant, { refused: unknown }>;
type Ended = Exclude<TurnStatus, "running">;

/**
 * A turn claimed to run here, under the key its sender's page knows it by until it has its ID,
 * and the Stop that took its queue, which a repeated Stop waits for instead of taking it again.
 * `placed` settles once Pi has the turn and every steer sent while it started; `ending` is set
 * once nothing steered reaches it any more.
 */
interface Running {
	id: string;
	key?: string;
	controller: AbortController;
	stopping?: Promise<void>;
	placed?: Promise<void>;
	ending?: true;
}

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

/** The job that wakes the owner’s queue and the inbox when the bot is free. */
const INBOX = "inbox";

/** The job function that tells the Workspace this bot began an assigned task. */
const TASK_STARTED = "task-started";

/** What `TASK_STARTED` was called for a while, which jobs stored then still carry. */
const TURN_STARTED = "turn-started";

/** The job function that tells the Workspace this bot dropped a thread post it could have started. */
const THREAD_RELEASED = "thread-released";

/** The job function that tells the Workspace how an assigned turn ended. */
const TASK_ENDED = "task-ended";

/** The job, and its function, that settles again what a Stop kept and couldn't settle. */
const SETTLE_KEPT = "settle-kept";

/** How long the bot knows which message took what Stop gave back, to tell a second page's copy. */
const TAKEN_MS = 60_000;

/** The job function that records an owner's direct message on the team timeline. */
const SAID = "said";

/** The job function that gives the Workspace a bot's reply in a group thread. */
const THREAD_REPLY = "thread-reply";

/** Why the Workspace's look after a task aborted its silent turn: to carry it on, or to end it. */
const CUT_OFF = "cut off to carry on";
const GIVEN_UP = "given up";

/** `queued` as a message that only waits in the queue, steered into no turn. */
const unsteered = ({ id, message, queuedAt, key }: Queued): Queued => ({
	id,
	message,
	queuedAt,
	...(key ? { key } : {}),
});

/** What another bot sent this one, waiting in its inbox: a task, or the result of one. */
type Received = { accountId: string } & (
	| { assignment: Assignment }
	| { result: ReturnedResult }
	| { thread: ThreadDelivery }
);

/** The ID `received` was delivered under, which its turn takes. */
const receivedId = (received: Received) =>
	"result" in received
		? received.result.id
		: "thread" in received
			? received.thread.id
			: received.assignment.id;

/** What the turn that answers `received` starts from. Its words are another bot's, never the owner's. */
function openingOf(
	received: Received,
): Pick<Turn, "message" | "assignment" | "result" | "thread" | "read"> {
	if ("thread" in received) {
		const { id: _, text, at: __, thread: where, ...thread } = received.thread;
		// Another bot's words, now or before, are never the owner's.
		const post = { ...where, ...thread };
		const bot = threadSource(post);
		return {
			// A catch-up has no message of its own: what it holds is what the bot read.
			message: thread.catchUpFor ? caughtUpText(thread.earlier) : text,
			thread: post,
			...(bot ? { read: { kind: "bot", bot: bot.name } } : {}),
		};
	}
	if ("result" in received) {
		const { id: _, text, within, ...result } = received.result;
		return {
			message: text,
			...(within ? { assignment: within } : {}),
			result,
			read: { kind: "bot", bot: result.from.name },
		};
	}
	const { id: _, brief, ...assignment } = received.assignment;
	return { message: brief, assignment, read: { kind: "bot", bot: assignment.from.name } };
}

/** An owner's answer that a paused turn waits on, as its carry-on job keeps it. */
interface CarryOn {
	accountId: string;
	request: BlockedSite;
}

/** Runs a paused turn on as `resumed`, its pause cleared, once the bot is claimed for it. */
type Carry = (resumed: Turn, grant: Granted, signal: AbortSignal) => Promise<unknown>;

/** How a paused turn carries on once what it waits for comes, as `#carryOnPaused` runs it. */
interface Resumption {
	/** Whether paused `turn` still waits for what came. */
	waits: (turn: Turn) => boolean;
	/** Read once the grant is in: how the turn carries on with what came, or the job's outcome without it. */
	ready: () => Promise<Carry | { outcome: LifecycleJobOutcome }>;
}

/** The fault unfinished turn `turnId` met on `pair`, stored as `unrecorded` until Credentials has it. */
interface MetFault {
	turnId: string;
	pair: Pair;
	fault: Fault;
	at: string;
}

/** What the reviewer is told the owner said in a group thread where they have said nothing yet. */
const NO_OWNER_WORDS = "(The owner hasn't written in this group thread yet.)";

/** A refusal as the model is told it: why, then the refuser's own detail when it gave one. */
function refusal(why: string | undefined, detail: string | undefined): string {
	return [why, detail].filter(Boolean).join(" ");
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

/** The owner's message `id`, in turn `turnId`, as Ditto's log keeps it: its own, or one it was steered into. */
const ownerMessage = (id: string, text: string, at: string, turnId = id): LoggedMessage => ({
	id,
	turnId,
	speaker: "owner",
	text,
	at,
});

/** Queued message `queued` as the team timeline records it once it reaches the bot. */
const saidOf = ({ id, message, queuedAt }: Queued): SaidToBot => ({
	id,
	text: message,
	at: queuedAt,
});

/**
 * What `turn` answers, as the log keeps it: the owner's message, or another bot's words, which
 * Ditto's conversation shows when they were said in a thread and not when they were a result.
 */
const openingMessage = ({
	id,
	message,
	startedAt,
	assignment,
	result,
	thread,
}: Turn): LoggedMessage => ({
	...ownerMessage(id, message, startedAt),
	...(assignment || result
		? { speaker: "requester" }
		: thread && (thread.catchUpFor ? threadSource(thread) : thread.from !== "owner")
			? { speaker: "member" }
			: {}),
});

/** What a group thread catch-up told the bot, as its conversation keeps it: each message by its sender. */
const caughtUpText = (earlier: ThreadPost[]) =>
	earlier
		.map(({ from, text }) => `${from === "owner" ? "The owner" : from.name} wrote: ${text}`)
		.join("\n\n");

const NOT_OPENED: Record<Extract<OpenedPage, { refused: unknown }>["refused"], string> = {
	stopped: "The shared computer is stopped, so no page was opened.",
	cancelled: "The owner cancelled this task, so no page was opened. Stop here.",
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
	// Only the HTTP status and validated site names belong in the durable site-request context.
	if (opened.error) return "The page did not load. The computer could not reach the site.";
	return `The page loaded through the shared computer's filter: the site answered HTTP ${opened.status ?? "with no status"}. This only shows the site can be reached: the page is not open in the computer's browser.`;
}

const NOT_ON_SCREEN: Record<
	Extract<ActedOnScreen, { refused: unknown }>["refused"] | "ended",
	string
> = {
	ended: "The turn ended, so nothing happened on your screen.",
	stopped: "The shared computer is stopped, so nothing happened on your screen.",
	cancelled: "The owner cancelled this task, so nothing happened on your screen. Stop here.",
	"not-a-member": "This bot is not a member of the workspace, so it can't use its computer.",
	"not-an-action": "That is not an action your screen takes, so nothing happened.",
	"read-first":
		"The screen starts on a blank page, because the computer stopped or another bot used it since. Read it or navigate before sending input.",
	busy: "No screen came free in five minutes, so nothing happened. Carry on without the screen, or tell the owner you need it and what for.",
};

const NOT_PUBLISHED: Record<Extract<PublishOutcome, { refused: unknown }>["refused"], string> = {
	stopped: "The shared computer is stopped, so the file was not published.",
	cancelled: "The owner cancelled this task, so the file was not published. Stop here.",
	"not-a-member": "This bot is not a member of the workspace, so it can't use its computer.",
	"not-a-file": "The file was not published.",
	"too-large": "The file was not published: it is larger than 100 MiB.",
	"computer-refused": "The shared computer refused to read it, so the file was not published.",
	"upload-failed":
		"The upload failed, so the file was not published and there is no link. Publishing it again may work.",
};

/** The job function that carries on a turn paused on an approval request, once it's answered. */
const APPROVAL_BACK = "approval-back";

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

/** The job function that carries on a turn paused on an uncertain action, once it's answered. */
const UNCERTAIN_BACK = "uncertain-back";

interface UncertainBack {
	accountId: string;
	answered: AnsweredAction;
}

function isUncertainBack(payload: unknown): payload is UncertainBack {
	if (typeof payload !== "object" || payload === null) return false;
	const { accountId, answered } = payload as Partial<Record<keyof UncertainBack, unknown>>;
	return (
		typeof accountId === "string" &&
		typeof answered === "object" &&
		answered !== null &&
		typeof (answered as Partial<AnsweredAction>).id === "string" &&
		typeof (answered as Partial<AnsweredAction>).turn === "string"
	);
}

/** How long `use_screen` waits for a screen another bot holds, and how often it asks meanwhile. */
const SCREEN_WAIT_SECONDS = 5 * 60;
const SCREEN_ASK_MS = 3_000;
/** The longest a shell command's answer waits for it to end before the model reads it. */
const SHELL_WAIT_SECONDS = 30;

/** The longest the reviewer takes before the owner is asked instead. */
const REVIEW_TIMEOUT_MS = 30_000;

/** What a team tool tells the model when there is nothing to check, or no one to give the order. */
const NOT_CHECKING = "There is no result to check in this turn.";
const NOT_ORDERED = "This bot is not a member of the workspace, so it can't give orders.";

/** What the shell tool tells the model when its command didn't run. */
const NOT_RUN: Partial<Record<Extract<GatedOutcome, { refused: unknown }>["refused"], string>> = {
	stopped: "The shared computer is stopped, so the command didn't run.",
	cancelled: "The owner cancelled this task, so the command didn't run. Stop here.",
	"not-a-member": "This bot is not a member of the workspace, so it can't use its computer.",
	"not-an-action": "That is not a command the shell runs.",
	denied: "The owner's rules never allow this command, so it didn't run. Don't try it another way.",
	declined:
		"The owner declined this command in this task, so it didn't run. Don't run it again; carry on without it or ask the owner.",
	expired:
		"The owner didn't answer the approval request for this command in time, so it didn't run.",
	"computer-refused": "The computer refused the command, so it didn't run.",
};

/** How a shell job went, for the model. */
function describeJob(job: ShellJob): string {
	const state =
		job.state === "running"
			? `It is still running: read it again with job "${job.job}".`
			: job.state === "exited"
				? `It exited with code ${job.exit}.`
				: job.state === "timed-out"
					? "The command timed out and its process group was stopped."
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

/** Whether `turn` checks another bot's result, which it is given whole when it carries on. */
const checksResult = ({ result }: Turn) => result !== undefined && !result.stalled;

/** Which task a paused turn is, as the model is told when it carries on. */
function taskOf(turn: Turn): string {
	const { message, startedAt, assignment, result } = turn;
	const quoted = message.length > TASK_QUOTED ? `${message.slice(0, TASK_QUOTED)}…` : message;
	if (result && checksResult(turn)) {
		return `the turn where you read ${result.from.name}'s result for "${result.title}" at ${startedAt}, given again above`;
	}
	if (result) {
		return `the turn where you read ${result.from.name}'s result for "${result.title}" at ${startedAt}, which says:\n"""\n${quoted}\n"""`;
	}
	return assignment
		? `the task ${assignment.from.name} assigned you at ${startedAt}, with this brief:\n"""\n${quoted}\n"""`
		: `the task they gave you at ${startedAt}, in this message:\n"""\n${quoted}\n"""`;
}

/**
 * What a paused turn is told when it carries on, `note` saying what the owner answered. Earlier
 * runs that took in another bot's result are left out of a new one, so a turn checking a result is
 * given all of it again, with its files and requirements, and still marked as not the owner's:
 * later turns and compaction leave the note out as they do the result itself.
 */
const carryingOn = (turn: Turn, note: string) =>
	checksResult(turn) ? `${openingPrompt(turn)}\n\n${note}` : note;

/** What the model is told of a command sent earlier, when nobody can tell whether it ran. */
const lostAction = (command: string) =>
	`The computer stopped answering after this command was sent, so nobody can tell whether it ran:\n"""\n${command}\n"""`;

/** What the model is told when its turn carries on after the owner settled an uncertain action. */
function uncertainAnswer(turn: Turn, { command, answer }: AnsweredAction): string {
	const next =
		answer === "once"
			? "The owner allows one more try. Run it again now, exactly as it was, then carry on. Say that the first try may have gone through too."
			: "The owner doesn't want it tried again, in any form. It may still have gone through: say so, and carry on without it.";
	return carryingOn(turn, `${lostAction(command)}\nThis was in ${taskOf(turn)}\n${next}`);
}

/** What the model is told when its turn carries on after the owner answered its approval request. */
function approvalAnswer(turn: Turn, approval: ActionApproval): string {
	const { action } = approval;
	const what = `the command:\n"""\n${action.command}\n"""`;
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
	return carryingOn(turn, `The owner ${answer} ${what}\nThis was in ${taskOf(turn)}\n${next}`);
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
 * Which task an answer is about, as the model is told before it: the message that started it, so two tasks paused on one host are told apart.
 */
function aboutTask(turn: Turn, host: string): string {
	return `The owner answered your request to reach ${host} in ${taskOf(turn)}\nCarry on with that task only.`;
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

/** All that is kept of a deleted bot, so nothing is written to its object again. */
const ERASED = "erased";

/** `ctx` of a bot that wasn't deleted. Checked before anything else touches its storage. */
function unerased(ctx: DurableObjectState): DurableObjectState {
	if (ctx.storage.kv.get(ERASED)) throw new Error(BOT_ERASED);
	return ctx;
}

/**
 * One per bot, holding its one lifetime conversation and running its turns through Pi. Holds no
 * credential: each turn asks the account's Credentials object for the one its call needs, and
 * drops it afterwards.
 *
 * A turn its connection interrupts stays stored as `unfinished`, with its pair and the reply so
 * far, and messages sent meanwhile wait in `queue`. Once Credentials sees the connection answer
 * again, `recover` resumes that turn on its own pair and then runs the queue in order. Only the
 * owner's Resume (`resumeOn`) moves it to another pair first. Tasks other bots assign, and the
 * results of those this one assigned, wait in `inbox` and run after everything the owner sent.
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
				...(this.env.TEST_HOOKS === "on" ? [testScreenshot] : []),
			],
			instructions: () => instructions(this.#team),
			turnTools: () => teamTools(this.#team, this.#turn, this.#orders),
			sections: [
				memorySection(() => this.#memory),
				sharedProfileSection(() => this.#sharedPreferences()),
			],
			// Another bot's words must not become trusted input on the next turn or after compaction.
			untrusted: (message) =>
				quotesUnverified(message) ||
				quotesUntrustedTurn(message) ||
				bringsBotWords(message) ||
				(message.role === "toolResult" &&
					["shell", "use_screen", READ_RESULT_FILE].includes(message.toolName)),
		},
	);
	/** The bot's own facts on their way to the shared profile, each move under way once. */
	readonly #moving = new Map<string, Promise<{ shared: string } | { refused: string }>>();
	/** Set while a pasted list is read, which takes the conversation's one transport. */
	#reading = false;
	/** The team as the last turn found it: who this bot is, and what it may hand on. */
	#team: Team | null = null;
	/** The turn that last listed the team, which may list it only once. */
	#listedIn: string | null = null;
	/** Where the running turn's orders to the team go. */
	readonly #orders: Orders = {
		team: async () => (await (await this.#workspace())?.team(this.#botId)) ?? null,
		listedBefore: () => {
			const turn = this.#turn?.id ?? null;
			return turn !== null && this.#listedIn === turn;
		},
		listed: () => {
			this.#listedIn = this.#turn?.id ?? null;
		},
		createBot: async (call, name) => {
			const from = this.#ordering();
			const workspace = await this.#workspace();
			if (!from || !workspace) return { refused: NOT_ORDERED };
			const made = await workspace.createBot(
				{ bot: this.#botId, turn: from },
				{ operation: `${from.id}:${call}`, name },
			);
			if ("refused" in made) return made;
			this.#broadcast({ type: "member", bot: made.created });
			return { text: `Created ${made.created.name}. Assign it a task with assign_task.` };
		},
		assign: async (order) => {
			const from = this.#ordering();
			const workspace = await this.#workspace();
			if (!from || !workspace) return { refused: NOT_ORDERED };
			const operation = `${from.id}:${order.operation}`;
			const made = await workspace.assign(this.#botId, { ...order, operation }, from);
			if ("refused" in made) return made;
			const { id, bot } = made.assigned;
			return { text: `Assigned to ${bot.name} as ${id}. It starts on its own.` };
		},
		retry: async (task) => {
			const workspace = await this.#workspace();
			if (!workspace) return { refused: NOT_ORDERED };
			const again = await workspace.retryTask(this.#botId, task);
			if ("refused" in again) return again;
			const { bot, waitsFor } = again.retried;
			return waitsFor?.kind === "check"
				? { text: `${bot.name}'s result comes to you again. End your reply now.` }
				: { text: `${bot.name} has the task again. It starts on its own.` };
		},
		readFile: async (name, from) => {
			const turn = this.#turn;
			const workspace = await this.#workspace();
			if (!turn?.result || !workspace) return { refused: NOT_CHECKING };
			// What it holds is the specialist's word, so what this turn saves keeps that source.
			this.#read(turn.id, { kind: "bot", bot: turn.result.from.name });
			return await workspace.readResultFile(this.#botId, turn.id, name, from);
		},
		judge: async (judgement) => {
			const turn = this.#turn;
			const workspace = await this.#workspace();
			if (!turn?.result || !workspace) return { refused: NOT_CHECKING };
			return await workspace.judge(this.#botId, { ...judgement, turn: turn.id });
		},
		propose: async (text) => {
			const turn = this.#turn;
			if (!turn?.assignment || !text.trim()) return { refused: "Say what the result is." };
			await this.#annotate(turn.id, () => ({ proposed: text }));
			return { text: "Noted. It is sent once your reply ends, so end it now." };
		},
	};
	/** The shared profile as the running turn read it, so its rounds don't read it again. */
	#shared: { turnId: string | undefined; preferences: Promise<string[]> } | null = null;
	readonly #log: MessageLog;
	readonly #memory: CoreMemory;
	readonly #files: MemoryFiles;
	/** Settles once what an earlier version stored is carried forward. */
	#opened: Promise<void> | null = null;
	/** The turn running here, from its claim until it ends. */
	#running: Running | null = null;
	/** When this instance's work last got further, in epoch milliseconds. */
	#movedAt = 0;
	/** The record of the turn running now, which its tools note things on as it runs. */
	#turn: Turn | null = null;
	/** Where Stop and a steer the turn read take the queue in turn, so neither writes over the other. */
	#queueing: Promise<unknown> = Promise.resolve();
	/** Settles once every Stop under way here knows which of its steers Pi read. */
	#stopping: Promise<unknown> = Promise.resolve();
	/** What Stop gave back that a message took lately, by ID: that message, and its turn's ID. */
	readonly #taken = new Map<string, { message: string; turnId: string; at: number }>();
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
	/** The idle tidy-up running now, which a turn stops before it starts. */
	#tidying: { controller: AbortController; done: Promise<unknown> } | null = null;
	/** What the inbox's job last started in this instance. */
	#inboxTried: string | null = null;
	/** Test stage only: how many more of each fail. Null until a test first asks for any. */
	#faults: Required<BotFaults> | null = null;
	/** Test stage only: what holds the bot before it commits to a thread post, and whether it waits. */
	#threadStart: { waiting: boolean; promise: Promise<void>; resolve: () => void } | null = null;
	/** Owns the object's alarm and sockets: Pi's wake, the idle tidy-up and the open pages. */
	readonly #lifecycle: Lifecycle<AuthEnv>;

	constructor(ctx: DurableObjectState, env: AuthEnv) {
		super(unerased(ctx), env);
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
		if (job.fn === APPROVAL_BACK) {
			return isApprovalBack(payload) ? this.#approvalBack(payload) : undefined;
		}
		if (job.fn === UNCERTAIN_BACK) {
			return isUncertainBack(payload) ? this.#uncertainBack(payload) : undefined;
		}
		if (job.fn === INBOX) return this.#openInbox(payload);
		if (job.fn === TASK_STARTED || job.fn === TURN_STARTED) {
			return this.#tellStarted(job.id.slice(job.fn.length + 1));
		}
		if (job.fn === THREAD_RELEASED) {
			// Stored when a put-off post was told too, which the Workspace no longer needs to hear.
			const { dropped } = (payload ?? {}) as { dropped?: unknown };
			return dropped === false ? undefined : this.#tellReleased(job.id);
		}
		if (job.fn === TASK_ENDED) return this.#tellEnded(job.id);
		if (job.fn === SETTLE_KEPT) return this.#settleKeptAgain();
		if (job.fn === SAID) {
			const said = saidToBotSchema.safeParse(payload);
			return said.success ? this.#tellSaid(said.data) : undefined;
		}
		if (job.fn === THREAD_REPLY) {
			const reply = threadReplySchema.safeParse(payload);
			return reply.success ? this.#tellThread(reply.data) : undefined;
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
		steer?: boolean,
		takes?: string[],
	): Promise<
		{ stream: ReadableStream<Uint8Array> } | { queued: string } | { refused: TurnRefusal }
	> {
		await this.#open();
		// Storage reads hold other calls back, so a second send can't slip in before the claim.
		const waiting = this.#draining || (await this.#waiting());
		if (!waiting && this.#reading) return { refused: "busy" };
		// A claimed turn holds a model, or soon will: the message waits behind it, or steers it.
		if (this.#running) {
			const queued = await this.#enqueue(accountId, message, key, takes);
			if (steer) await this.steer(queued.queued);
			return queued;
		}
		// Claimed before the first call out, so a second send can't start beside this one.
		const running: Running | null = waiting
			? null
			: { id: crypto.randomUUID(), controller: new AbortController(), ...(key ? { key } : {}) };
		if (!running) return this.#start(accountId, null, message, key, takes);
		this.#running = running;
		try {
			return await this.#start(accountId, running, message, key, takes);
		} catch (error) {
			// Nothing runs under the claim, so it can't hold the bot from what comes next.
			await this.#failStart(running.id);
			await this.#unclaim(running);
			this.#next();
			throw error;
		}
	}

	/**
	 * Turn `turnId` never ran. Saved already, it ends as failed, with the owner's message in the
	 * conversation; not saved, the team timeline never hears of it. Either way the same text sent
	 * again is a message of its own.
	 */
	async #failStart(turnId: string): Promise<void> {
		this.#forgetSent(turnId);
		try {
			const turn = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
			if (!turn) await this.#upkeep(this.#lifecycle.jobs.cancel(`${SAID}:${turnId}`));
			if (turn?.status === "running") {
				this.#log.append(ownerMessage(turn.id, turn.message, turn.startedAt));
				await this.#fail(turn);
			}
			this.ctx.storage.sql.exec("DELETE FROM ditto_live_turns WHERE turn_id = ?", turnId);
		} catch (error) {
			console.error("A turn that never ran wasn't ended:", error);
		}
	}

	/**
	 * Starts `message` as the turn `running` claimed the bot for, or queues it when there is no
	 * claim or no model answers. Once this answers with a stream, the turn lets its claim go itself.
	 */
	async #start(
		accountId: string,
		running: Running | null,
		message: string,
		key: string | undefined,
		takes: string[] | undefined,
	): Promise<
		{ stream: ReadableStream<Uint8Array> } | { queued: string } | { refused: TurnRefusal }
	> {
		// The owner is back: an idle tidy-up gives way to their turn.
		if (running) await this.#yieldTidy();
		// The pair is resolved once, here: a change to it from now on reaches only the next turn.
		const override = (await this.ctx.storage.get<Pair>("override")) ?? null;
		const grant = await this.#grant(accountId, override);
		if ("refused" in grant && grant.refused === "no-model") {
			if (running) await this.#unclaim(running);
			return { refused: "no-model" };
		}
		if (!running) return this.#enqueue(accountId, message, key, takes);
		// Stop may have caught this claim while the model connection was being refreshed.
		if ("refused" in grant && !running.controller.signal.aborted) {
			// Everything queued came after the claim, so the message goes ahead of it, and what was
			// steered into the turn it never became waits behind it.
			const queued = await this.#enqueue(accountId, message, key, takes, true);
			await this.#unclaim(running);
			this.#next();
			return queued;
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
		const taking = await this.#taking(takes);
		const sent = this.#sentAlready(message, takes, taking, turn.id);
		if (sent) {
			await this.#unclaim(running);
			this.#next();
			return { queued: sent };
		}
		const said = { id: turn.id, text: message, at: turn.startedAt };
		await this.#begin(turn, taking.write, { key, said });
		this.#letGo(taking.taken);
		this.#failIfAsked("logs");
		this.#log.append(ownerMessage(turn.id, message, turn.startedAt));
		await this.#tellSaidNow(said);

		const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
		const writer = writable.getWriter();
		// Never awaited: a reader that went away must not hold up the turn or its record.
		const emit = (event: TurnEvent) => {
			writer.write(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)).catch(() => {});
		};
		emit({ type: "start", turnId: turn.id, pair: turn.pair });
		const done =
			"refused" in grant
				? this.#finish(accountId, turn, "stopped", emit, 0, null)
				: this.#run(accountId, turn, grant, running.controller.signal, emit);
		void done.finally(async () => {
			await this.#unclaim(running);
			writer.close().catch(() => {});
			this.#next();
		});
		return { stream: readable };
	}

	/** A turn outside the drain ended: what waited for the bot to be free goes on. */
	#next(): void {
		const recovering = this.#recoverAfter;
		this.#recoverAfter = null;
		if (recovering) void this.recover(recovering);
		else this.#carryOnSoon();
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
			if ("refused" in grant || this.#isWithdrawn(turnId)) {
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
		const { turnIds: logged, earlier } = this.#log.turns(before, HISTORY_PAGE, reach);
		// A steered message is logged under the turn it joined, which the page holds once.
		const turnIds = [...new Set(logged)];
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

	async steer(id: string): Promise<boolean> {
		const running = this.#running;
		if (!running || running.ending) return false;
		const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
		const queued = queue.find((each) => each.id === id);
		if (!queued) return false;
		if (queued.steering === running.id) return true;
		// Marked before Pi has it, so a run that ends first finds it to take back, and a turn
		// still starting hands it to Pi once Pi has the turn.
		if (!(await this.#markSteering(id, running.id))) return false;
		if (this.#running !== running || running.ending) {
			await this.#markSteering(id, undefined);
			return false;
		}
		if (!running.placed) return true;
		// Whatever was steered in while the turn started reaches Pi first.
		await running.placed;
		if (await this.#conversation.steer(id, queued.message)) return true;
		await this.#markSteering(id, undefined);
		return false;
	}

	/**
	 * Pi has `turn` now: what was steered into it while it started goes to Pi, in queue order,
	 * before any steer after this. One Pi doesn't take is left for the turn's end to settle.
	 */
	#placeSteers(turn: Turn): Promise<void> {
		const running = this.#running;
		if (running?.id !== turn.id) return Promise.resolve();
		running.placed ??= (async () => {
			const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
			for (const queued of queue) {
				if (queued.steering === turn.id) await this.#conversation.steer(queued.id, queued.message);
			}
		})().catch((error: unknown) => console.error("A steer didn't reach the turn:", error));
		return running.placed;
	}

	/**
	 * Ends `running`'s claim on the bot. What is still steered into it never reached Pi, or its
	 * turn ended without taking it back: unless Pi read it, it waits in order like any message.
	 * The claim ends even when that fails, which undoes nothing the turn did.
	 */
	async #unclaim(running: Running): Promise<void> {
		running.ending = true;
		if (this.#running === running) this.#running = null;
		try {
			const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
			for (const queued of queue) {
				if (queued.steering !== running.id || (await this.#conversation.read(queued.id))) continue;
				await this.#conversation.withdraw(queued.id);
				await this.#markSteering(queued.id, undefined);
			}
		} catch (error) {
			console.error("A steer left in an ended turn wasn't queued again:", error);
		}
	}

	/** Marks queued message `id` as steered into turn `turnId`, or as only queued. Whether it waits. */
	async #markSteering(id: string, turnId: string | undefined): Promise<boolean> {
		const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
		const queued = queue.find((each) => each.id === id);
		if (!queued) return false;
		const marked: Queued = turnId ? { ...queued, steering: turnId } : unsteered(queued);
		await this.ctx.storage.put(
			"queue",
			queue.map((each) => (each.id === id ? marked : each)),
		);
		this.#broadcast({ type: "queued", queued: marked });
		return true;
	}

	/**
	 * The running turn read steered message `id`, after `at` characters of its reply: it leaves
	 * the queue, or what Stop kept before it knew, and joins the turn in one write.
	 */
	async #steered(turn: Turn, id: string, at: number): Promise<void> {
		await this.#inQueue(async () => {
			const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
			const queued = queue.find((each) => each.id === id);
			if (queued) {
				await this.#joinSteer(turn, queued, at, {
					queue: queue.filter((each) => each.id !== id),
				});
				return;
			}
			const kept = await this.#kept();
			const stopped = kept.find((each) => each.id === id && each.steering === turn.id);
			if (!stopped) return;
			await this.#joinSteer(turn, stopped, at, {
				unsent: kept.filter((each) => each.id !== id),
			});
		});
	}

	/**
	 * Steered message `queued` joins `turn` after `at` characters of its reply, in the same write
	 * as `left`: the queue or the unsent list without it.
	 */
	async #joinSteer(
		turn: Turn,
		queued: Queued,
		at: number,
		left: { queue: Queued[] } | { unsent: Queued[] },
	): Promise<void> {
		turn.steered = [...(turn.steered ?? []), { id: queued.id, message: queued.message, at }];
		const keeping = this.#upkeep(this.#keepSaid(saidOf(queued)));
		await this.ctx.storage.put({ ...left, [`turn:${turn.id}`]: turn });
		await keeping;
		this.#broadcast({ type: "turn", turn });
		await this.#reached(queued, turn.id);
	}

	/** Runs `work` once the queue's earlier taker is done with it. */
	#inQueue<T>(work: () => Promise<T>): Promise<T> {
		const done = this.#queueing.then(work);
		this.#queueing = done.catch(() => {});
		return done;
	}

	/**
	 * Takes back from Pi what was steered into turn `ended`, or any turn without it, and never
	 * read: a queued one runs in order, one Stop kept goes back to the owner. What Pi read before
	 * the turn ended joins that turn, at the end of its reply.
	 */
	async #unsteer(ended?: Turn): Promise<void> {
		// The turn still running here keeps its own record, which a stored copy would write over.
		const turnOf = async (id: string) =>
			ended?.id === id ? ended : await this.ctx.storage.get<Turn>(`turn:${id}`);
		const ours = (queued: Queued): queued is Queued & { steering: string } =>
			Boolean(queued.steering) && (!ended || queued.steering === ended.id);
		const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
		for (const queued of queue.filter(ours)) {
			const turn = await turnOf(queued.steering);
			if (turn && (await this.#conversation.read(queued.id))) {
				await this.#steered(turn, queued.id, turn.reply.length);
				continue;
			}
			await this.#conversation.withdraw(queued.id);
			await this.#markSteering(queued.id, undefined);
		}
		for (const queued of (await this.#kept()).filter(ours)) {
			await this.#settleKept(queued.id, await turnOf(queued.steering));
		}
	}

	/**
	 * Settles steered message `id`, which Stop kept before it knew whether `turn` read it: one Pi
	 * read joins the turn, and only one it never read can go back to the owner.
	 */
	async #settleKept(id: string, turn: Turn | null | undefined): Promise<void> {
		await this.#conversation.withdraw(id);
		const read = await this.#conversation.read(id);
		await this.#inQueue(async () => {
			const kept = await this.#kept();
			const queued = kept.find((each) => each.id === id && each.steering);
			// The turn's own run placed it meanwhile.
			if (!queued) return;
			if (read && turn) {
				await this.#joinSteer(turn, queued, turn.reply.length, {
					unsent: kept.filter((each) => each.id !== id),
				});
				return;
			}
			await this.ctx.storage.put(
				"unsent",
				kept.map((each) => (each.id === id ? unsteered(each) : each)),
			);
		});
	}

	async stop(turnId: string): Promise<Queued[]> {
		await this.#open();
		const running = this.#running;
		const turn = running && this.#turn?.id === running.id ? this.#turn : null;
		// Only the turn the owner's page saw stops: a repeated Stop, its turn over, stops no other.
		if (running && [running.id, running.key, turn?.key].includes(turnId)) {
			// Once per turn: what was queued after the first Stop waits for the next turn.
			running.stopping ??= this.#stopRunning(running, turn).catch((error: unknown) => {
				// The queue stays put until the abort, so a Stop that failed before it may try again;
				// after it, the queue is taken, and a Stop again answers with what came back.
				running.stopping = running.controller.signal.aborted ? Promise.resolve() : undefined;
				throw error;
			});
			const stopping = running.stopping;
			this.#stopping = Promise.all([this.#stopping, stopping]).catch(() => {});
			await stopping;
		}
		// An overlapping Stop answers once whether Pi read each steer is settled.
		await this.#stopping;
		return this.#inQueue(() => this.#unsent());
	}

	/**
	 * Stops `running`, whose record is `turn`. Every message still queued leaves the queue for
	 * `unsent` in one write, before the abort, so nothing the drain reads next runs it. A steered
	 * one stays marked there until whether Pi read it is settled: one it read joins the turn, as
	 * if the turn had recorded it, and only what never reached the bot goes back.
	 */
	async #stopRunning(running: { controller: AbortController }, turn: Turn | null): Promise<void> {
		const taken = await this.#inQueue(async () => {
			const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
			if (queue.length) {
				await this.ctx.storage.put({ queue: [], unsent: [...(await this.#kept()), ...queue] });
			}
			return queue;
		});
		running.controller.abort();
		const plain = taken.filter((queued) => !queued.steering);
		if (plain.length) this.#broadcast({ type: "unsent", unsent: plain });
		const steered = taken.filter((queued) => queued.steering);
		// Kept until each steer is settled, so one whose settling fails doesn't stay hidden.
		if (steered.length) {
			await this.#upkeep(
				this.#lifecycle.jobs.push({
					id: SETTLE_KEPT,
					fn: SETTLE_KEPT,
					time: Date.now() + CARRY_ON_BUSY_MS,
					payload: {},
				}),
			);
		}
		for (const queued of steered) await this.#settleAndGiveBack(queued.id, turn);
		if (steered.length && !(await this.#kept()).some((each) => each.steering)) {
			await this.#upkeep(this.#lifecycle.jobs.cancel(SETTLE_KEPT));
		}
	}

	/**
	 * Settles steered message `id` Stop kept, and gives it to every open page if `turn` never read
	 * it, with the rest in queue order, so a page puts it back where it was queued.
	 */
	async #settleAndGiveBack(id: string, turn: Turn | null | undefined): Promise<void> {
		await this.#settleKept(id, turn);
		const unsent = await this.#unsent();
		if (unsent.some((each) => each.id === id)) this.#broadcast({ type: "unsent", unsent });
	}

	/** Settles every steer Stop kept and couldn't settle, again until it can. */
	async #settleKeptAgain(): Promise<LifecycleJobOutcome> {
		try {
			await this.#open();
			for (const queued of await this.#kept()) {
				if (!queued.steering) continue;
				const turn =
					this.#turn?.id === queued.steering
						? this.#turn
						: await this.ctx.storage.get<Turn>(`turn:${queued.steering}`);
				await this.#settleAndGiveBack(queued.id, turn);
			}
			return undefined;
		} catch (error) {
			console.error("A steer Stop kept wasn't settled:", error);
			return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		}
	}

	/**
	 * Everything Stop gave back, kept until the owner sends from the bot's field: a steered message
	 * still marked is one whose read Stop hasn't settled yet.
	 */
	async #kept(): Promise<Queued[]> {
		return (await this.ctx.storage.get<Queued[]>("unsent")) ?? [];
	}

	/** What Stop gave back that the bot never read, for the owner's field. */
	async #unsent(): Promise<Queued[]> {
		return (await this.#kept()).filter((each) => !each.steering);
	}

	/**
	 * What `unsent` holds without messages `takes`, to write in the same write that takes the
	 * owner's message, so they go only once it is sure to run; and which of them it held.
	 */
	async #taking(
		takes: string[] | undefined,
	): Promise<{ write: { unsent?: Queued[] }; taken: string[] }> {
		if (!takes?.length) return { write: {}, taken: [] };
		const kept = await this.#kept();
		const taking = new Set(takes);
		const left = kept.filter((each) => each.steering || !taking.has(each.id));
		const taken = kept.filter((each) => !left.includes(each)).map((each) => each.id);
		return { write: taken.length ? { unsent: left } : {}, taken };
	}

	/** Tells every open page that messages `ids` Stop gave back are gone from the bot's fields. */
	#letGo(ids: string[]): void {
		if (ids.length) this.#broadcast({ type: "unsentTaken", ids });
	}

	/**
	 * The turn `message`, which takes messages `takes` Stop gave back, already became, when another
	 * page sent the same text from the same field moments ago. Otherwise it becomes turn `turnId`
	 * with `taking`, which a later copy finds. Called between reading what `unsent` holds and
	 * writing it, with no call out, so of two copies of one send the second sees the first.
	 * Edited, a copy is a message of its own.
	 */
	#sentAlready(
		message: string,
		takes: string[] | undefined,
		{ taken: held }: { taken: string[] },
		turnId: string,
	): string | undefined {
		if (!takes?.length) return undefined;
		const now = Date.now();
		for (const [id, taken] of this.#taken) if (now - taken.at > TAKEN_MS) this.#taken.delete(id);
		const taken = takes.map((id) => this.#taken.get(id));
		const first = taken[0];
		if (first && taken.every((each) => each?.turnId === first.turnId && each.message === message)) {
			return first.turnId;
		}
		for (const id of held) this.#taken.set(id, { message, turnId, at: now });
		return undefined;
	}

	/** Turn `turnId` took no message after all, so a later copy of what it would have isn't one. */
	#forgetSent(turnId: string): void {
		for (const [id, taken] of this.#taken) if (taken.turnId === turnId) this.#taken.delete(id);
	}

	async discardUnsent(ids: string[]): Promise<void> {
		await this.#open();
		const { taken } = await this.#inQueue(async () => {
			const taking = await this.#taking(ids);
			if (taking.taken.length) await this.ctx.storage.put(taking.write);
			return taking;
		});
		this.#letGo(taken);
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

	async siteRequestChanged(accountId: string, request: BlockedSite): Promise<boolean> {
		this.#broadcast({ type: "site", request });
		// Kept as a job, so the answer outlives an eviction; Undo takes it back before it runs.
		const id = `${CARRY_ON}:${request.task}:${request.host}`;
		if (request.status === "pending") await this.#lifecycle.jobs.cancel(id);
		else {
			const payload: CarryOn = { accountId, request };
			await this.#lifecycle.jobs.push({ id, fn: CARRY_ON, time: Date.now(), payload });
		}
		const turn = await this.ctx.storage.get<Turn>(`turn:${request.task}`);
		return turn?.status === "paused" && turn.waitsForSites?.includes(request.host) === true;
	}

	async approvalAnswered(accountId: string, approval: ActionApproval): Promise<void> {
		this.#broadcast({ type: "approval", approval });
		// Its task was cancelled, so nothing carries on.
		if (approval.status === "withdrawn") return;
		// Kept as a job, so the answer outlives an eviction; one per task, however often told.
		const payload: ApprovalBack = { accountId, approval };
		await this.#lifecycle.jobs.push({
			id: `${APPROVAL_BACK}:${approval.turn ?? approval.task}`,
			fn: APPROVAL_BACK,
			time: Date.now(),
			payload,
		});
	}

	async uncertainAnswered(accountId: string, answered: AnsweredAction): Promise<void> {
		// Kept as a job, as an approval's answer is.
		const payload: UncertainBack = { accountId, answered };
		await this.#lifecycle.jobs.push({
			id: `${UNCERTAIN_BACK}:${answered.turn}`,
			fn: UNCERTAIN_BACK,
			time: Date.now(),
			payload,
		});
	}

	async whyNoTasks(accountId: string): Promise<string | null> {
		const { defaultPair, included } = await this.#credentials(accountId).view();
		const pair = (await this.override()) ?? defaultPair;
		if (!pair) return "That bot has no model to work with. The owner can choose one in settings.";
		if (pair.connectionId === INCLUDED && pair.model === included) return null;
		return "That bot's model can't use Ditto's tools yet, so it can't take a task. The owner can switch it to the included model.";
	}

	assigned(accountId: string, assignment: Assignment): Promise<void> {
		return this.#receive({ accountId, assignment });
	}

	resultReturned(accountId: string, result: ReturnedResult): Promise<void> {
		return this.#receive({ accountId, result });
	}

	threadMessage(accountId: string, delivery: ThreadDelivery): Promise<void> {
		return this.#receive({ accountId, thread: delivery });
	}

	/** Takes `received` into the inbox, unless it came before. */
	async #receive(received: Received): Promise<void> {
		await this.#open();
		// Scheduled first: the job finds nothing to do if this isn't kept after all.
		await this.#lifecycle.jobs.push({
			id: INBOX,
			fn: INBOX,
			time: Date.now(),
			payload: { accountId: received.accountId },
		});
		const id = receivedId(received);
		const inbox = await this.#inbox();
		const known =
			this.#isWithdrawn(id) ||
			inbox.some((each) => receivedId(each) === id) ||
			(await this.ctx.storage.get(`turn:${id}`)) !== undefined;
		if (!known) await this.ctx.storage.put("inbox", [...inbox, received]);
	}

	async withdraw(turns: string[]): Promise<void> {
		await this.#open();
		for (const id of turns) {
			const turn = await this.ctx.storage.get<Turn>(`turn:${id}`);
			if (turn && !turn.assignment && !turn.result) continue;
			this.ctx.storage.kv.put(`withdrawn:${id}`, true);
			if (this.#running?.id === id) this.#running.controller.abort();
			if (turn?.status === "paused" || turn?.status === "interrupted") {
				await this.#stopWaiting(turn);
			}
		}
		await this.ctx.storage.put("inbox", await this.#inbox());
	}

	/** Whether the owner cancelled the task turn `id` was for, so it never runs again. */
	#isWithdrawn(id: string): boolean {
		return this.ctx.storage.kv.get(`withdrawn:${id}`) === true;
	}

	/** Ends `turn`, whose task was cancelled while it waited to carry on, with its reply so far. */
	async #stopWaiting(waiting: Turn): Promise<void> {
		const { waitsForApproval: _, waitsForSites: __, ...turn } = waiting;
		const { reply, logged = 0 } = turn;
		const stopped: Turn = {
			...turn,
			status: "stopped",
			endedAt: new Date().toISOString(),
			logged: reply.length,
		};
		if (reply.length > logged) this.#log.append(botReply(stopped, logged));
		await this.ctx.storage.put(`turn:${turn.id}`, stopped);
		if ((await this.ctx.storage.get<string>("unfinished")) === turn.id) {
			await this.ctx.storage.delete("unfinished");
		}
		this.#broadcast({ type: "turn", turn: stopped });
	}

	async lookAfter(
		accountId: string,
		turnId: string,
		{ quietMs, giveUp }: { quietMs: number; giveUp: boolean },
	): Promise<TurnStanding> {
		await this.#open();
		const unfinished = await this.ctx.storage.get<string>("unfinished");
		const held = unfinished && (await this.ctx.storage.get<Turn>(`turn:${unfinished}`));
		const turn = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		const busy = this.#running || this.#draining || this.#reading;
		const waits =
			turn?.status === "interrupted" ? unfinished === turnId : turn?.status === "paused";
		if (turn && turn.status !== "running" && !waits) {
			if (turn.assignment || turn.result) await this.#tellEnd(turnId);
			return "over";
		}
		if (busy) {
			if (Date.now() - this.#movedAt < quietMs) return { movedAt: this.#movedAt };
			if (giveUp) await this.#giveUp(turnId);
			else if (this.#running?.id === turnId) {
				this.#recoverAfter = accountId;
				this.#running.controller.abort(CUT_OFF);
			}
			return "quiet";
		}
		if (turn?.status === "running") {
			// Nothing runs it, though this instance started it.
			await this.#fail(turn);
			return "over";
		}
		// What goes first decides whether it can go on.
		const pair = (held || turn)?.pair ?? (await this.override());
		const grant = await this.#grant(accountId, pair);
		const connects = !("refused" in grant && grant.refused === "interrupted");
		if (giveUp && connects && !waits) await this.#giveUp(turnId);
		else if (giveUp && connects && turn?.status === "interrupted") {
			// A recovery or the drain may have carried it on while the grant was out: then it stands.
			const now = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
			const still = (await this.ctx.storage.get<string>("unfinished")) === turnId;
			if (now?.status === "interrupted" && still && this.#running?.id !== turnId) {
				await this.ctx.storage.delete("unfinished");
				await this.#fail(now);
			}
		} else this.ctx.waitUntil(this.recover(accountId));
		if (!connects) return { movedAt: Date.now() };
		return turn?.status === "paused" ? "paused" : "quiet";
	}

	/** Ends `turnId`, which went silent or never began: nothing starts or carries it on again. */
	async #giveUp(turnId: string): Promise<void> {
		if (this.#running?.id === turnId) return this.#running.controller.abort(GIVEN_UP);
		const inbox = await this.#inbox();
		const left = inbox.filter((each) => receivedId(each) !== turnId);
		if (left.length === inbox.length) return;
		await this.ctx.storage.put("inbox", left);
		if (inbox.some((each) => "thread" in each && receivedId(each) === turnId)) {
			await this.#release(turnId);
		}
	}

	async erase(): Promise<void> {
		for (const socket of this.ctx.getWebSockets()) socket.close(1000, BOT_ERASED);
		await this.ctx.storage.deleteAlarm();
		await this.ctx.storage.deleteAll();
		this.ctx.storage.kv.put(ERASED, true);
		await this.ctx.storage.sync();
		// What still runs in this instance ends with it, so it writes nothing more.
		this.ctx.abort(BOT_ERASED);
	}

	taskChanged(task: TaskView): void {
		this.#broadcast({ type: "task", task });
	}

	async #inbox(): Promise<Received[]> {
		const inbox = (await this.ctx.storage.get<Received[]>("inbox")) ?? [];
		return inbox.filter((each) => !this.#isWithdrawn(receivedId(each)));
	}

	/**
	 * Keep waking while a turn runs. After a reset, recover the unfinished turn, the owner's
	 * queue and then the inbox, even if nothing else calls the bot.
	 */
	async #openInbox(payload: unknown): Promise<LifecycleJobOutcome> {
		const again = { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		if (this.#running || this.#draining || this.#reading) return again;
		const [next] = await this.#inbox();
		const waiting =
			(await this.ctx.storage.get<string>("unfinished")) ??
			(await this.ctx.storage.get<Queued[]>("queue"))?.[0]?.id ??
			(next && receivedId(next));
		const { accountId = next?.accountId } = (payload ?? {}) as { accountId?: unknown };
		if (!waiting || typeof accountId !== "string") return undefined;
		// Tried already and still here: it waits for its connection or a model, not for this.
		if (this.#inboxTried === waiting) return { rescheduleAt: Date.now() + CARRY_ON_FALLBACK_MS };
		this.#inboxTried = waiting;
		// Turns run far longer than a job should hold the alarm.
		this.ctx.waitUntil(this.recover(accountId));
		return again;
	}

	/**
	 * Asks the Workspace whether this bot may still answer thread post `postId` now, or with
	 * `threadPostStarted` commits to answering it; undefined when the Workspace can't say, so the
	 * post waits.
	 */
	async #askThread(
		ask: "threadPostLive" | "threadPostStarted",
		postId: string,
	): Promise<boolean | undefined> {
		try {
			const workspace = await this.#workspace();
			return workspace ? await workspace[ask](this.#botId, postId) : undefined;
		} catch (error) {
			console.error(
				ask === "threadPostLive"
					? "The Workspace didn't say whether a thread post still stands:"
					: "The Workspace didn't say whether this bot may start from a thread post:",
				error,
			);
			return undefined;
		}
	}

	/** Takes what `id` names out of the inbox: it starts nothing. */
	async #dropReceived(id: string): Promise<void> {
		const inbox = await this.#inbox();
		await this.ctx.storage.put(
			"inbox",
			inbox.filter((each) => receivedId(each) !== id),
		);
	}

	/** Looks at the inbox again soon, not after the long wait for a connection or a model. */
	async #inboxLater(accountId: string): Promise<void> {
		this.#inboxTried = null;
		await this.#upkeep(
			this.#lifecycle.jobs.push({
				id: INBOX,
				fn: INBOX,
				time: Date.now() + CARRY_ON_BUSY_MS,
				payload: { accountId },
			}),
		);
	}

	/**
	 * Tells the Workspace turn `turnId` has begun on an assigned task, again until it hears. A
	 * thread post's, from a job stored before the post was committed first, is told the same way.
	 */
	async #tellStarted(turnId: string): Promise<LifecycleJobOutcome> {
		const again = { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		const turn = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		if (!turn) {
			const waits = (await this.#inbox()).some((each) => receivedId(each) === turnId);
			return waits ? again : undefined;
		}
		try {
			const workspace = await this.#workspace();
			if (turn.thread) {
				if (!workspace) return again;
				await workspace.threadPostStarted(this.#botId, turnId);
			} else await workspace?.taskStarted(this.#botId, turnId);
			return undefined;
		} catch (error) {
			console.error("The Workspace wasn't told a turn began:", error);
			return again;
		}
	}

	/**
	 * Tells the Workspace thread post `postId`, which it said this bot may start from, was dropped
	 * before it started, so it takes it back. A job tries again until it hears.
	 */
	async #release(postId: string): Promise<void> {
		const id = `${THREAD_RELEASED}:${postId}`;
		const time = Date.now() + CARRY_ON_BUSY_MS;
		await this.#upkeep(this.#lifecycle.jobs.push({ id, fn: THREAD_RELEASED, time, payload: {} }));
		if ((await this.#tellReleased(id)) === undefined) {
			await this.#upkeep(this.#lifecycle.jobs.cancel(id));
		}
	}

	async #tellReleased(id: string): Promise<LifecycleJobOutcome> {
		const again = { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		try {
			const workspace = await this.#workspace();
			if (!workspace) return again;
			await workspace.threadPostReleased(this.#botId, id.slice(THREAD_RELEASED.length + 1));
			return undefined;
		} catch (error) {
			console.error("The Workspace wasn't told a thread post didn't start:", error);
			return again;
		}
	}

	/**
	 * Tells the Workspace how the assigned turn job `id` names ended, again until it hears: with
	 * what it proposes, which is its last word when it named no result, or with nothing. A turn
	 * that only paused, or waits on its connection, hasn't ended.
	 */
	async #tellEnded(id: string): Promise<LifecycleJobOutcome> {
		await this.#open();
		const turnId = id.slice(TASK_ENDED.length + 1);
		const again = { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		const turn = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		if (!turn || turn.status === "paused") return undefined;
		if (turn.status === "running") return again;
		const waits = (await this.ctx.storage.get<string>("unfinished")) === turnId;
		if (turn.status === "interrupted" && waits) return undefined;
		const text = turn.proposed ?? (turn.status === "completed" ? turn.reply : undefined);
		try {
			const workspace = await this.#workspace();
			if (text === undefined || !turn.assignment)
				await workspace?.endedWithoutResult(this.#botId, turnId);
			else await workspace?.proposeResult(this.#botId, { operation: turnId, turn: turnId, text });
			return undefined;
		} catch (error) {
			console.error("The Workspace wasn't told how a task's turn ended:", error);
			return again;
		}
	}

	/**
	 * Waits for `change` to the bot's jobs, made for what the bot already took or did: its failure
	 * never undoes that. A job is changed before the alarm is set for it, so setting it is tried once
	 * more; a job left behind only runs again, which changes nothing.
	 */
	async #upkeep(change: Promise<unknown>): Promise<void> {
		try {
			await change;
		} catch (error) {
			console.error("A job wasn't kept up, so its alarm is set again:", error);
			await this.#lifecycle.jobs.rearm().catch((again: unknown) => {
				console.error("The alarm wasn't set again:", again);
			});
		}
	}

	/**
	 * Keeps a job that records the owner's message `said` on the team timeline until the Workspace
	 * hears. Its row is written as this is called, so called with no wait before the write that
	 * takes the message, the two land together: no message the bot took misses the timeline.
	 */
	#keepSaid(said: SaidToBot): Promise<unknown> {
		return this.#lifecycle.jobs.push({
			id: `${SAID}:${said.id}`,
			fn: SAID,
			time: Date.now() + CARRY_ON_BUSY_MS,
			payload: said,
		});
	}

	/**
	 * Records `said`, whose job `#keepSaid` kept, on the team timeline now, before anything it
	 * starts can reach it; the job tries again if the Workspace doesn't hear. It records a message once.
	 */
	async #tellSaidNow(said: SaidToBot): Promise<void> {
		if ((await this.#tellSaid(said)) === undefined) {
			await this.#upkeep(this.#lifecycle.jobs.cancel(`${SAID}:${said.id}`));
		}
	}

	/**
	 * Queued message `queued` reached the bot, as a turn of its own or steered into turn `turnId`,
	 * in a write that kept its timeline job: from now its log and the team timeline have it. Until
	 * then Stop can still give it back unsent.
	 */
	async #reached(queued: Queued, turnId = queued.id): Promise<void> {
		this.#log.append(ownerMessage(queued.id, queued.message, queued.queuedAt, turnId));
		await this.#tellSaidNow(saidOf(queued));
	}

	async #tellSaid(said: SaidToBot): Promise<LifecycleJobOutcome> {
		const again = { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		try {
			// A projection missing its row is rebuilt once the workspace opens: tried again until then.
			const workspace = await this.#workspace();
			if (!workspace) return again;
			await workspace.recordMessage(this.#botId, said);
			return undefined;
		} catch (error) {
			console.error("The team timeline didn't record a message:", error);
			return again;
		}
	}

	/** Has the Workspace told how turn `id`, on a task or a result, ended. */
	#tellEnd(id: string, time = Date.now()): Promise<unknown> {
		return this.#lifecycle.jobs.push({
			id: `${TASK_ENDED}:${id}`,
			fn: TASK_ENDED,
			time,
			payload: {},
		});
	}

	/**
	 * Ends `turn` with `write`, and has the Workspace told when it worked on a task or checked a
	 * result. The job is kept before the write, so an eviction between the two still leaves the
	 * Workspace to be told.
	 */
	async #ending(turn: Turn, write: () => Promise<unknown>): Promise<void> {
		const { id, assignment, result } = turn;
		const tells = assignment || result;
		if (tells) await this.#upkeep(this.#tellEnd(id, Date.now() + CARRY_ON_BUSY_MS));
		const reply = turn.thread && turn.reply.trim();
		const said: ThreadReply | undefined =
			turn.thread && reply ? { thread: turn.thread.id, turn: id, text: reply } : undefined;
		const job = said && { id: `${THREAD_REPLY}:${id}`, fn: THREAD_REPLY, payload: said };
		if (job) {
			const time = Date.now() + CARRY_ON_BUSY_MS;
			await this.#upkeep(this.#lifecycle.jobs.push({ ...job, time }));
		}
		await write();
		if (tells) await this.#upkeep(this.#tellEnd(id));
		if (said && job && (await this.#tellThread(said)) === undefined) {
			await this.#upkeep(this.#lifecycle.jobs.cancel(job.id));
		}
	}

	/** Gives the Workspace this bot's reply in a group thread, which keeps it once. */
	async #tellThread(said: ThreadReply): Promise<LifecycleJobOutcome> {
		const again = { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		try {
			const workspace = await this.#workspace();
			if (!workspace) return again;
			await workspace.replyInThread(this.#botId, said);
			return undefined;
		} catch (error) {
			console.error("A group thread didn't get a bot's reply:", error);
			return again;
		}
	}

	/**
	 * The running turn as an order is given in it: on the owner's message, on a task, or on word of
	 * one Ditto assigned, which goes on under the owner's message behind it.
	 */
	#ordering(): OrderingTurn | null {
		const turn = this.#turn;
		if (!turn) return null;
		const { id, message, assignment, result, thread, steered } = turn;
		const origin = { id, ...(steered ? { steered } : {}) };
		if (assignment) return { ...origin, task: assignment.task };
		// Another bot's message in a group thread orders nothing.
		if (thread && thread.from !== "owner") return null;
		return result ? { ...origin, result: true } : { ...origin, message };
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

	failNext(faults: BotFaults): void {
		testStageOnly(this.env);
		const wrapped = this.#faults !== null;
		this.#faults = { alarms: 0, grants: 0, logs: 0, turns: 0, ...faults };
		if (wrapped) return;
		const { storage } = this.ctx;
		const failing =
			<A extends unknown[]>(write: (...args: A) => Promise<void>) =>
			async (...args: A) => {
				this.#failIfAsked("alarms");
				await write(...args);
			};
		storage.setAlarm = failing(storage.setAlarm.bind(storage));
		storage.deleteAlarm = failing(storage.deleteAlarm.bind(storage));
	}

	/** Test stage only: throws while a test still has some of `of` to fail. */
	#failIfAsked(of: keyof BotFaults): void {
		if (!this.#faults?.[of]) return;
		this.#faults[of] -= 1;
		throw new Error(`The test stage failed one of the bot's ${of}`);
	}

	holdThreadStart(hold?: boolean): boolean {
		testStageOnly(this.env);
		if (hold) {
			let resolve = () => {};
			const promise = new Promise<void>((done) => (resolve = done));
			this.#threadStart = { waiting: false, promise, resolve };
		} else if (hold === false) {
			this.#threadStart?.resolve();
			this.#threadStart = null;
		}
		return this.#threadStart?.waiting ?? false;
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
	 * untrusted already, other than the bot's words that started it. The record keeps it, so a turn carried on after a pause still has it.
	 */
	#read(turnId: string | undefined, source: Untrusted): void {
		const turn = this.#turn;
		if (!turnId || turn?.id !== turnId) return;
		const opened = turn.assignment ?? turn.result;
		if (!turn.read || (opened && turn.read.kind === "bot")) turn.read = source;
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
		// Settled first: what a cut-off Stop kept is the owner's only once its read is known.
		await this.#open();
		const params = new URL(request.url).searchParams;
		const ids = params.get("ids")?.split(",").filter(Boolean) ?? [];
		const after = params.get("after");
		let tries = 0;
		let seen: number;
		let synced: ConversationEvent;
		do {
			seen = this.#changes;
			const reach = after ? this.#log.positionOf(after) : undefined;
			const [page, pending, siteRequests, approvals, tasks, roster, unsent] = await Promise.all([
				this.history(null, reach),
				this.pending(ids),
				this.#siteRequests(),
				this.#approvals(),
				this.#handedOn(),
				this.#members(),
				this.#unsent(),
			]);
			const more = pending.turns.filter((turn) => !page.turns.some((each) => each.id === turn.id));
			const turns = [...page.turns, ...more];
			synced = {
				type: "sync",
				...pending,
				turns,
				...roster,
				siteRequests,
				approvals,
				tasks,
				...(unsent.length ? { unsent } : {}),
			};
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

	/** The workspace's bots, and those deleted, for a page that may have missed either while away. */
	async #members(): Promise<{ members: Member[]; deleted: Member[] }> {
		const team = await (await this.#workspace())?.team(this.#botId);
		if (!team) return { members: [], deleted: [] };
		return { members: [team.chiefOfStaff, ...team.specialists], deleted: team.deleted };
	}

	/** The tasks this bot handed on, as its workspace keeps them. */
	async #handedOn(): Promise<TaskView[]> {
		const workspace = await this.#workspace();
		return workspace ? await workspace.tasksOf(this.#botId) : [];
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
		note: (
			turn: Turn,
		) => Pick<
			Turn,
			"shares" | "followed" | "publications" | "approvals" | "waitsForApproval" | "proposed"
		>,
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
				return workspace ? await workspace.sharedPreferences(this.#botId) : [];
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
	 * Takes `action` on a screen of its workspace for turn `turnId` (#85), waiting for one while
	 * other bots hold them all. What a page shows is the site's word, not the owner's, so the turn is
	 * marked as having read from it.
	 */
	async #useScreen(turnId: string, action: Record<string, unknown>): Promise<string> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) return NOT_ON_SCREEN["not-a-member"];
			const running = this.#running?.id === turnId ? this.#running : null;
			const seconds = Number(this.env.SCREEN_WAIT_SECONDS ?? SCREEN_WAIT_SECONDS);
			const until = Date.now() + seconds * 1000;
			let acted: ActedOnScreen;
			while (true) {
				// A turn that ended gave its screen back, so it takes none now.
				if (!running || running.controller.signal.aborted) return NOT_ON_SCREEN.ended;
				const lastAsk = Date.now() >= until;
				acted = await workspace.act(this.#botId, turnId, action, lastAsk);
				if (!("refused" in acted) || acted.refused !== "busy" || lastAsk) break;
				// Waiting isn't going silent.
				this.#movedAt = Date.now();
				await scheduler
					.wait(SCREEN_ASK_MS, { signal: running.controller.signal })
					.catch(() => undefined);
			}
			if ("refused" in acted) return refusal(NOT_ON_SCREEN[acted.refused], acted.detail);
			if (URL.canParse(acted.url) && /^https?:$/.test(new URL(acted.url).protocol)) {
				this.#read(turnId, { kind: "site", host: pageOf(acted.url) });
			} else this.#read(turnId, { kind: "computer" });
			return describeActed(acted);
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			if (["click", "type", "key"].includes(String(action.kind))) {
				return `The screen didn't answer, so this may have happened: ${why}\nRead the screen before anything else, and don't repeat it unless the page shows it didn't happen.`;
			}
			return `The action failed: ${why}`;
		}
	}

	/**
	 * Turn `turnId` ended or paused, so the screen it may hold is free. Nothing waits for this: one
	 * the Workspace doesn't hear of goes to the next bot five minutes after its last action.
	 */
	#giveBackScreen(turnId: string): void {
		const told = this.#workspace()
			.then((workspace) => workspace?.giveBackScreen(this.#botId, turnId))
			.catch((error: unknown) => console.error("A screen wasn't given back:", error));
		this.ctx.waitUntil(told);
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
			return await this.#command(turnId, { kind: "shell", command: sent.command ?? "" });
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			return { text: `The command failed: ${why}`, pause: false };
		}
	}

	/**
	 * Runs `action` for turn `turnId` and reads how it went. When the Workspace or the job is lost on
	 * the way, asks the Workspace once more: it keeps what it sent, so that finds the job or asks the
	 * owner, and never sends the command twice.
	 */
	async #command(turnId: string, action: GatedAction): Promise<{ text: string; pause: boolean }> {
		const call = crypto.randomUUID();
		const read = async (
			workspace: Pick<WorkspaceRpc, "job">,
			{ ran, found, ended }: Extract<GatedOutcome, { ran: unknown }>,
		) => {
			if (ended) {
				const kept = describeJob(ran.answer).replace(/\n?It printed nothing\.$/, "");
				return { text: `${kept}\nIts output can't be read any more.`, pause: false };
			}
			const job = await workspace.job(this.#botId, ran.answer.job, SHELL_WAIT_SECONDS);
			if (!job) return null;
			this.#readPages(turnId, job);
			const before = found ? "It had already started, so it wasn't sent again.\n" : "";
			return { text: before + describeJob(job), pause: false };
		};
		let why = "The computer lost track of it.";
		try {
			const workspace = await this.#workspace();
			if (!workspace) return { text: NOT_RUN["not-a-member"] ?? "", pause: false };
			const outcome = await this.#gated(workspace, turnId, action, call);
			const answer = "text" in outcome ? outcome : await read(workspace, outcome);
			if (answer) return answer;
		} catch (error) {
			why = error instanceof Error ? error.message : String(error);
		}
		try {
			// Asked for again: a stub whose object was reset stays broken.
			const workspace = await this.#workspace();
			const outcome = workspace ? await workspace.sent(this.#botId, turnId, call) : null;
			if (!outcome) return { text: `The command wasn't sent: ${why}`, pause: false };
			if ("refused" in outcome) return await this.#notRun(turnId, outcome);
			const answer = workspace && (await read(workspace, outcome));
			if (answer) return answer;
		} catch (error) {
			console.error("A command's outcome wasn't read:", error);
		}
		return {
			text: `${lostAction(action.command)}\nDon't run it again: tell the owner what may have happened.`,
			pause: false,
		};
	}

	/** Publishes the file at `path` for turn `turnId` (#91): the link only once R2 has it. */
	async #publish(turnId: string, path: string): Promise<string> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) return NOT_PUBLISHED["not-a-member"];
			const outcome = await workspace.publish(this.#botId, turnId, path);
			if ("refused" in outcome) {
				return refusal(NOT_PUBLISHED[outcome.refused], outcome.detail);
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
		call: string,
	): Promise<Extract<GatedOutcome, { ran: unknown }> | { text: string; pause: boolean }> {
		let outcome: GatedOutcome = await workspace.gated(
			this.#botId,
			turnId,
			action,
			"unreviewed",
			call,
		);
		if ("refused" in outcome && outcome.refused === "needs-review") {
			const verdict = await this.#review(turnId, action);
			outcome = await workspace.gated(this.#botId, turnId, action, verdict, call);
		}
		return "refused" in outcome ? this.#notRun(turnId, outcome) : outcome;
	}

	/** What to tell the model of an action that didn't run, pausing turn `turnId` if it waits. */
	async #notRun(
		turnId: string,
		outcome: Extract<GatedOutcome, { refused: unknown }>,
	): Promise<{ text: string; pause: boolean }> {
		if (outcome.refused === "uncertain") {
			const { id, command } = outcome.action;
			const turn = this.#turn?.id === turnId ? this.#turn : null;
			// Only a delegated task has somewhere to ask the owner; elsewhere the reply is the question.
			if (!turn?.assignment) {
				return {
					text: `${lostAction(command)}\nDon't run it again, in any form: tell the owner what may have happened and ask them first.`,
					pause: false,
				};
			}
			await this.#annotate(turnId, () => ({ waitsForApproval: id }));
			return {
				text: `${lostAction(command)}\nYour task waits for the owner to say whether to try again; you'll be told.`,
				pause: true,
			};
		}
		if (outcome.refused === "not-again") {
			return {
				text: `${lostAction(outcome.action.command)}\nThe owner doesn't want it tried again, so it wasn't. Carry on without it.`,
				pause: false,
			};
		}
		if (outcome.refused === "needs-approval" || outcome.refused === "awaiting-approval") {
			// The Workspace keeps the request, and tells the bot once the owner answers it.
			const { approval } = outcome;
			// Record the wait before showing the card so an eviction cannot strand an answer.
			await this.#annotate(turnId, (turn) => ({
				waitsForApproval: approval.id,
				approvals: turn.approvals?.some((each) => each.id === approval.id)
					? turn.approvals
					: [...(turn.approvals ?? []), { id: approval.id, at: turn.reply.length }],
			}));
			this.#broadcast({ type: "approval", approval });
			return {
				text: "This needs the owner's approval, so it hasn't happened. Your task waits for their answer; you'll be told it.",
				pause: true,
			};
		}
		const why = NOT_RUN[outcome.refused] ?? "It didn't happen.";
		const detail = "detail" in outcome ? outcome.detail : undefined;
		return { text: refusal(why, detail), pause: false };
	}

	/** Prefer a known site for provenance. Even local files and command output are untrusted. */
	#readPages(turnId: string, job: ShellJob): void {
		const origin = /AGENT_BROWSER_PAGE_CONTENT nonce=\S+ origin=(\S+)/.exec(job.output)?.[1];
		if (origin && URL.canParse(origin) && /^https?:$/.test(new URL(origin).protocol)) {
			this.#read(turnId, { kind: "site", host: pageOf(origin) });
		}
		// Anything a command fetched is outside content too; unknown counts as read.
		if (job.reached === null) this.#read(turnId, { kind: "site", host: "the web" });
		const [host] = job.reached ?? [];
		this.#read(turnId, host ? { kind: "site", host } : { kind: "computer" });
	}

	/**
	 * Review against the owner's original request and the steers the turn has already read.
	 * A missing or failed review asks the owner.
	 */
	async #review(turnId: string, action: GatedAction): Promise<Verdict> {
		const turn =
			this.#turn?.id === turnId ? this.#turn : await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		if (!turn) return "ask";
		// The bot whose words opened the turn, when they weren't the owner's.
		const opened = turn.result ?? turn.assignment;
		// In a group thread only the owner's own latest words there authorise anything.
		const thread = turn.thread;
		const bot = thread && thread.from !== "owner" ? thread.from : undefined;
		const owner = thread ? (thread.owner ?? NO_OWNER_WORDS) : turn.message;
		try {
			const prompt = reviewPrompt({
				message: withSteers(opened?.authority.message ?? owner, turn.steered),
				...(opened
					? { brief: { from: opened.from.name, text: turn.message } }
					: bot
						? { brief: { from: bot.name, text: turn.message } }
						: {}),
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

	/** Resume only the turn waiting for this answer. Execution still checks the exact command. */
	#approvalBack({ accountId, approval }: ApprovalBack): Promise<LifecycleJobOutcome> {
		return this.#carryOnPaused(accountId, approval.turn ?? approval.task, {
			waits: (turn) => turn.waitsForApproval === approval.id,
			ready: async () => (resumed, grant, signal) =>
				this.#run(accountId, resumed, grant, signal, () => {}, approvalAnswer(resumed, approval)),
		});
	}

	/** Resumes only the turn waiting for this answer, as an approval's does. */
	#uncertainBack({ accountId, answered }: UncertainBack): Promise<LifecycleJobOutcome> {
		return this.#carryOnPaused(accountId, answered.turn, {
			waits: (turn) => turn.waitsForApproval === answered.id,
			ready: async () => (resumed, grant, signal) =>
				this.#run(accountId, resumed, grant, signal, () => {}, uncertainAnswer(resumed, answered)),
		});
	}

	/**
	 * Carries on the turn that raised `request` now that the owner answered it. Only a turn still
	 * paused on its host carries on: one that already ran on or ended is never run again, whatever
	 * the owner answers later.
	 */
	#carryOn({ accountId, request: answered }: CarryOn): Promise<LifecycleJobOutcome> {
		return this.#carryOnPaused(accountId, answered.task, {
			waits: (turn) =>
				!turn.waitsForApproval &&
				(turn.waitsForSites?.includes(answered.host) ??
					turn.siteRequests?.some((each) => each.host === answered.host) === true),
			// The answer as the Workspace keeps it now: one undone since waits for the next, and one
			// changed since carries on as it stands.
			ready: async () => {
				try {
					const current = (await this.#siteRequests()).find(
						(each) => each.task === answered.task && each.host === answered.host,
					);
					if (!current || current.status === "pending") return { outcome: undefined };
					return (resumed, grant, signal) =>
						this.#carryOnRun(accountId, current, resumed, grant, signal);
				} catch (error) {
					console.error("An answered site request wasn't read again:", error);
					return { outcome: { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS } };
				}
			},
		});
	}

	/**
	 * Carries on paused turn `task` on its own pair, once `waits` says it still waits for what
	 * came and `ready` says how it carries on. Every answer a paused turn waits on
	 * comes in this way, and each clears the same pause fields. While another turn runs, or the
	 * pair is refused a grant, it waits for the bot to be free or the connection to answer.
	 */
	async #carryOnPaused(
		accountId: string,
		task: string,
		{ waits, ready }: Resumption,
	): Promise<LifecycleJobOutcome> {
		await this.#open();
		const busy = () => Boolean(this.#running || this.#draining || this.#reading);
		const paused = async () => {
			const turn = await this.ctx.storage.get<Turn>(`turn:${task}`);
			return turn?.status === "paused" && !this.#isWithdrawn(task) && waits(turn) ? turn : null;
		};
		if (busy()) return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		// An interrupted turn goes first: its recovery makes this due again once it has run.
		if (await this.ctx.storage.get<string>("unfinished")) {
			return { rescheduleAt: Date.now() + CARRY_ON_FALLBACK_MS };
		}
		const before = await paused();
		if (!before) return undefined;
		const grant = await this.#grantWaiting(accountId, before.pair);
		// Thrown, this would drop the owner's answer after a few tries: it looks again soon instead.
		if (!grant) return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		const carry = await ready();
		if (typeof carry !== "function") return carry.outcome;
		// Read again after the last wait, so nothing can start beside it or run it twice.
		const turn = busy() ? null : await paused();
		if (busy()) return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		if (!turn) return undefined;
		// Its pair has no model any more: the reply so far is all it says, as for an interrupted
		// turn whose connection is gone.
		if ("refused" in grant && grant.refused === "no-model") {
			await this.#fail(turn);
			return undefined;
		}
		if ("refused" in grant) {
			// Credentials wakes the bot once the connection answers, which makes this due again.
			const recorded = await this.#registerWait(accountId, grant.pair);
			if (recorded === undefined) return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
			return recorded ? { rescheduleAt: Date.now() + CARRY_ON_FALLBACK_MS } : "yield";
		}
		const running: Running = { id: turn.id, controller: new AbortController() };
		this.#running = running;
		// A turn runs far longer than a job should hold the alarm: the job ends once it is claimed.
		this.ctx.waitUntil(
			(async () => {
				try {
					// The owner answered: an idle tidy-up gives way, as it does to their message.
					await this.#yieldTidy();
					// Every way a turn pauses is cleared here, so none outlives the pause it marked.
					const { endedAt: _, waitsForApproval: __, waitsForSites: ___, ...rest } = turn;
					const resumed: Turn = { ...rest, status: "running" };
					await this.#begin(resumed);
					await carry(resumed, grant, running.controller.signal);
				} catch (error) {
					console.error("A paused turn didn't carry on:", error);
				} finally {
					if (this.#turn?.id === turn.id) this.#turn = null;
					await this.#unclaim(running);
					if (this.#running === running) this.#running = null;
					this.#next();
				}
			})(),
		);
		return undefined;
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
		turn.waitsForSites = raised.requests.map(({ host }) => host);
		return true;
	}

	/** Make pending answers due as soon as the bot is free. */
	#carryOnSoon(): void {
		if (this.#running || this.#draining || this.#reading) return;
		const jobs = this.#lifecycle.jobs;
		const now = Date.now();
		for (const job of jobs.list()) {
			const carries = [CARRY_ON, APPROVAL_BACK, UNCERTAIN_BACK].includes(job.fn);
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
		resumed: Turn,
		grant: Granted,
		signal: AbortSignal,
	): Promise<void> {
		// Its record from here: what loading the page again takes in is noted on it.
		this.#turn = resumed;
		// Every paused task's answer comes in the same way, so it names its task first.
		const task = aboutTask(resumed, request.host);
		let note = `${task}\n\n${notNow(request.host)}`;
		// The card the turn waited on, which `#carryOn` found before it carried on.
		const asked = resumed.siteRequests?.find((each) => each.host === request.host);
		if (request.status === "allowed" && asked) {
			const reopened = await this.#openPage(resumed.id, asked.url);
			// Cancelled meanwhile, it is ended below instead.
			if (reopened.pause && !this.#isWithdrawn(resumed.id)) {
				this.#takeRaised(resumed);
				Object.assign(resumed, { status: "paused", endedAt: new Date().toISOString() });
				await this.ctx.storage.put(`turn:${resumed.id}`, resumed);
				this.ctx.storage.sql.exec("DELETE FROM ditto_live_turns WHERE turn_id = ?", resumed.id);
				this.#broadcast({ type: "turn", turn: resumed });
				this.#turn = null;
				return;
			}
			note = `${task}\n\nThe owner allowed ${allowedBy(request)}. ${reopened.text} Carry on with the task.`;
		}
		await this.#run(accountId, resumed, grant, signal, () => {}, carryingOn(resumed, note));
	}

	/** Ends `turn` as failed, with its reply so far, for every open page. */
	async #fail(turn: Turn): Promise<Turn> {
		const ended: Turn = { ...turn, status: "failed", endedAt: new Date().toISOString() };
		await this.#ending(ended, () => this.ctx.storage.put(`turn:${ended.id}`, ended));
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
	 * Stores `turn` as running, with `also`, and notes it as the live turn in the same write, with
	 * the timeline's job for the owner's message `said` it takes. Open pages see it start, the
	 * sender's under `key`.
	 */
	async #begin(
		turn: Turn,
		also: Record<string, unknown> = {},
		{ key, said }: { key?: string; said?: SaidToBot } = {},
	): Promise<void> {
		this.ctx.storage.sql.exec(
			"INSERT OR IGNORE INTO ditto_live_turns (turn_id) VALUES (?)",
			turn.id,
		);
		const keeping = said && this.#upkeep(this.#keepSaid(said));
		this.#movedAt = Date.now();
		this.#failIfAsked("turns");
		await this.ctx.storage.put({ [`turn:${turn.id}`]: turn, ...also });
		await keeping;
		this.#broadcast({ type: "turn", turn, key });
	}

	/**
	 * Ends the turn a cut-off instance left running: no turn runs in this one yet. The reply so
	 * far is all it says, unless it was carrying on the unfinished turn: that one waits to carry
	 * on again. An approval already shown to the owner still waits for that owner's answer.
	 */
	async #settle(): Promise<void> {
		// What was steered into a cut-off turn and not read yet runs in order instead, and what a
		// cut-off Stop kept unsettled is settled now.
		await this.#unsteer();
		const live = this.ctx.storage.sql
			.exec<{ turn_id: string }>("SELECT turn_id FROM ditto_live_turns")
			.toArray();
		if (live.length === 0) return;
		const unfinished = await this.ctx.storage.get<string>("unfinished");
		for (const { turn_id: id } of live) {
			const turn = await this.ctx.storage.get<Turn>(`turn:${id}`);
			if (turn?.status === "running" && turn.waitsForApproval) {
				await this.#pauseCutOff(turn, unfinished);
			} else if (turn?.status === "running" && id === unfinished) {
				const waiting: Turn = { ...turn, status: "interrupted" };
				await this.ctx.storage.put(`turn:${id}`, waiting);
				this.#broadcast({ type: "turn", turn: waiting });
			} else if (turn?.status === "running") {
				const ended = await this.#fail(turn);
				if (ended.reply.length > (ended.logged ?? 0)) {
					this.#log.append(botReply(ended, ended.logged ?? 0));
				}
				// Only what the model sees next is at stake, so it never holds the bot shut.
				await this.#conversation.keepCutOff(id, ended.reply).catch((error: unknown) => {
					console.error("A cut-off reply wasn't kept for the model:", error);
				});
			}
			this.ctx.storage.sql.exec("DELETE FROM ditto_live_turns WHERE turn_id = ?", id);
			this.#giveBackScreen(id);
		}
	}

	/** Pauses `turn`, which an eviction cut off, on the owner's answer it waits for. */
	async #pauseCutOff(turn: Turn, unfinished: string | undefined): Promise<void> {
		const paused: Turn = { ...turn, status: "paused", endedAt: new Date().toISOString() };
		if (paused.reply.length > (paused.logged ?? 0)) {
			this.#log.append(botReply(paused, paused.logged ?? 0));
			paused.logged = paused.reply.length;
		}
		await this.ctx.storage.put(`turn:${turn.id}`, paused);
		if (turn.id === unfinished) await this.ctx.storage.delete("unfinished");
		this.#broadcast({ type: "turn", turn: paused });
	}

	/**
	 * Pauses `turn`, cut off while it worked on a task, when a command it sent may have run: the
	 * owner settles that before the model, which never heard, goes on. Whether it paused.
	 */
	async #asksAfterCutOff(turn: Turn): Promise<boolean> {
		if (!turn.assignment) return false;
		// Unread, the turn goes on: the Workspace still refuses to send that command again.
		const lost = await this.#workspace()
			.then((workspace) => workspace?.uncertainIn(this.#botId, turn.id))
			.catch((error: unknown) => {
				console.error("What a cut-off turn had sent wasn't read:", error);
				return null;
			});
		if (!lost) return false;
		// Pi ends what was cut off first, so the owner's answer starts a run of its own.
		await this.#conversation.keepCutOff(turn.id, turn.reply).catch((error: unknown) => {
			console.error("A cut-off reply wasn't kept for the model:", error);
		});
		await this.#pauseCutOff({ ...turn, waitsForApproval: lost.id }, turn.id);
		return true;
	}

	/**
	 * Carries forward what the Bot stored before it kept a conversation: each turn's message and
	 * reply into Ditto's log (a queued message reaches it when it runs), and the earlier
	 * exchanges into Pi's new transcript. Each step writes nothing it wrote before, so a retry adds no second copy.
	 * `again` repeats the log's step even once the log holds messages.
	 */
	async #upgrade(again: boolean): Promise<void> {
		// What the earlier version stored. Its unfinished turn is still being answered: it reaches
		// the log and Pi when it ends, with its reply so far. Every other reply is final.
		const legacy = async () => {
			const stored = await this.ctx.storage.list<Turn>({ prefix: "turn:" });
			const unfinished = await this.ctx.storage.get<string>("unfinished");
			return {
				turns: [...stored.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt)),
				final: (turn: Turn) => turn.id !== unfinished,
			};
		};
		if (again || this.#log.empty()) {
			const { turns, final } = await legacy();
			this.ctx.storage.transactionSync(() =>
				this.#log.append(
					...turns.flatMap((turn) => [
						openingMessage(turn),
						...(final(turn) && turn.reply ? [botReply(turn)] : []),
					]),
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
		this.#failIfAsked("grants");
		try {
			return await this.#credentials(accountId).grant(accountId, pair, waitingBot);
		} catch {
			return this.#credentials(accountId).grant(accountId, pair, waitingBot);
		}
	}

	/** `#grant` for waiting work, which looks again later: undefined when Credentials can't answer now. */
	async #grantWaiting(
		accountId: string,
		pair: Pair | null,
		waitingBot?: string,
	): Promise<Grant | undefined> {
		try {
			return await this.#grant(accountId, pair, waitingBot);
		} catch (error) {
			console.error("Credentials didn't answer waiting work:", error);
			return undefined;
		}
	}

	/**
	 * Has Credentials record the fault unfinished turn `turnId` met, unless it has it already, and
	 * answers as `#registerWait` does. Until it is recorded, a grant would send the turn straight
	 * back to its provider.
	 */
	async #recordMet(accountId: string, turnId: string): Promise<Fault | null | undefined> {
		const met = await this.ctx.storage.get<MetFault>("unrecorded");
		if (met?.turnId !== turnId) return null;
		const recorded = await this.#registerWait(accountId, met.pair, met);
		if (recorded !== undefined) await this.ctx.storage.delete("unrecorded");
		return recorded;
	}

	/**
	 * Has Credentials wake the bot once `pair`'s source answers, after the fault a call on it `met`,
	 * if one did. Answers the source's fault, or null without one; undefined when Credentials can't
	 * be relied on to wake the bot, so the bot must ask again itself.
	 */
	async #registerWait(
		accountId: string,
		pair: Pair,
		met?: MetFault,
	): Promise<Fault | null | undefined> {
		try {
			return await this.#credentials(accountId).recordFault(
				accountId,
				this.#botId,
				pair,
				met?.fault,
				met?.at,
			);
		} catch (error) {
			console.error("Credentials may not wake this bot once its connection answers:", error);
			return undefined;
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
	async #enqueue(
		accountId: string,
		message: string,
		key?: string,
		takes?: string[],
		first = false,
	): Promise<{ queued: string }> {
		const queued: Queued = {
			id: crypto.randomUUID(),
			message,
			queuedAt: new Date().toISOString(),
			...(key ? { key } : {}),
		};
		const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
		const taking = await this.#taking(takes);
		const sent = this.#sentAlready(message, takes, taking, queued.id);
		if (sent) return { queued: sent };
		// The immediate recovery can only set #recoverAfter while busy. Keep a wake across resets.
		await Promise.all([
			this.#inboxLater(accountId),
			this.ctx.storage.put({
				queue: first ? [queued, ...queue] : [...queue, queued],
				...taking.write,
			}),
		]).catch((error: unknown) => {
			this.#forgetSent(queued.id);
			throw error;
		});
		this.#broadcast({ type: "queued", queued, key });
		this.#letGo(taking.taken);
		void this.recover(accountId);
		return { queued: queued.id };
	}

	/**
	 * Resumes the unfinished turn on its own pair, then starts each queued message, and after them
	 * each thing in the inbox, as a turn on the pair the bot uses now, in order. Stops at the first turn its connection interrupts.
	 */
	async #drain(accountId: string): Promise<void> {
		await this.#open();
		for (;;) {
			const unfinishedId = await this.ctx.storage.get<string>("unfinished");
			const unfinished = unfinishedId
				? await this.ctx.storage.get<Turn>(`turn:${unfinishedId}`)
				: undefined;
			const next = unfinished ? undefined : (await this.ctx.storage.get<Queued[]>("queue"))?.[0];
			const received = unfinished || next ? undefined : (await this.#inbox())[0];
			if (!unfinished && !next && !received) return;
			if (unfinished && this.#isWithdrawn(unfinished.id)) {
				await this.#stopWaiting(unfinished);
				continue;
			}
			if (unfinished && (await this.#asksAfterCutOff(unfinished))) continue;
			if (unfinished && (await this.#recordMet(accountId, unfinished.id)) === undefined) {
				return this.#inboxLater(accountId);
			}

			// An unfinished turn keeps its pair; anything new takes the pair the bot uses now.
			const pair = unfinished?.pair ?? (await this.ctx.storage.get<Pair>("override")) ?? null;
			const waitingBot = unfinished ? undefined : this.#botId;
			const grant = await this.#grantWaiting(accountId, pair, waitingBot);
			if (!grant) return this.#inboxLater(accountId);
			if ("refused" in grant) {
				// Still faulted: Credentials wakes the bot again.
				if (grant.refused === "interrupted") {
					const recorded = await this.#registerWait(accountId, grant.pair);
					if (recorded === null) continue;
					if (recorded === undefined) await this.#inboxLater(accountId);
					return;
				}
				// Its connection is gone: the turn stays interrupted and no longer holds the queue, and
				// its reply so far is all it will say.
				if (unfinished) {
					await this.#ending(unfinished, () => this.ctx.storage.delete("unfinished"));
					if (unfinished.reply.length > (unfinished.logged ?? 0)) {
						this.#log.append(botReply(unfinished, unfinished.logged ?? 0));
					}
					continue;
				}
				// Without a model, the queue waits.
				return;
			}
			// The owner may have cancelled its task while the grant was out.
			const begins = unfinished?.id ?? (received && receivedId(received));
			if (begins && this.#isWithdrawn(begins)) continue;
			let turn: Turn;
			// What stores the turn as running and tells the pages, which it does only once claimed.
			let begin: () => Promise<void>;
			if (unfinished) {
				turn = { ...unfinished, status: "running" };
				begin = () => this.#begin(turn);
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
				begin = async () => {
					// Read again: a message may have been queued while the grant was out.
					const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
					await this.#begin(
						turn,
						{ unfinished: turn.id, queue: queue.filter((queued) => queued.id !== next.id) },
						{ said: saidOf(next) },
					);
					await this.#reached(next);
				};
			} else if (received) {
				// The owner wrote while the grant was out: their message goes first.
				if ((await this.ctx.storage.get<Queued[]>("queue"))?.length) continue;
				const id = receivedId(received);
				if ("thread" in received) {
					// A post its thread stopped, or one sent before the bot left, starts nothing.
					const live = await this.#askThread("threadPostLive", id);
					if (live === undefined) return this.#inboxLater(accountId);
					if (!live) {
						await this.#dropReceived(id);
						continue;
					}
					// The owner wrote while the Workspace answered: theirs goes first, and the post asks again.
					if ((await this.ctx.storage.get<Queued[]>("queue"))?.length) continue;
				}
				if (this.#threadStart && "thread" in received) {
					this.#threadStart.waiting = true;
					await this.#threadStart.promise;
				}
				// Read again: the watchdog may have given it up while the grant was out.
				if (!(await this.#inbox()).some((each) => receivedId(each) === id)) {
					if ("thread" in received) await this.#release(id);
					continue;
				}
				// Committed before it starts: a stop or removal before this wins, and none after it.
				if ("thread" in received) {
					const started = await this.#askThread("threadPostStarted", id);
					if (started === undefined) return this.#inboxLater(accountId);
					if (!started) {
						await this.#dropReceived(id);
						continue;
					}
					// Asked again after the commit: the owner may have written meanwhile, and theirs goes
					// first. The commit holds, and the next round commits again and starts the post.
					if ((await this.ctx.storage.get<Queued[]>("queue"))?.length) continue;
				}
				const inbox = await this.#inbox();
				// Given up while the Workspace answered, it starts nothing. Committed by then, the post
				// is neither answered nor read again: that is what giving it up means.
				if (!inbox.some((each) => receivedId(each) === id)) continue;
				if ("thread" in received && received.thread.catchUpFor) {
					await this.#catchUp(
						received.thread,
						grant.pair,
						inbox.filter((each) => receivedId(each) !== id),
					);
					continue;
				}
				turn = {
					id,
					pair: grant.pair,
					...openingOf(received),
					reply: "",
					status: "running",
					startedAt: new Date().toISOString(),
				};
				begin = async () => {
					if (turn.assignment || turn.result) {
						await this.#upkeep(
							this.#lifecycle.jobs.push({
								id: `${TASK_STARTED}:${id}`,
								fn: TASK_STARTED,
								time: Date.now(),
								payload: {},
							}),
						);
					}
					await this.#begin(turn, {
						unfinished: id,
						inbox: inbox.filter((each) => receivedId(each) !== id),
					});
					this.#log.append(openingMessage(turn));
				};
			} else return;

			// Claimed before the pages see it run, so a Stop from then on, by its ID or its sender's
			// key, stops it before its model call.
			const running: Running = {
				id: turn.id,
				controller: new AbortController(),
				...(turn.key ? { key: turn.key } : {}),
			};
			this.#running = running;
			try {
				await begin();
				await this.#yieldTidy();
				const status = await this.#run(accountId, turn, grant, running.controller.signal, () => {});
				if (status === "interrupted") return;
			} finally {
				await this.#unclaim(running);
			}
		}
	}

	/**
	 * Keeps `delivery`, which only catches the bot up on a group thread, as a turn that read it and
	 * is over, in the same write that takes it from the inbox, which is `inbox` without it. Nothing
	 * is asked of the model and nothing answers it: the bot finds it in its history.
	 */
	async #catchUp(delivery: ThreadDelivery, pair: Pair, inbox: Received[]): Promise<void> {
		const at = new Date().toISOString();
		const turn: Turn = {
			id: delivery.id,
			pair,
			...openingOf({ accountId: "", thread: delivery }),
			reply: "",
			status: "completed",
			startedAt: at,
			endedAt: at,
		};
		await this.ctx.storage.put({ [`turn:${turn.id}`]: turn, inbox });
		this.#log.append(openingMessage(turn));
		this.#broadcast({ type: "turn", turn });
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
		// Where this run's reply starts, which a steered message's place counts from.
		const base = turn.reply.length;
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
		const nudged = () => signal.reason === CUT_OFF || signal.reason === GIVEN_UP;
		this.#turn = turn;
		this.#team = await this.#orders.team().catch((error: unknown) => {
			console.error("The team wasn't read:", error);
			return this.#team;
		});
		try {
			const transport = this.#transport(accountId, grant, seen);
			// Where requests go, watched for the provider's answer.
			const observed: typeof fetch = async (input, init) => {
				// Each request follows a tool's answer, or starts the run.
				this.#movedAt = Date.now();
				// The model has the owner's answer now, so a task an eviction cuts off goes on from here.
				if (note !== undefined && turn.assignment) {
					await this.ctx.storage.put("unfinished", turn.id);
				}
				try {
					const response = await transport.fetch(input, init);
					this.#movedAt = Date.now();
					seen.answer = response;
					return response;
				} catch (error) {
					if (!signal.aborted) seen.answer = "unreachable";
					throw error;
				}
			};
			// The owner may have cancelled its task while it was being carried on.
			// Or the owner stopped it before it reached the model.
			const outcome: Outcome =
				this.#isWithdrawn(turn.id) || signal.aborted
					? { ended: "stopped" }
					: await this.#conversation.run(
							note === undefined
								? { id: turn.id, message: openingPrompt(turn), reply: turn.reply }
								: { id: turn.id, message: note, reply: "", operation: crypto.randomUUID() },
							{ ...transport, fetch: observed },
							signal,
							(text) => {
								const at = turn.reply.length;
								this.#movedAt = Date.now();
								turn.reply += text;
								void this.ctx.storage.put(`turn:${turn.id}`, turn).catch(() => {});
								emit({ type: "delta", text });
								this.#broadcast({ type: "delta", turnId: turn.id, at, text });
							},
							(id, at) => this.#steered(turn, id, base + at),
							() => this.#placeSteers(turn),
						);
			const failed = outcome.ended === "failed" ? outcome.error : null;
			if (failed !== null && !signal.aborted) fault = faultFrom(failed);
			status =
				outcome.ended === "stopped" ||
				(signal.aborted && !(nudged() && outcome.ended === "answered"))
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
		// Silent too long, it carries on from here; given up, it failed. An answer that came in time counts.
		if (status === "stopped" && signal.reason === CUT_OFF) status = "interrupted";
		if (status === "stopped" && signal.reason === GIVEN_UP) status = "failed";
		return this.#finish(accountId, turn, status, emit, from, fault);
	}

	async #finish(
		accountId: string,
		turn: Turn,
		status: Ended,
		emit: (event: TurnEvent) => void,
		from: number,
		fault: Fault | null,
	): Promise<Ended> {
		// Nothing steered from now on reaches the turn: it waits in order instead.
		if (this.#running?.id === turn.id) this.#running.ending = true;
		// However it ended, a turn whose task the owner cancelled meanwhile never carries on.
		if (this.#isWithdrawn(turn.id)) {
			status = "stopped";
			fault = null;
		}
		if (fault) turn.interruption = fault.state;
		// Whatever the run didn't read waits in the queue as it did, never in Pi's too.
		await this.#unsteer(turn);
		// The request's card shows whatever way the run ended; only a turn that ended on it waits.
		if (this.#takeRaised(turn) && status === "completed") status = "paused";
		if (turn.waitsForApproval) {
			if (status === "completed") status = "paused";
			if (status !== "paused") delete turn.waitsForApproval;
		}
		const endedAt = new Date().toISOString();
		Object.assign(turn, { status, endedAt });
		if (this.#turn === turn) this.#turn = null;
		// An interrupted turn logs nothing yet: what it says reaches the log once it ends.
		if (status !== "interrupted" && turn.reply.length > from) {
			this.#log.append(botReply(turn, from));
			turn.logged = turn.reply.length;
		}
		const keep = () => this.ctx.storage.put(`turn:${turn.id}`, turn);
		const waits = status === "interrupted" || status === "paused";
		await (waits ? keep() : this.#ending(turn, keep));
		this.ctx.storage.sql.exec("DELETE FROM ditto_live_turns WHERE turn_id = ?", turn.id);
		if (fault) {
			const met: MetFault = { turnId: turn.id, pair: turn.pair, fault, at: endedAt };
			await this.ctx.storage.put({ unfinished: turn.id, unrecorded: met });
			// The turn is saved, so a record that fails never keeps its end from the pages. Without a
			// fault any more, nothing else wakes the bot either.
			if (!(await this.#recordMet(accountId, turn.id))) await this.#inboxLater(accountId);
		} else if (status === "interrupted") {
			await this.ctx.storage.put("unfinished", turn.id);
		} else {
			// Only its own mark: a turn carried on after a pause never drops another's.
			if ((await this.ctx.storage.get<string>("unfinished")) === turn.id) {
				await this.ctx.storage.delete("unfinished");
			}
		}
		this.#giveBackScreen(turn.id);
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
