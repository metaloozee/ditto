import { Lifecycle, type LifecycleJobContext, type LifecycleJobOutcome } from "agents/lifecycle";
import { DurableObject } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as z from "zod/mini";

import { appNamed } from "./app-actions.ts";
import { AppReferences, isStillOpen } from "./app-references.ts";
import type { AppOrder, AppRefusal, AppSource, UsableApp } from "./app-rpc.ts";
import {
	type AppOrders,
	appsSection,
	type AppStanding,
	appTools,
	FIND_APP_ACTION,
	problemOf,
	RAN_OUT_OF_STEPS,
	REOPEN_APP_RESULT,
	RUN_APP_ACTION,
} from "./app-tools.ts";
import type {
	BotRpc,
	ConversationEvent,
	Fact,
	FactChange,
	FactEdit,
	FactSource,
	Found,
	History,
	JoinedResult,
	LoggedMessage,
	MemoryMatch,
	MovedFact,
	Pending,
	Queued,
	ResumeAnswer,
	RunEnd,
	Schedule,
	EditRefusal,
	ScheduleChange,
	ScheduledRun,
	ScheduleEdit,
	ScheduleTime,
	ScheduleView,
	StillGoing,
	Turn,
	TurnAppUse,
	TurnEvent,
	TurnRefusal,
	TurnShare,
	TurnStatus,
	TurnSteer,
	TurnWork,
	Untrusted,
} from "./bot-rpc.ts";
import {
	BOT_ERASED,
	awaitsCommand,
	isStartedByOwner,
	refOf,
	searched,
	sharesOf,
	staysInItsThread,
	SUBJECT_LENGTH,
	subjectOf,
} from "./bot-rpc.ts";
import {
	Conversation,
	historySearchTool,
	MessageLog,
	type Outcome,
	quotesUntrustedTurn,
	type ShellOrder,
	type Step,
	type Transport,
} from "./conversation.ts";
import { CoreMemory, memorySection, rememberTool, tidyPlan, tidyRequest } from "./core-memory.ts";
import type { Fault, Grant, MetFault, NoModel } from "./credentials-rpc.ts";
import { workspaceBot } from "./db/workspace-schema.ts";
import { hasGitHubApp } from "./github-app.ts";
import { instructionPrompt, type PendingInstruction, PendingInstructions } from "./instructions.ts";
import {
	jointAuthority,
	readVerdict,
	reviewPrompt,
	REVIEWS,
	withSteers,
} from "./lib/action-review.ts";
import { isInAccount, readAnswer, type StoredAnswer } from "./lib/actions.ts";
import { answerOrAbort } from "./lib/answer-or-abort.ts";
import { labelOf, repositoryIn, stepOf, whatWasDone } from "./lib/apps.ts";
import type { AuthEnv } from "./lib/auth.ts";
import { INCLUDED, offeredPair, offersPair, type Pair, withModelId } from "./lib/model-access.ts";
import { faultOf, isWithoutToolsText, onOperatorsAccount } from "./lib/provider-fault.ts";
import {
	FAILURES_BEFORE_PAUSE,
	readRule,
	ruleInWords,
	SCHEDULED_WORK_LENGTH,
} from "./lib/schedule-rules.ts";
import { instantAt, timeIn, timeZoneNamed } from "./lib/schedule-times.ts";
import { READ_SITE_LIST, readSiteList } from "./lib/site-list.ts";
import { SITE_SETS } from "./lib/site-sets.ts";
import {
	type BotFaults,
	type HoldPoint,
	type KeptConversation,
	type ScheduleDue,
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
import { fetchForTurn } from "./provider-check.ts";
import { REQUEST_REFUSED } from "./provider-fetch.ts";
import { completionsModel, providerModel } from "./provider-model.ts";
import { OPEN_PULL_REQUEST, pullRequestTool } from "./pull-request-tool.ts";
import { repeatsWhatOnlyRecalled } from "./recalled-words.ts";
import {
	describeSchedule,
	pausedSchedulesSection,
	type ScheduleOrder,
	type ScheduleOrders,
	scheduleTools,
	zoneOf,
} from "./schedule-tools.ts";
import { firstRunAfter, MAX_SCHEDULES, runOf, Schedules, viewOf, withEdit } from "./schedules.ts";
import { followedTool, sharedProfileSection, shareTool } from "./shared-profile.ts";
import {
	bringsBotWords,
	handsWorkOn,
	instructions,
	openingPrompt,
	type Orders,
	READ_RESULT_FILE,
	teamTools,
	threadSource,
	unquoted,
	workerTools,
	ownersRequest,
} from "./team.ts";
import type { ToolOutcome } from "./tool-answer.ts";
import { isForWorkThreads, workThreadInstructions } from "./work-thread-tools.ts";
import type {
	ActedOnScreen,
	ActionApproval,
	ReconnectRequest,
	ActionKind,
	AnsweredAction,
	Assignment,
	BlockedSite,
	ChangeOutcome,
	ComputerBusy,
	ChangeStanding,
	EndedCommand,
	ActionOf,
	GatedAction,
	RuledKind,
	GatedOutcome,
	HandedOn,
	SchedulesOfBot,
	InstructionDelivery,
	Member,
	NotRun,
	OpenedPage,
	OrderingTurn,
	PublishOutcome,
	ReadSiteList,
	ReturnedResult,
	SaidToBot,
	SentAction,
	ShellAction,
	ShellJob,
	StoppedThread,
	TaskView,
	WorkThreadView,
	Team,
	ThreadDelivery,
	ThreadPost,
	ThreadReply,
	BotActivity,
	TurnStanding,
	Verdict,
	WorkspaceRpc,
	WorkThreadIdentity,
} from "./workspace-rpc.ts";
import {
	appsReadIn,
	endedCommandSchema,
	MAX_WORK_THREADS,
	oneLine,
	saidToBotSchema,
	threadReplySchema,
} from "./workspace-rpc.ts";

type Granted = Exclude<Grant, { refused: unknown }>;
type Ended = Exclude<TurnStatus, "running">;

interface Running {
	id: string;
	key?: string;
	controller: AbortController;
	stopping?: Promise<void>;
	placed?: Promise<void>;
	ending?: true;
}

const encoder = new TextEncoder();

const PENDING_LIMIT = 100;

const HISTORY_PAGE = 20;

const FOUND_LIMIT = 100;

const SOCKET = "conversation";

const SYNC_TRIES = 5;

const MEMORY_FOUND_LIMIT = 50;

const IDLE_TIDY = "idle-tidy";

const IDLE_AFTER_MS = 60 * 60_000;

const TIDY_TIMEOUT_MS = 60_000;

const CARRY_ON = "carry-on";

const CARRY_ON_BUSY_MS = 5_000;

const CARRY_ON_FALLBACK_MS = 60 * 60_000;

const INBOX = "inbox";

const TASK_STARTED = "task-started";

const TURN_STARTED = "turn-started";

const THREAD_RELEASED = "thread-released";

const TASK_ENDED = "task-ended";

const SETTLE_KEPT = "settle-kept";

const TAKEN_MS = 60_000;

const SCHEDULE_DUE = "schedule-due";

const SCHEDULES_HELD = "schedules-held";

const SCHEDULES_SETTLED = "schedules-settled";
const STOP_RUN = "stop-run";

const SAID = "said";

const WROTE = "wrote";

const THREAD_REPLY = "thread-reply";

const APP_TURN_OVER = "app-turn-over";

const COMMAND_BACK = "command-back";

const STOP_AWAITED = "stop-awaited";

const askedOwnerForApps = ({ approvals, uncertain, reconnects, apps }: Turn) =>
	Boolean(
		approvals?.length ||
		uncertain?.length ||
		reconnects?.length ||
		apps?.some(({ kind }) => kind === "change"),
	);

const CUT_OFF = "cut off to carry on";
const GIVEN_UP = "given up";

const placementOf = ({ id, placedAs = id }: Queued) => placedAs;

const unsteered = ({ id, message, queuedAt, key, zone }: Queued): Queued => ({
	id,
	message,
	queuedAt,
	...(key ? { key } : {}),
	...(zone ? { zone } : {}),
});

type Received = { accountId: string } & (
	| { assignment: Assignment }
	| { result: ReturnedResult }
	| { thread: ThreadDelivery }
	| { run: ScheduledRun }
);

const receivedId = (received: Received) =>
	"result" in received
		? received.result.id
		: "thread" in received
			? received.thread.id
			: "run" in received
				? received.run.id
				: received.assignment.id;

function reportedTogetherWith(first: Received, inbox: readonly Received[]): ReturnedResult[] {
	if (!("result" in first) || !first.result.workThread) return [];
	const { id, within } = first.result;
	return inbox.flatMap((each) =>
		"result" in each &&
		each.result.workThread &&
		each.result.id !== id &&
		each.result.within?.task === within?.task
			? [each.result]
			: [],
	);
}

function reportAlone(result: ReturnedResult): JoinedResult {
	const { within: _, appsRead: __, ...report } = result;
	return report;
}

function openingOf(
	received: Received,
	together: readonly ReturnedResult[] = [],
): Pick<
	Turn,
	| "message"
	| "assignment"
	| "result"
	| "joined"
	| "thread"
	| "schedule"
	| "zone"
	| "read"
	| "appsRead"
> {
	if ("run" in received) {
		const { id: _, schedule, read, appsRead, ...run } = received.run;
		return {
			message: run.what,
			schedule: { id: schedule, ...run },
			...(read && { read }),
			...appsReadIn({ appsRead }),
		};
	}
	if ("thread" in received) {
		const { id: _, text, at: __, thread: where, appsRead, zone, ...thread } = received.thread;
		const post = { ...where, ...thread };
		const bot = threadSource(post);
		return {
			message: thread.catchUpFor ? caughtUpText(thread.earlier) : text,
			thread: post,
			...(zone ? { zone } : {}),
			...(bot ? { read: { kind: "bot", bot: bot.name } } : {}),
			...appsReadIn({ appsRead }, ...thread.earlier),
		};
	}
	if ("result" in received) {
		const { id: _, text, within, appsRead, ...result } = received.result;
		return {
			message: text,
			...(within ? { assignment: within } : {}),
			result,
			...(together.length ? { joined: together.map(reportAlone) } : {}),
			read: { kind: "bot", bot: result.from.name },
			...appsReadIn({ appsRead }, ...together),
		};
	}
	const { id: _, brief, appsRead, ...assignment } = received.assignment;
	return {
		message: brief,
		assignment,
		read: { kind: "bot", bot: assignment.from.name },
		...appsReadIn({ appsRead }, ...(assignment.instructions ?? [])),
	};
}

interface CarryOn {
	accountId: string;
	request: BlockedSite;
}

type Carry = (
	resumed: Turn,
	grant: Granted,
	signal: AbortSignal,
	answered: string[],
) => Promise<unknown>;

interface Resumption {
	waits: (turn: Turn) => boolean;
	ready: (paused: Turn) => Promise<Carry | { outcome: LifecycleJobOutcome }>;
}

interface Sending {
	key?: string;
	takes?: string[];
	zone?: string;
}

interface UnrecordedFault extends MetFault {
	turnId: string;
	pair: Pair;
}

const NO_OWNER_WORDS = "(The owner hasn't written in this group thread yet.)";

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

function pageOf(url: string): string {
	const { hostname, pathname } = new URL(url);
	return `${hostname}${pathname.replace(/\/+$/, "")}`;
}

const ownerMessage = (id: string, text: string, at: string, turnId = id): LoggedMessage => ({
	id,
	turnId,
	speaker: "owner",
	text,
	at,
});

const saidOf = ({ id, message, queuedAt }: Queued): SaidToBot => ({
	id,
	text: message,
	at: queuedAt,
});

const openingMessage = ({
	id,
	message,
	startedAt,
	assignment,
	result,
	thread,
	schedule,
}: Turn): LoggedMessage => ({
	...ownerMessage(id, message, startedAt),
	...(assignment || result
		? { speaker: "requester" }
		: thread && (thread.catchUpFor ? threadSource(thread) : thread.from !== "owner")
			? { speaker: "member" }
			: schedule
				? { speaker: "schedule" }
				: {}),
});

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
	const stillBlocked = hosts("allowed");
	if (stillBlocked) return `The page did not load: the shared computer blocked ${stillBlocked}.`;
	if (opened.error) return "The page did not load. The computer could not reach the site.";
	return `The page loaded through the shared computer's filter: the site answered HTTP ${opened.status ?? "with no status"}. This only shows the site can be reached: the page is not open in the computer's browser.`;
}

const NOT_ON_SCREEN: Record<
	Exclude<Extract<ActedOnScreen, { refused: unknown }>, ComputerBusy>["refused"] | "ended",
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

const APPROVAL_BACK = "approval-back";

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

const RECONNECT_BACK = "reconnect-back";

interface ReconnectBack {
	accountId: string;
	request: ReconnectRequest;
}

function isReconnectBack(payload: unknown): payload is ReconnectBack {
	if (typeof payload !== "object" || payload === null) return false;
	const { accountId, request } = payload as Partial<Record<keyof ReconnectBack, unknown>>;
	return (
		typeof accountId === "string" &&
		typeof request === "object" &&
		request !== null &&
		typeof (request as Partial<ReconnectRequest>).id === "string" &&
		typeof (request as Partial<ReconnectRequest>).turn === "string"
	);
}

function reconnectAnswer(turn: Turn, { app, status }: ReconnectRequest): string {
	const { name } = app;
	const answers: Record<ReconnectRequest["status"], string> = {
		waiting: `The owner hasn't answered yet, so ${name} still can't be used. Carry on without it.`,
		reconnected: `The owner signed in to ${name} again with the same account, so you can use it again. Run what you still need, then carry on.`,
		different: `The owner signed in to ${name} with a different account. The account you used is gone, and the new one is off for you until the owner switches it on in your settings. Carry on without it, say so, and don't try another account or app instead.`,
		declined: `The owner chose not to sign in to ${name} again for now. Carry on without it, say what is missing, and don't try another account or app instead.`,
	};
	return `${answers[status]}\nThis was in ${taskOf(turn)}`;
}

const UNCERTAIN_BACK = "uncertain-back";

interface UncertainBack {
	accountId: string;
	answered: StoredAnswer;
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

const COMPUTER_BACK = "computer-back";

const computerBackSchema = z.object({
	accountId: z.string(),
	wait: z.string(),
	turnId: z.string(),
});

const computerTurn = (turn: Turn) =>
	`It's your turn on the computer now. What you asked for there hasn't happened, so do it again, then carry on.\nThis was in ${taskOf(turn)}`;

const CARRIES_ON: ReadonlySet<string> = new Set([
	CARRY_ON,
	APPROVAL_BACK,
	UNCERTAIN_BACK,
	RECONNECT_BACK,
	COMMAND_BACK,
	COMPUTER_BACK,
]);

const commandBackSchema: z.ZodMiniType<{ accountId: string; ended: EndedCommand }> = z.object({
	accountId: z.string(),
	ended: endedCommandSchema,
});

function commandEnd(turn: Turn, { command, job, end }: EndedCommand): string {
	const after =
		end === "lost"
			? "The shared computer stopped or was replaced while it ran, so its outcome is unknown: it may have finished, or stopped half-way. Don't run it again on your own. Look at what it left behind if you can, and tell the owner the outcome is unknown."
			: `${describeEnd({ ...end, job })}\nRead its output with job "${job}", then carry on. Don't run it again to see it.`;
	return `The command you waited for is over: ${quoted({ kind: "shell", command })}\nThis was in ${taskOf(turn)}\n${after}`;
}

const SCREEN_WAIT_SECONDS = 5 * 60;
const SCREEN_ASK_MS = 3_000;
const SHELL_WAIT_SECONDS = 30;

const REVIEW_TIMEOUT_MS = 30_000;

const NOT_CHECKING = "There is no result to check in this turn.";
const BOT_OFFER_BEFORE_WORK_THREADS = "botOffer";
type EarlierBotOffer = { offered: string; request: string; at: string };
const NOT_THE_OWNERS_TURN =
	"Only a turn that the owner's own message started can do this, so nothing changed.";
const NOT_ORDERED = "This bot is not a member of the workspace, so it can't give orders.";

const cutShort = (use: TurnAppUse): TurnAppUse =>
	use.phase === "working"
		? { ...use, phase: "failed", problem: `Stopped before ${use.app.name} answered` }
		: use;

type ChipStanding = Pick<TurnAppUse, "phase" | "problem" | "kind"> & { at?: string };

type Refused = NotRun["refused"];

const NOT_RUN: Record<ActionKind, Partial<Record<Refused, string>>> = {
	shell: {
		stopped: "The shared computer is stopped, so the command didn't run.",
		cancelled: "The owner cancelled this task, so the command didn't run. Stop here.",
		"not-a-member": "This bot is not a member of the workspace, so it can't use its computer.",
		"not-an-action": "That is not a command the shell runs.",
		denied:
			"The owner's rules never allow this command, so it didn't run. Don't try it another way.",
		declined:
			"The owner declined this command in this task, so it didn't run. Don't run it again; carry on without it or ask the owner.",
		expired:
			"The owner didn't answer the approval request for this command in time, so it didn't run.",
		"computer-refused": "The computer refused the command, so it didn't run.",
	},
	app: {
		denied:
			"The owner's rules never allow this change, so it wasn't made. Don't try it another way.",
		declined:
			"The owner declined this change, so it wasn't made. Don't ask for it again in this task; carry on without it or tell the owner what you need.",
		expired:
			"The approval for this change ran out before it was used, so it wasn't made. Don't ask for it again in this task; tell the owner.",
	},
	push: {
		stopped: "The shared computer is stopped, so nothing was pushed.",
		cancelled: "The owner stopped this work, so nothing more was sent to GitHub. Stop here.",
		"not-a-member": "This bot is not a member of the workspace, so it can't push.",
		declined:
			"The owner declined this push, so nothing was pushed. Don't ask for it again; say in your result which folder and commit hold the work.",
		expired:
			"The approval for this push ran out before it was used, so nothing was pushed. Don't ask for it again; say in your result which folder and commit hold the work.",
	},
};

function describeEnd({ job, state, exit }: Pick<ShellJob, "job" | "state" | "exit">): string {
	if (state === "running") return `It is still running: read it again with job "${job}".`;
	if (state === "exited") return `It exited with code ${exit}.`;
	return state === "timed-out"
		? "The command timed out and its process group was stopped."
		: "It was stopped.";
}

function describeJob(job: ShellJob): string {
	const state = describeEnd(job);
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

const hasReadBesidesBots = ({ read, appsRead }: Turn) =>
	appsRead !== undefined || (read !== undefined && read.kind !== "bot");

const ownersWords = (turn: Turn): string =>
	[
		...(isStartedByOwner(turn) ? [turn.message] : []),
		...(turn.schedule ? [turn.schedule.asked] : []),
		...(turn.steered ?? []).map(({ message }) => message),
	].join("\n");

const placedIn = (turn: Turn): { at: number }[] => [
	...(turn.siteRequests ?? []),
	...(turn.approvals ?? []),
	...(turn.uncertain ?? []),
	...(turn.reconnects ?? []),
	...(turn.refusedPushes ?? []),
	...(turn.steered ?? []),
	...(turn.instructed ?? []),
];

const WORK_OF_TOOL: Partial<Record<string, TurnWork>> = {
	[FIND_APP_ACTION]: "apps",
	[RUN_APP_ACTION]: "apps",
	[REOPEN_APP_RESULT]: "apps",
	open_page: "web",
	use_screen: "web",
	shell: "computer",
	publish_file: "computer",
	[OPEN_PULL_REQUEST]: "computer",
	remember: "memory",
	write_memory_file: "memory",
};

function workOf(step: Step): TurnWork | undefined {
	if (step.does === "writes") return undefined;
	return (step.does === "calls" && WORK_OF_TOOL[step.tool]) || "thinking";
}

function movePlacesBack(turn: Turn, end: number): void {
	for (const placed of placedIn(turn)) placed.at = Math.min(placed.at, end);
}

function wordsForThread(turn: Turn): string {
	const cuts = [0, ...placedIn(turn).map(({ at }) => at), turn.reply.length].sort((a, b) => a - b);
	return cuts
		.map((cut, index) => turn.reply.slice(cut, cuts[index + 1] ?? cut).trim())
		.filter(Boolean)
		.join("\n\n");
}

const KEY_STAYS_WITH_CREDENTIALS = "the-operators-key-stays-with-credentials";
const MODEL_STOPPED = "The model stopped answering.";
const MODEL_WITHOUT_TOOLS =
	"This reply stopped because its model can’t use tools. Choose another model and ask again.";
const TURN_REFUSED = "This reply stopped because the provider refused the request.";
const NO_MODEL = {
	connection:
		"This reply stopped because its model connection was removed. Choose a model and ask again.",
	model: "This reply stopped because its model is no longer offered. Choose a model and ask again.",
};

const NO_PAIR: Pair = { connectionId: "none", model: "none" };

function whyNoRun({ gone }: NoModel): string {
	if (!gone) {
		return "This run couldn’t start because no model is chosen. Choose a default model in Settings.";
	}
	const { what, pair } = gone;
	const model = pair.name ?? pair.model;
	return what === "model"
		? `This run couldn’t start because its model, ${model}, is no longer offered. Choose another model.`
		: `This run couldn’t start because the connection for its model, ${model}, was removed. Choose another model.`;
}

const isRefusal = (outcome: Outcome, answer: Response | "unreachable" | null) =>
	outcome.ended === "failed" &&
	outcome.error.includes(REQUEST_REFUSED) &&
	answer instanceof Response &&
	!answer.ok;

const checksResult = ({ result, joined = [] }: Turn) =>
	[result, ...joined].some((each) => each !== undefined && !each.stalled);

const deliveriesReadIn = ({ id, joined = [] }: Pick<Turn, "id" | "joined">) => [
	...joined.map((each) => each.id),
	id,
];

function taskOf(turn: Turn): string {
	const { message, startedAt, assignment, result, schedule } = turn;
	const quoted = message.length > TASK_QUOTED ? `${message.slice(0, TASK_QUOTED)}…` : message;
	if (result && checksResult(turn)) {
		return `the turn where you read ${result.from.name}'s result for "${result.title}" at ${startedAt}, given again above`;
	}
	if (result) {
		return `the turn where you read ${result.from.name}'s result for "${result.title}" at ${startedAt}, which says:\n"""\n${quoted}\n"""`;
	}
	if (schedule) {
		return `the work they scheduled for ${timeIn(schedule.zone, schedule.due)}, which says:\n"""\n${quoted}\n"""`;
	}
	return assignment
		? `the task ${assignment.from.name} assigned you at ${startedAt}, with this brief:\n"""\n${quoted}\n"""`
		: `the task they gave you at ${startedAt}, in this message:\n"""\n${quoted}\n"""`;
}

const STOPPED_QUOTED = 200;

const inTheirWords = (words: string) =>
	`\n"""\n${words.length > STOPPED_QUOTED ? `${words.slice(0, STOPPED_QUOTED)}…` : words}\n"""`;

const stoppedThread = ({ id, ownerWrote }: StoppedThread) =>
	`the work thread ${id}, which sends no report. You started it when the owner wrote:${inTheirWords(ownerWrote)}`;

function stoppedWork({ message, startedAt, assignment, result, thread, schedule }: Turn): string {
	if (schedule) {
		return `the work the owner scheduled for ${timeIn(schedule.zone, schedule.due)}, when they wrote:${inTheirWords(schedule.asked)}`;
	}
	if (result) return `the turn where you read ${result.from.name}'s result at ${startedAt}.`;
	if (assignment) return `the task ${assignment.from.name} assigned you at ${startedAt}.`;
	if (thread) return `your answer in the group thread at ${startedAt}.`;
	return `what the owner asked at ${startedAt}, when they wrote:${inTheirWords(message)}`;
}

const carryingOn = (turn: Turn, note: string) =>
	checksResult(turn) ? `${openingPrompt(turn)}\n\n${note}` : note;

function lostAction(action: GatedAction): string {
	switch (action.kind) {
		case "shell":
			return `The computer stopped answering after this command was sent, so nobody can tell whether it ran:\n"""\n${action.command}\n"""`;
		case "app":
			return `${action.app.name} never answered after ${quoted(action)}\nNobody can tell whether it was made.`;
		case "push":
			return `GitHub never answered after ${quoted(action)}`;
	}
}

function quoted(action: GatedAction): string {
	switch (action.kind) {
		case "shell":
			return `the command:\n"""\n${action.command}\n"""`;
		case "app":
			return `this change with ${RUN_APP_ACTION}, in ${labelOf(action)}:\n"""\n{"action": "${action.action}", "arguments": ${action.args}}\n"""`;
		case "push":
			return `the push of ${action.commit} to the branch ${action.branch} of ${action.repository} with ${OPEN_PULL_REQUEST}, titled "${action.title}"`;
	}
}

const answersAwaited = (turn: Turn & { waitsForApproval?: string }): string[] =>
	turn.waitsForAnswers ?? (turn.waitsForApproval ? [turn.waitsForApproval] : []);

const alsoAwaiting = (turn: Turn, id: string) => [...new Set([...answersAwaited(turn), id])];

function withoutWaits(waiting: Turn & { waitsForApproval?: string }): Turn {
	const {
		waitsForAnswers: _,
		waitsForApproval: __,
		waitsForSites: ___,
		answered: ____,
		waitsForCommands: _____,
		...turn
	} = waiting;
	return turn;
}

function waitingOnUncertain(
	turn: Turn,
	{ id, task }: SentAction,
	inWorkThread: boolean,
): Pick<Turn, "waitsForAnswers" | "uncertain"> {
	const cards = turn.uncertain ?? [];
	const isAskedHere = inWorkThread || task === turn.id;
	return {
		waitsForAnswers: alsoAwaiting(turn, id),
		...(isAskedHere && !cards.some((card) => card.id === id)
			? { uncertain: [...cards, { id, at: turn.reply.length }] }
			: {}),
	};
}

function afterUncertain({ answer, kind }: AnsweredAction): string {
	if (answer === "found") {
		return "Ditto then found that branch and commit on GitHub, so the push arrived. Call it again now, exactly as it was, to get the pull request: nothing is pushed twice.";
	}
	if (answer === "declined") {
		return "The owner doesn't want it tried again, in any form. It may still have gone through: say so, and carry on without it.";
	}
	return kind === "push"
		? "The branch isn't on GitHub, and the owner allows one more try. Call it again now, exactly as it was, then carry on."
		: "The owner allows one more try. Run it again now, exactly as it was, then carry on. Say that the first try may have gone through too.";
}

function uncertainAnswer(turn: Turn, answered: AnsweredAction): string {
	return `${lostAction(answered)}\nThis was in ${taskOf(turn)}\n${afterUncertain(answered)}`;
}

function approvalAnswer(turn: Turn, approval: ActionApproval): string {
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
	return `The owner ${answer} ${quoted(approval.action)}\nThis was in ${taskOf(turn)}\n${next}`;
}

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

const notNow = (host: string) =>
	`The owner chose Not now for ${host}, so the shared computer still can't reach it. Carry on with the task without it if you can, or stop; either way, say which.`;

const TASK_QUOTED = 1_000;

function aboutTask(turn: Turn, host: string): string {
	return `The owner answered your request to reach ${host} in ${taskOf(turn)}\nCarry on with that task only.`;
}

const pausedItself = ({ paused }: Schedule) => paused?.by === "failures";

const pauseNoticeOf = (run: string) => `${run}-paused`;

const botReply = (turn: Turn, from = 0): LoggedMessage => ({
	id: from ? `${turn.id}:reply:${from}` : `${turn.id}:reply`,
	turnId: turn.id,
	speaker: "bot",
	text: turn.reply.slice(from),
	at: turn.endedAt ?? turn.startedAt,
});

const ERASED = "erased";
const WORKSPACE_ID = "workspaceId";
const WORK_THREAD = "workThread";
const JOINED = "joined:";
const STOPPING = "stopping:";
const ENDED_ALREADY_STUCK = "endedAlreadyStuck";

function unerased(ctx: DurableObjectState, env: AuthEnv): DurableObjectState {
	const { kv, sql } = ctx.storage;
	if (!kv.get(ERASED)) return ctx;
	if (env.TEST_HOOKS !== "on") throw new Error(BOT_ERASED);
	const keys = Array.from(kv.list(), ([key]) => key);
	const tables = sql
		.exec<{ name: string }>(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB '_cf_*'",
		)
		.toArray()
		.map(({ name }) => name);
	throw new Error(`${BOT_ERASED} Its storage holds: ${[...keys, ...tables].join(", ")}`);
}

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
					(text) => this.#source(text),
				),
				writeFileTool(
					() => this.#files,
					(text) => this.#source(text),
				),
				memorySearchTool(
					(query, limit) => searchMemory(this.#memory, this.#files, query, limit),
					(source) => this.#read(this.#running?.id, source),
				),
				shareTool(
					() => this.#memory,
					(text) => this.#source(text),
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
				...(this.env.TEST_HOOKS === "on" ? [testScreenshot] : []),
			],
			instructions: () =>
				this.#workThread()
					? workThreadInstructions(hasGitHubApp(this.env))
					: instructions(this.#team),
			turnTools: () =>
				this.#workThread()
					? [
							...workerTools(this.#orders),
							...appTools(this.#apps, this.#appOrders),
							...(hasGitHubApp(this.env)
								? [
										pullRequestTool((asked, call) =>
											this.#openPullRequest(this.#turn?.id, asked, call),
										),
									]
								: []),
						]
					: [
							...teamTools(this.#team, this.#turn, this.#orders),
							...scheduleTools(this.#turn, this.#scheduleOrders),
							...appTools(this.#apps, this.#appOrders),
						],
			zone: () => zoneOf(this.#turn),
			offers: (tool) => !this.#workThread() || isForWorkThreads(tool),
			sections: [
				appsSection(() => this.#apps),
				memorySection(() => this.#memory),
				sharedProfileSection(() => this.#sharedPreferences()),
				pausedSchedulesSection(() =>
					this.#schedules
						.all()
						.filter(pausedItself)
						.map(({ id }) => id),
				),
			],
			untrusted: (message) =>
				quotesUnverified(message) ||
				quotesUntrustedTurn(message) ||
				bringsBotWords(message) ||
				(message.role === "toolResult" &&
					[
						"shell",
						"use_screen",
						READ_RESULT_FILE,
						RUN_APP_ACTION,
						REOPEN_APP_RESULT,
						OPEN_PULL_REQUEST,
					].includes(message.toolName)),
			recall: (turnId) => this.#recall(turnId),
			repeatedRecalled: async (turnId) =>
				(await this.ctx.storage.get<Turn>(`turn:${turnId}`))?.repeatsRecalled === true,
			stoppedWork: async (turnId) => {
				const turn = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
				return turn?.status === "stopped" ? stoppedWork(turn) : undefined;
			},
			stoppedThreads: () =>
				(this.#team?.stoppedThreads ?? []).map((thread) => ({
					id: thread.id,
					work: stoppedThread(thread),
				})),
		},
	);
	readonly #recalled = new Map<string, Turn>();
	readonly #moving = new Map<string, Promise<{ shared: string } | { refused: string }>>();
	#reading = false;
	#team: Team | null = null;
	#listedIn: string | null = null;
	readonly #orders: Orders = {
		clonesPrivateCode: hasGitHubApp(this.env),
		team: async () => (await (await this.#workspace())?.team(this.#botId)) ?? null,
		apps: async () => (await (await this.#workspace())?.appsOfOthers(this.#botId)) ?? [],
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
		startWorkThread: async (order) => {
			const from = this.#ordering();
			const workspace = await this.#workspace();
			if (!from || !workspace) return { refused: NOT_ORDERED };
			const operation = `${from.id}:${order.operation}`;
			const made = await workspace.startWorkThread(this.#botId, { ...order, operation }, from);
			if ("refused" in made) return made;
			const { id, waitsFor } = made.assigned;
			return waitsFor?.kind === "place"
				? {
						text: `Started as ${id}. ${MAX_WORK_THREADS} work threads run already, so it waits for a place and then begins on its own.`,
					}
				: { text: `Started as ${id}. It works on its own.` };
		},
		messageWorkThread: async (order) => {
			const turn = this.#turn;
			const workspace = await this.#workspace();
			if (!turn || !workspace) return { refused: NOT_ORDERED };
			const operation = `${turn.id}:${order.operation}`;
			const sent = await workspace.messageWorkThread(this.#botId, {
				...order,
				...appsReadIn(turn, ...this.#recalled.values()),
				operation,
			});
			if ("refused" in sent) return sent;
			return { text: "Sent. The thread reads it at its next step." };
		},
		stopWorkThread: async (task) => {
			const turn = this.#turn;
			const workspace = await this.#workspace();
			if (!turn || !workspace) return { refused: NOT_ORDERED };
			const ended = await workspace.stopWorkThread(this.#botId, task, turn.id);
			return "refused" in ended ? ended : { text: `Stopped "${ended.stopped.title}".` };
		},
		readFile: async (name, from, task) => {
			const turn = this.#turn;
			const workspace = await this.#workspace();
			if (!turn?.result || !workspace) return { refused: NOT_CHECKING };
			const report = this.#reportOn(turn, task);
			if ("refused" in report) return report;
			await this.#read(turn.id, { kind: "bot", bot: turn.result.from.name });
			return await workspace.readResultFile(this.#botId, report.delivery, name, from);
		},
		judge: async ({ task, ...judgement }) => {
			const turn = this.#turn;
			const workspace = await this.#workspace();
			if (!turn?.result || !workspace) return { refused: NOT_CHECKING };
			const report = this.#reportOn(turn, task);
			if ("refused" in report) return report;
			return await workspace.judge(this.#botId, {
				...judgement,
				...appsReadIn(turn, ...this.#recalled.values()),
				turn: report.delivery,
			});
		},
		propose: async (text) => {
			const turn = this.#turn;
			if (!turn?.assignment || !text.trim()) return { refused: "Say what the result is." };
			await this.#annotate(turn.id, () => ({ proposed: text }));
			return { text: "Noted. It is sent once your reply ends, so end it now." };
		},
	};
	readonly #scheduleOrders: ScheduleOrders = {
		schedule: (order) => this.#schedule(order),
		listSchedules: () => this.#listSchedules(),
		cancelSchedule: (id) => this.#cancelSchedule(id),
	};
	#apps: AppStanding = { usable: [], isSetUp: false, earlier: [] };
	#appWork: { turnId: string; problem?: string } | null = null;
	readonly #appOrders: AppOrders = {
		find: async (app, query) => {
			const turnId = this.#turn?.id;
			const workspace = await this.#workspace();
			if (!turnId || !workspace) return { refused: "not-a-member" };
			this.#appWork = { turnId };
			const found = await workspace.findAppActions(this.#botId, turnId, app, query);
			if ("failed" in found) await this.#waitToReconnect(turnId, found);
			const named = appNamed(this.#apps.usable, app);
			if (!("actions" in found) && named) this.#noteLastingProblem(turnId, found, named);
			return found;
		},
		run: async (order, call) => {
			const turnId = this.#turn?.id;
			const workspace = await this.#workspace();
			if (!turnId || !workspace) return { refused: "not-a-member" };
			this.#appWork = { turnId };
			const named =
				appNamed(this.#apps.usable, order.app) ??
				appNamed(await workspace.usableApps(this.#botId), order.app);
			const step = stepOf(order);
			if (named) await this.#useApp(turnId, named, step, { phase: "working" });
			const sends = (standing: ChangeStanding) =>
				workspace.runAppAction(this.#botId, turnId, order, call, standing);
			let answered = await sends({ hasReadApp: this.#hasReadApp(turnId) });
			while ("needsReview" in answered) {
				const { needsReview, digest } = answered;
				const verdict = await this.#review(turnId, needsReview);
				answered = await sends({ hasReadApp: true, review: { digest, verdict } });
			}
			if ("gated" in answered) return this.#changed(turnId, step, order, named, answered.gated);
			const read = answered;
			if (this.#isStopped(turnId)) return { refused: "cancelled" };
			if ("failed" in read) await this.#waitToReconnect(turnId, read);
			const saysWhatTheAppHolds =
				"part" in read || "nothing" in read || ("failed" in read && read.detail !== undefined);
			if (!named) return saysWhatTheAppHolds ? { refused: "no-such-app" } : read;
			if (saysWhatTheAppHolds) {
				const { connection } = named;
				await this.#read(turnId, { kind: "app", app: labelOf(named) });
				await this.#drawOn(turnId, [{ connection, ...repositoryIn(order.args) }]);
			}
			const quote =
				"part" in read || "nothing" in read
					? await this.#appResults.keep({ turn: turnId, call, by: named, ...order, read })
					: "";
			if ("refused" in read) await this.#useApp(turnId, named, step, null);
			else if ("failed" in read && read.failed !== "not-found") {
				const problem = problemOf(read, named.app.name);
				await this.#useApp(turnId, named, step, { phase: "failed", problem });
				this.#noteLastingProblem(turnId, read, named);
			} else await this.#useApp(turnId, named, step, { phase: "done" });
			return "part" in read ? { ...read, quote } : read;
		},
		reopen: async (id, from) => {
			const turnId = this.#turn?.id;
			const workspace = await this.#workspace();
			const kept = this.#appResults.part(id, from);
			if (!turnId || !workspace || !kept) return { missing: "result" };
			this.#appWork = { turnId };
			const { result, quote, isEmpty, isFirst, next } = kept;
			const told = isEmpty ? "" : await this.#conversation.toolAnswer(RUN_APP_ACTION, quote);
			const text = isEmpty ? null : unquoted(quote, told ?? "");
			const before = await this.ctx.storage.get<Turn>(`turn:${kept.turn}`);
			const { connection, repository, at } = result;
			const refused = await workspace.whyNotReopen(this.#botId, turnId, connection, repository);
			if (refused) return { refused, result };
			if (text === undefined) return { missing: "content" };
			await this.#read(turnId, { kind: "app", app: labelOf(result) });
			await this.#quoted([kept.turn]);
			await this.#useApp(turnId, result, whatWasDone(result), { phase: "earlier", at });
			const usable = await workspace.usableApps(this.#botId);
			const mayQuote = before?.appSources?.every((source) => isStillOpen(usable, source));
			const isAnswered = isFirst && kept.turn !== turnId && mayQuote;
			const reply = isAnswered ? before?.reply : undefined;
			return { result, text, ...(reply && { reply }), ...(next && { next }) };
		},
		missing: async (asked) => {
			const turn = this.#turn;
			const workspace = await this.#workspace();
			if (!turn || !workspace) return { found: { unknown: "unavailable" }, canHandOn: false };
			const found = await workspace.missingApp(this.#botId, asked);
			const canHandOn = this.#team !== null && handsWorkOn(this.#team, turn);
			if ("missing" in found && !(canHandOn && found.holders.length > 0)) {
				const { missing: app, accounts } = found;
				await this.#annotate(turn.id, () => ({ missingApp: { app, accounts } }));
			}
			return { found, canHandOn };
		},
	};
	#shared: { turnId: string | undefined; preferences: Promise<string[]> } | null = null;
	readonly #log: MessageLog;
	readonly #memory: CoreMemory;
	readonly #files: MemoryFiles;
	readonly #appResults: AppReferences;
	readonly #instructions: PendingInstructions;
	readonly #schedules: Schedules;
	#scheduling: Promise<unknown> = Promise.resolve();
	#accountId: string | null = null;
	#workspaceId: Promise<string | undefined> | null = null;
	#opened: Promise<void> | null = null;
	#running: Running | null = null;
	#movedAt = 0;
	#turn: Turn | null = null;
	#queueing: Promise<unknown> = Promise.resolve();
	#stopping: Promise<unknown> = Promise.resolve();
	readonly #taken = new Map<string, { message: string; turnId: string; at: number }>();
	#draining = false;
	#recoverAfter: string | null = null;
	#resuming: string | null = null;
	#changes = 0;
	#toldActivity: string | undefined;
	#tellingActivity: Promise<void> = Promise.resolve();
	#raised: { turnId: string; requests: { host: string; url: string }[] } | null = null;
	#tidying: { controller: AbortController; done: Promise<unknown> } | null = null;
	#inboxTried: string | null = null;
	#faults: Required<BotFaults> | null = null;
	#erasePauseMs = 0;
	readonly #held = new Map<
		HoldPoint,
		{ waiting: boolean; promise: Promise<void>; resolve: () => void }
	>();
	readonly #lifecycle: Lifecycle<AuthEnv>;

	constructor(ctx: DurableObjectState, env: AuthEnv) {
		super(unerased(ctx, env), env);
		this.#log = new MessageLog(ctx.storage.sql);
		this.#memory = new CoreMemory(ctx.storage.sql);
		this.#files = new MemoryFiles(ctx.storage.sql);
		this.#appResults = new AppReferences(ctx.storage.sql);
		this.#instructions = new PendingInstructions(ctx.storage.kv);
		this.#schedules = new Schedules(ctx.storage);
		ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS ditto_live_turns (turn_id TEXT PRIMARY KEY)");
		const ours = (socket: WebSocket) => ctx.getTags(socket).includes(SOCKET);
		this.#lifecycle = Lifecycle.install(this)
			.use(this.#conversation.harness)
			.use({
				onWebSocketUpgrade: ({ request }) => this.#join(request),
				onWebSocketMessage: ours,
				onWebSocketClose: ours,
				onWebSocketError: ours,
			});
	}

	async onJob({ job }: LifecycleJobContext): Promise<LifecycleJobOutcome> {
		const { payload } = job;
		if (job.fn === CARRY_ON) return isCarryOn(payload) ? this.#carryOn(payload) : undefined;
		if (job.fn === APPROVAL_BACK) {
			return isApprovalBack(payload) ? this.#approvalBack(payload) : undefined;
		}
		if (job.fn === RECONNECT_BACK) {
			return isReconnectBack(payload) ? this.#reconnectBack(payload) : undefined;
		}
		if (job.fn === UNCERTAIN_BACK) {
			return isUncertainBack(payload) ? this.#uncertainBack(payload) : undefined;
		}
		if (job.fn === COMMAND_BACK) {
			const back = commandBackSchema.safeParse(payload);
			return back.success ? this.#commandBack(back.data) : undefined;
		}
		if (job.fn === COMPUTER_BACK) {
			const back = computerBackSchema.safeParse(payload).data;
			if (!back) return undefined;
			return this.#answerBack(back.accountId, back.turnId, back.wait, computerTurn);
		}
		if (job.fn === STOP_AWAITED) {
			return this.#stopAwaited(job.id.slice(STOP_AWAITED.length + 1));
		}
		if (job.fn === INBOX) return this.#openInbox(payload);
		if (job.fn === TASK_STARTED || job.fn === TURN_STARTED) {
			return this.#tellStarted(job.id.slice(job.fn.length + 1));
		}
		if (job.fn === THREAD_RELEASED) {
			const { dropped } = (payload ?? {}) as { dropped?: unknown };
			return dropped === false ? undefined : this.#tellReleased(job.id);
		}
		if (job.fn === TASK_ENDED) return this.#tellEnded(job.id);
		if (job.fn === APP_TURN_OVER) return this.#tellTurnOver(job.id.slice(APP_TURN_OVER.length + 1));
		if (job.fn === SCHEDULE_DUE) {
			const { accountId } = (payload ?? {}) as { accountId?: unknown };
			const schedule = job.id.slice(SCHEDULE_DUE.length + 1);
			return typeof accountId === "string" ? this.#scheduleDue(accountId, schedule) : undefined;
		}
		if (job.fn === SCHEDULES_HELD) return this.#inScheduleLine(() => this.#tellSchedulesHeld());
		if (job.fn === SCHEDULES_SETTLED) return this.#inScheduleLine(() => this.#settleSchedules());
		if (job.fn === STOP_RUN) return this.#stopRun(job.id.slice(STOP_RUN.length + 1));
		if (job.fn === SETTLE_KEPT) return this.#settleKeptAgain();
		if (job.fn === SAID) {
			const said = saidToBotSchema.safeParse(payload);
			return said.success ? this.#tellSaid(said.data) : undefined;
		}
		if (job.fn === WROTE) return this.#tellWrote(job.id.slice(WROTE.length + 1));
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
		browserZone?: string,
	): Promise<
		{ stream: ReadableStream<Uint8Array> } | { queued: string } | { refused: TurnRefusal }
	> {
		await this.#open();
		const zone = timeZoneNamed(browserZone);
		const waiting = this.#draining || (await this.#waiting());
		if (!waiting && this.#reading) return { refused: "busy" };
		if (this.#running) {
			const queued = await this.#enqueue(accountId, message, { key, takes, zone });
			if (steer) await this.steer(queued.queued);
			return queued;
		}
		const running: Running | null = waiting
			? null
			: { id: crypto.randomUUID(), controller: new AbortController(), ...(key ? { key } : {}) };
		if (!running) return this.#start(accountId, null, message, { key, takes, zone });
		this.#running = running;
		try {
			return await this.#start(accountId, running, message, { key, takes, zone });
		} catch (error) {
			await this.#failStart(running.id);
			await this.#unclaim(running);
			this.#next();
			throw error;
		}
	}

	async #failStart(turnId: string): Promise<void> {
		this.#forgetSent(turnId);
		try {
			const turn = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
			if (!turn) await this.#upkeep(this.#lifecycle.jobs.cancel(`${SAID}:${turnId}`));
			if (turn?.status === "running") {
				this.#log.append(ownerMessage(turn.id, turn.message, turn.startedAt));
				await this.#fail(turn);
			}
			this.#notLive(turnId);
		} catch (error) {
			console.error("A turn that never ran wasn't ended:", error);
		}
	}

	async #start(
		accountId: string,
		running: Running | null,
		message: string,
		{ key, takes, zone }: Sending,
	): Promise<
		{ stream: ReadableStream<Uint8Array> } | { queued: string } | { refused: TurnRefusal }
	> {
		if (running) await this.#yieldTidy();
		const override = (await this.ctx.storage.get<Pair>("override")) ?? null;
		const grant = await this.#grant(accountId, override);
		if ("refused" in grant && grant.refused === "no-model") {
			if (running) await this.#unclaim(running);
			else void this.recover(accountId);
			return { refused: "no-model" };
		}
		if (!running) return this.#enqueue(accountId, message, { key, takes, zone });
		const { signal } = running.controller;
		const atLimit = "refused" in grant && grant.fault.spendingLimit ? grant.fault : null;
		if ("refused" in grant && !atLimit && !signal.aborted) {
			const queued = await this.#enqueue(accountId, message, { key, takes, zone }, true);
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
			...(zone ? { zone } : {}),
		};
		const taking = await this.#taking(takes);
		const sent = this.#sentAlready(message, takes, taking, turn.id);
		if (sent) {
			await this.#unclaim(running);
			this.#next();
			return { queued: sent };
		}
		const said = { id: turn.id, text: message, at: turn.startedAt };
		const answered = await this.#takeEarlierOffer(turn, turn.startedAt);
		await this.#begin(turn, { ...taking.write, ...answered }, { key, said });
		this.#letGo(taking.taken);
		this.#failIfAsked("logs");
		this.#log.append(ownerMessage(turn.id, message, turn.startedAt));
		await this.#tellSaidNow(said);

		const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
		const writer = writable.getWriter();
		const emit = (event: TurnEvent) => {
			writer.write(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)).catch(() => {});
		};
		emit({ type: "start", turnId: turn.id, pair: turn.pair });
		const done =
			"refused" in grant
				? this.#finishAtLimit(accountId, turn, signal, emit, atLimit)
				: this.#run(accountId, turn, grant, signal, emit);
		void done.finally(async () => {
			await this.#unclaim(running);
			writer.close().catch(() => {});
			this.#next();
		});
		return { stream: readable };
	}

	#next(): void {
		const recovering = this.#recoverAfter;
		this.#recoverAfter = null;
		if (recovering) void this.recover(recovering);
		else this.#carryOnSoon();
	}

	async recover(accountId: string): Promise<void> {
		this.#failIfAsked("wakes");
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
		if (this.#resuming === turnId || turn.status !== "interrupted") return "resumed";
		if (unfinished !== turnId || this.#draining || this.#running || this.#reading) {
			return "refused";
		}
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
		const page = await this.#historyPage(before, reach);
		while (page.earlier !== null && page.turns.every(staysInItsThread)) {
			const older = await this.#historyPage(page.earlier);
			page.turns = [...older.turns, ...page.turns];
			page.earlier = older.earlier;
		}
		return page;
	}

	async #historyPage(before: number | null, reach?: number): Promise<History> {
		const botWroteAt = this.#log.lastBotPosition();
		const { turnIds: logged, earlier } = this.#log.turns(before, HISTORY_PAGE, reach);
		const turnIds = [...new Set(logged)];
		const turns: Turn[] = [];
		for (let at = 0; at < turnIds.length; at += PENDING_LIMIT) {
			const ids = turnIds.slice(at, at + PENDING_LIMIT);
			const stored = await this.ctx.storage.get<Turn>(ids.map((id) => `turn:${id}`));
			turns.push(...ids.flatMap((id) => stored.get(`turn:${id}`) ?? []));
		}
		return { turns: turns.map((turn) => this.#asItWorks(turn)), earlier, botWroteAt };
	}

	#asItWorks(stored: Turn): Turn {
		const { work, aside, ...turn } = stored;
		const isLive = this.#turn?.id === turn.id && turn.status === "running";
		const now = isLive && this.#turn ? this.#turn : { work, aside };
		return {
			...turn,
			...(now.work && { work: now.work }),
			...(now.aside !== undefined && { aside: now.aside }),
		};
	}

	async search(query: string): Promise<Found> {
		await this.#open();
		const isShown = ({ turnId }: { turnId: string }) => {
			const turn = this.ctx.storage.kv.get<Turn>(`turn:${turnId}`);
			return !turn || !staysInItsThread(turn);
		};
		return { messages: this.#log.search(query, FOUND_LIMIT).filter(isShown) };
	}

	async steer(id: string): Promise<boolean> {
		const running = this.#running;
		if (!running || running.ending) return false;
		const queue = this.ctx.storage.kv.get<Queued[]>("queue") ?? [];
		const queued = queue.find((each) => each.id === id);
		if (!queued) return false;
		if (queued.steering === running.id) return true;
		const marked = this.#markSteering(id, running.id);
		if (!marked) return false;
		if (this.#running !== running || running.ending) {
			this.#markSteering(id, undefined);
			return false;
		}
		if (!running.placed) return true;
		await running.placed;
		if (await this.#conversation.steer(id, queued.message, placementOf(marked))) return true;
		this.#markSteering(id, undefined);
		return false;
	}

	#placeSteers(turn: Turn): Promise<void> {
		const running = this.#running;
		if (running?.id !== turn.id) return Promise.resolve();
		running.placed ??= (async () => {
			if (this.#workThread()) this.#claimForWorkThread(turn.id);
			const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
			for (const queued of queue) {
				if (queued.steering !== turn.id) continue;
				await this.#conversation.steer(queued.id, queued.message, placementOf(queued));
			}
			await this.#placeInstructions(turn);
		})().catch((error: unknown) => console.error("A steer didn't reach the turn:", error));
		return running.placed;
	}

	#claimForWorkThread(turnId: string): void {
		const queue = this.ctx.storage.kv.get<Queued[]>("queue") ?? [];
		for (const { id, steering } of queue) if (!steering) this.#markSteering(id, turnId);
	}

	async #unclaim(running: Running): Promise<void> {
		running.ending = true;
		if (this.#running === running) this.#running = null;
		try {
			const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
			for (const queued of queue) {
				if (queued.steering !== running.id || (await this.#conversation.read(queued.id))) continue;
				await this.#conversation.withdraw(placementOf(queued));
				this.#markSteering(queued.id, undefined);
			}
		} catch (error) {
			console.error("A steer left in an ended turn wasn't queued again:", error);
		}
	}

	#markSteering(id: string, turnId: string | undefined): Queued | undefined {
		const queue = this.ctx.storage.kv.get<Queued[]>("queue") ?? [];
		const queued = queue.find((each) => each.id === id);
		if (!queued) return undefined;
		const marked: Queued = turnId
			? { ...queued, steering: turnId, placedAs: crypto.randomUUID() }
			: unsteered(queued);
		this.ctx.storage.kv.put(
			"queue",
			queue.map((each) => (each.id === id ? marked : each)),
		);
		this.#broadcast({ type: "queued", queued: marked });
		return marked;
	}

	async #placeInstructions(turn: Turn): Promise<void> {
		for (const pending of this.#instructions.for(turn.id)) {
			const cameWithTheBrief = turn.assignment?.instructions?.some(({ id }) => id === pending.id);
			if (cameWithTheBrief) {
				this.#instructions.drop(pending);
				continue;
			}
			if (pending.placedAs) {
				if (await this.#conversation.read(pending.placedAs)) {
					this.#heard(turn, pending, turn.reply.length);
					continue;
				}
				await this.#conversation.withdraw(pending.placedAs);
			}
			await this.#placeInstruction(turn, pending);
		}
	}

	async #placeInstruction(turn: Turn, pending: PendingInstruction): Promise<void> {
		const placedAs = crypto.randomUUID();
		Object.assign(turn, appsReadIn(turn, pending));
		this.ctx.storage.transactionSync(() => {
			this.ctx.storage.kv.put(`turn:${turn.id}`, turn);
			this.#instructions.keep({ ...pending, placedAs });
		});
		const from = turn.assignment?.from.name ?? "The bot you work for";
		await this.#conversation.steer(placedAs, instructionPrompt(from, pending.text));
	}

	#heard(turn: Turn, instruction: PendingInstruction, at: number): void {
		const { id, text } = instruction;
		turn.instructed = [...(turn.instructed ?? []), { id, message: text, at }];
		this.ctx.storage.transactionSync(() => {
			this.ctx.storage.kv.put(`turn:${turn.id}`, turn);
			this.#instructions.drop(instruction);
			const heardAt = new Date().toISOString();
			this.#log.append({ id, turnId: turn.id, speaker: "requester", text, at: heardAt });
		});
		this.#broadcast({ type: "turn", turn });
	}

	async #settleInstructions(turn: Turn, goesOn: boolean): Promise<void> {
		for (const pending of this.#instructions.for(turn.id)) {
			const { placedAs } = pending;
			if (placedAs && (await this.#conversation.read(placedAs))) {
				this.#heard(turn, pending, turn.reply.length);
				continue;
			}
			if (goesOn) continue;
			if (placedAs) await this.#conversation.withdraw(placedAs);
			this.#instructions.drop(pending);
		}
	}

	async #steered(turn: Turn, id: string, at: number): Promise<void> {
		const instruction = this.#instructions.for(turn.id).find(({ placedAs }) => placedAs === id);
		if (instruction) return this.#heard(turn, instruction, at);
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

	async #joinSteer(
		turn: Turn,
		queued: Queued,
		at: number,
		left: { queue: Queued[] } | { unsent: Queued[] },
	): Promise<void> {
		turn.steered = [...(turn.steered ?? []), { id: queued.id, message: queued.message, at }];
		if (queued.zone) turn.zone = queued.zone;
		const keeping = this.#upkeep(this.#keepSaid(saidOf(queued)));
		await this.ctx.storage.put({ ...left, [`turn:${turn.id}`]: turn });
		await keeping;
		this.#broadcast({ type: "turn", turn });
		await this.#reached(queued, turn.id);
	}

	#inQueue<T>(work: () => Promise<T>): Promise<T> {
		const done = this.#queueing.then(work);
		this.#queueing = done.catch(() => {});
		return done;
	}

	async #unsteer(ended?: Turn): Promise<void> {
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
			await this.#conversation.withdraw(placementOf(queued));
			this.#markSteering(queued.id, undefined);
		}
		for (const queued of (await this.#kept()).filter(ours)) {
			await this.#settleKept(queued, await turnOf(queued.steering));
		}
	}

	async #settleKept(steered: Queued, turn: Turn | null | undefined): Promise<void> {
		const { id } = steered;
		await this.#conversation.withdraw(placementOf(steered));
		const read = await this.#conversation.read(id);
		await this.#inQueue(async () => {
			const kept = await this.#kept();
			const queued = kept.find((each) => each.id === id && each.steering);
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
		if (this.#pausedNow(turnId, awaitsCommand)) {
			await this.#stopAwaitedLater(turnId);
			await this.#stopAwaiting(turnId);
		}
		const running = this.#running;
		const turn = running && this.#turn?.id === running.id ? this.#turn : null;
		if (running && [running.id, running.key, turn?.key].includes(turnId)) {
			running.stopping ??= this.#stopRunning(running, turn).catch((error: unknown) => {
				running.stopping = running.controller.signal.aborted ? Promise.resolve() : undefined;
				throw error;
			});
			const stopping = running.stopping;
			this.#stopping = Promise.all([this.#stopping, stopping]).catch(() => {});
			await stopping;
		}
		await this.#stopping;
		return this.#inQueue(() => this.#unsent());
	}

	#abort({ id, controller }: Pick<Running, "id" | "controller">, reason?: string): void {
		controller.abort(reason);
		if (this.#appWork?.turnId !== id) return;
		this.ctx.waitUntil(
			this.#workspace()
				.then((workspace) => workspace?.stopAppWork(id))
				.catch((error: unknown) => {
					console.error("The Workspace may go on trying a stopped turn's app calls:", error);
				}),
		);
	}

	async #stopRunning(
		running: Pick<Running, "id" | "controller">,
		turn: Turn | null,
	): Promise<void> {
		const taken = await this.#inQueue(async () => {
			const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
			if (queue.length) {
				await this.ctx.storage.put({ queue: [], unsent: [...(await this.#kept()), ...queue] });
			}
			return queue;
		});
		if (this.#running?.id === running.id) {
			if (turn?.waitsForCommands) await this.#upkeep(this.#stopAwaitedLater(running.id));
			if (this.#running?.id === running.id) this.ctx.storage.kv.put(STOPPING + running.id, true);
		}
		this.#abort(running);
		const plain = taken.filter((queued) => !queued.steering);
		if (plain.length) this.#broadcast({ type: "unsent", unsent: plain });
		const steered = taken.filter((queued) => queued.steering);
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
		for (const queued of steered) await this.#settleAndGiveBack(queued, turn);
		if (steered.length && !(await this.#kept()).some((each) => each.steering)) {
			await this.#upkeep(this.#lifecycle.jobs.cancel(SETTLE_KEPT));
		}
	}

	async #settleAndGiveBack(queued: Queued, turn: Turn | null | undefined): Promise<void> {
		await this.#settleKept(queued, turn);
		const unsent = await this.#unsent();
		if (unsent.some((each) => each.id === queued.id)) this.#broadcast({ type: "unsent", unsent });
	}

	async #settleKeptAgain(): Promise<LifecycleJobOutcome> {
		try {
			await this.#open();
			for (const queued of await this.#kept()) {
				if (!queued.steering) continue;
				const turn =
					this.#turn?.id === queued.steering
						? this.#turn
						: await this.ctx.storage.get<Turn>(`turn:${queued.steering}`);
				await this.#settleAndGiveBack(queued, turn);
			}
			return undefined;
		} catch (error) {
			console.error("A steer Stop kept wasn't settled:", error);
			return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		}
	}

	async #kept(): Promise<Queued[]> {
		return (await this.ctx.storage.get<Queued[]>("unsent")) ?? [];
	}

	async #unsent(): Promise<Queued[]> {
		return (await this.#kept()).filter((each) => !each.steering);
	}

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

	#letGo(ids: string[]): void {
		if (ids.length) this.#broadcast({ type: "unsentTaken", ids });
	}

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

	#forgetSent(turnId: string): void {
		for (const [id, taken] of this.#taken) if (taken.turnId === turnId) this.#taken.delete(id);
	}

	async discardUnsent(ids: string[]): Promise<void> {
		await this.#open();
		if (this.#workThread()) return this.#inQueue(async () => this.#discardUnread(ids));
		const { taken } = await this.#inQueue(async () => {
			const taking = await this.#taking(ids);
			if (taking.taken.length) await this.ctx.storage.put(taking.write);
			return taking;
		});
		this.#letGo(taken);
	}

	#discardUnread(ids: string[]): void {
		const queue = this.ctx.storage.kv.get<Queued[]>("queue") ?? [];
		const gone = queue.filter((each) => !each.steering && ids.includes(each.id));
		if (gone.length === 0) return;
		this.ctx.storage.kv.put(
			"queue",
			queue.filter((each) => !gone.includes(each)),
		);
		this.#letGo(gone.map(({ id }) => id));
	}

	#becomeWorkThread(workThread: WorkThreadIdentity): void {
		this.ctx.storage.kv.put(WORK_THREAD, workThread);
		this.ctx.storage.kv.put(WORKSPACE_ID, workThread.workspace);
	}

	#workThread(): WorkThreadIdentity | undefined {
		return this.ctx.storage.kv.get<WorkThreadIdentity>(WORK_THREAD);
	}

	#reportOn(turn: Turn, task: string | undefined): { delivery: string } | { refused: string } {
		const { id, result, joined = [] } = turn;
		if (joined.length === 0 || result?.task === task) return { delivery: id };
		const report = joined.find((each) => each.task === task);
		if (report) return { delivery: report.id };
		const tasks = [result, ...joined].flatMap((each) => each?.task ?? []);
		return {
			refused: `Several results came at once. Name one of these tasks: ${tasks.join(", ")}.`,
		};
	}

	async override(): Promise<Pair | null> {
		const workThread = this.#workThread();
		if (workThread) return await this.env.BOT.getByName(workThread.bot).override();
		const pair = await this.ctx.storage.get<Pair>("override");
		return pair ? withModelId(pair) : null;
	}

	async chooseOverride(accountId: string, pair: Pair | null): Promise<boolean> {
		if (pair === null) {
			await this.ctx.storage.delete("override");
			this.ctx.waitUntil(this.recover(accountId));
			return true;
		}
		const offered = offeredPair(await this.#credentials(accountId).view(), pair);
		if (!offered) return false;
		await this.ctx.storage.put("override", offered);
		this.ctx.waitUntil(this.recover(accountId));
		return true;
	}

	memory(): Fact[] {
		return this.#memory.facts();
	}

	changeFact(id: string, change: FactEdit): { change: FactChange; facts: Fact[] } | null {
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
		const id = `${CARRY_ON}:${request.task}:${request.host}`;
		if (request.status === "pending") await this.#lifecycle.jobs.cancel(id);
		else {
			const payload: CarryOn = { accountId, request };
			await this.#lifecycle.jobs.push({ id, fn: CARRY_ON, time: Date.now(), payload });
		}
		const turn = await this.ctx.storage.get<Turn>(`turn:${request.task}`);
		return turn?.status === "paused" && turn.waitsForSites?.includes(request.host) === true;
	}

	async approvalAnswered(accountId: string, approval: ActionApproval): Promise<boolean> {
		const turnId = approval.turn ?? approval.task;
		const isOver = await this.#isOver(turnId);
		const isLate = isOver && isInAccount(approval.action) && approval.status === "approved";
		this.#broadcast({
			type: "approval",
			approval: isLate ? { ...approval, tooLate: approval.tooLate ?? "turn-over" } : approval,
		});
		if (approval.status === "withdrawn") return isOver;
		const payload: ApprovalBack = { accountId, approval };
		await this.#lifecycle.jobs.push({
			id: `${APPROVAL_BACK}:${turnId}:${approval.id}`,
			fn: APPROVAL_BACK,
			time: Date.now(),
			payload,
		});
		return isOver;
	}

	async reconnectAnswered(accountId: string, request: ReconnectRequest): Promise<void> {
		this.#broadcast({ type: "reconnect", request });
		const payload: ReconnectBack = { accountId, request };
		await this.#lifecycle.jobs.push({
			id: `${RECONNECT_BACK}:${request.id}`,
			fn: RECONNECT_BACK,
			time: Date.now(),
			payload,
		});
	}

	async commandEnded(accountId: string, ended: EndedCommand): Promise<void> {
		await this.#lifecycle.jobs.push({
			id: `${COMMAND_BACK}:${ended.turn}:${ended.id}`,
			fn: COMMAND_BACK,
			time: Date.now(),
			payload: { accountId, ended },
		});
	}

	async computerFree(accountId: string, wait: string, turnId: string): Promise<void> {
		await this.#lifecycle.jobs.push({
			id: `${COMPUTER_BACK}:${turnId}:${wait}`,
			fn: COMPUTER_BACK,
			time: Date.now(),
			payload: { accountId, wait, turnId },
		});
	}

	#stopAwaitedLater(turnId: string): Promise<unknown> {
		return this.#lifecycle.jobs.push({
			id: `${STOP_AWAITED}:${turnId}`,
			fn: STOP_AWAITED,
			time: Date.now(),
		});
	}

	async #stopAwaited(turnId: string): Promise<LifecycleJobOutcome> {
		try {
			await this.#open();
			await this.#stopAwaiting(turnId);
			const workspace = await this.#workspace();
			await workspace?.stopTurn(this.#botId, turnId);
			return this.#isStopping(turnId) ? { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS } : undefined;
		} catch (error) {
			console.error("A stopped turn's command may still run:", error);
			return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		}
	}

	async #stopAwaiting(turnId: string): Promise<void> {
		const waiting = this.#pausedNow(turnId, awaitsCommand);
		if (!waiting) return;
		const stopped: Turn = {
			...withoutWaits(waiting),
			status: "stopped",
			endedAt: new Date().toISOString(),
		};
		await this.#ending(stopped, async () => {
			if (!this.#pausedNow(turnId, awaitsCommand)) return;
			this.ctx.storage.kv.put(`turn:${turnId}`, stopped);
			this.#broadcast({ type: "turn", turn: stopped });
		});
	}

	async #isOver(turnId: string): Promise<boolean> {
		const turn = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		if (turn?.status === "interrupted") {
			return (await this.ctx.storage.get<string>("unfinished")) !== turnId;
		}
		return turn?.status !== "running" && turn?.status !== "paused";
	}

	async uncertainAnswered(accountId: string, answered: AnsweredAction): Promise<boolean> {
		const payload: UncertainBack = { accountId, answered };
		await this.#lifecycle.jobs.push({
			id: `${UNCERTAIN_BACK}:${answered.turn}:${answered.id}`,
			fn: UNCERTAIN_BACK,
			time: Date.now(),
			payload,
		});
		return this.#isOver(answered.turn);
	}

	async whyNoTasks(accountId: string): Promise<string | null> {
		const access = await this.#credentials(accountId).view();
		const pair = (await this.override()) ?? access.defaultPair;
		if (pair && offersPair(access, pair)) return null;
		return "That bot has no model to work with. The owner can choose one in settings.";
	}

	assigned(
		accountId: string,
		assignment: Assignment,
		workThread?: WorkThreadIdentity,
	): Promise<void> {
		if (workThread) this.#becomeWorkThread(workThread);
		return this.#receive({ accountId, assignment });
	}

	async instructed(instruction: InstructionDelivery): Promise<void> {
		await this.#open();
		const { kv } = this.ctx.storage;
		const running = this.#running?.id === instruction.turn ? this.#running : null;
		const stored = kv.get<Turn>(`turn:${instruction.turn}`);
		const turn = running && this.#turn?.id === running.id ? this.#turn : stored;
		const isOver = turn && ["completed", "stopped", "failed"].includes(turn.status);
		const isKnown =
			turn?.instructed?.some(({ id }) => id === instruction.id) ||
			this.#instructions.for(instruction.turn).some(({ id }) => id === instruction.id);
		if (isOver || isKnown || this.#isWithdrawn(instruction.turn)) return;
		this.#instructions.keep(instruction);
		if (!turn || !running?.placed || running.ending) return;
		await running.placed;
		const pending = this.#instructions.for(turn.id).find(({ id }) => id === instruction.id);
		if (pending && !pending.placedAs && !running.ending) {
			await this.#placeInstruction(turn, pending);
		}
	}

	resultReturned(accountId: string, result: ReturnedResult): Promise<void> {
		return this.#receive({ accountId, result });
	}

	threadMessage(accountId: string, delivery: ThreadDelivery): Promise<void> {
		return this.#receive({ accountId, thread: delivery });
	}

	async #receive(received: Received): Promise<void> {
		await this.#open();
		await this.#lifecycle.jobs.push({
			id: INBOX,
			fn: INBOX,
			time: Date.now(),
			payload: { accountId: received.accountId },
		});
		const id = receivedId(received);
		const { kv } = this.ctx.storage;
		const inbox = this.#inbox();
		const known =
			this.#isWithdrawn(id) ||
			inbox.some((each) => receivedId(each) === id) ||
			kv.get(JOINED + id) !== undefined ||
			kv.get(`turn:${id}`) !== undefined;
		if (!known) kv.put("inbox", [...inbox, received]);
	}

	async withdraw(turns: string[]): Promise<void> {
		await this.#open();
		for (const id of turns) {
			const turnId = this.#turnReading(id);
			const turn = this.ctx.storage.kv.get<Turn>(`turn:${turnId}`);
			const isOwnersOwn =
				turn && !turn.assignment && !turn.result && !turn.thread && !turn.schedule;
			if (isOwnersOwn) continue;
			this.ctx.storage.kv.put(`withdrawn:${id}`, true);
			if (this.#running?.id === turnId) this.#abort(this.#running);
			if (turn?.status === "paused" || turn?.status === "interrupted") {
				await this.#stopWaiting(turn);
			}
		}
		this.#keepInInbox(() => true);
	}

	#isWithdrawn(id: string): boolean {
		const { kv } = this.ctx.storage;
		const { joined = [] } = kv.get<Turn>(`turn:${id}`) ?? {};
		return deliveriesReadIn({ id, joined }).some((each) => kv.get(`withdrawn:${each}`) === true);
	}

	#turnReading(delivery: string): string {
		return this.ctx.storage.kv.get<string>(JOINED + delivery) ?? delivery;
	}

	async #stopWaiting(waiting: Turn): Promise<void> {
		const turn = withoutWaits(waiting);
		const { reply, logged = 0 } = turn;
		const stopped: Turn = {
			...turn,
			status: "stopped",
			endedAt: new Date().toISOString(),
			logged: reply.length,
		};
		const wrote = reply.length > logged;
		if (wrote) {
			await this.#tellWroteLater(stopped);
			this.#log.append(botReply(stopped, logged));
		}
		if (waiting.waitsForCommands) await this.#upkeep(this.#stopAwaitedLater(turn.id));
		if (askedOwnerForApps(stopped)) await this.#upkeep(this.#tellTurnOverLater(turn.id));
		if (turn.joined) await this.#upkeep(this.#tellEnd(turn.id, Date.now() + CARRY_ON_BUSY_MS));
		await this.ctx.storage.put(`turn:${turn.id}`, stopped);
		if ((await this.ctx.storage.get<string>("unfinished")) === turn.id) {
			await this.ctx.storage.delete("unfinished");
		}
		this.#broadcast({ type: "turn", turn: stopped });
		if (wrote) await this.#tellWroteNow(stopped);
	}

	async lookAfter(
		accountId: string,
		askedFor: string,
		{ quietMs, giveUp }: { quietMs: number; giveUp: boolean },
	): Promise<TurnStanding> {
		const turnId = this.#turnReading(askedFor);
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
			await this.#fail(turn);
			return "over";
		}
		const pair = (held || turn)?.pair ?? (await this.override());
		const grant = await this.#grant(accountId, pair);
		const connects = !("refused" in grant && grant.refused === "interrupted");
		if (giveUp && connects && !waits) await this.#giveUp(turnId);
		else if (giveUp && connects && turn?.status === "interrupted") {
			const now = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
			const still = (await this.ctx.storage.get<string>("unfinished")) === turnId;
			if (now?.status === "interrupted" && still && this.#running?.id !== turnId) {
				if ("refused" in grant && grant.refused === "no-model") {
					await this.#endWithoutModel(now, new Date().toISOString(), grant.gone?.what);
				} else {
					await this.ctx.storage.delete("unfinished");
					await this.#fail(now);
				}
			}
		} else this.ctx.waitUntil(this.recover(accountId));
		if (!connects) return { movedAt: Date.now() };
		return turn?.status === "paused" ? "paused" : "quiet";
	}

	async #giveUp(turnId: string): Promise<void> {
		if (this.#running?.id === turnId) return this.#abort(this.#running, GIVEN_UP);
		const givenUp = this.#inbox().find((each) => receivedId(each) === turnId);
		if (!givenUp) return;
		this.#keepInInbox((each) => receivedId(each) !== turnId);
		if ("thread" in givenUp) await this.#release(turnId);
	}

	async erase(): Promise<void> {
		for (const socket of this.ctx.getWebSockets()) socket.close(1000, BOT_ERASED);
		const emptyWhileAllElseWaits = async () => {
			await this.ctx.storage.deleteAlarm();
			await this.ctx.storage.deleteAll();
			if (this.#erasePauseMs) await scheduler.wait(this.#erasePauseMs);
			this.#failIfAsked("erases");
			this.ctx.storage.kv.put(ERASED, true);
			await this.ctx.storage.sync();
			this.ctx.abort(BOT_ERASED);
		};
		await this.ctx.blockConcurrencyWhile(emptyWhileAllElseWaits);
	}

	taskChanged(task: TaskView): void {
		this.ctx.waitUntil(this.#settleSchedulesAt(Date.now()));
		this.#broadcast({ type: "task", task });
	}

	workThreadsChanged(workThreads: WorkThreadView[]): void {
		this.ctx.waitUntil(this.#settleSchedulesAt(Date.now()));
		this.#broadcast({ type: "workThreads", workThreads });
	}

	#inbox(): Received[] {
		const inbox = this.ctx.storage.kv.get<Received[]>("inbox") ?? [];
		return inbox.filter((each) => !this.#isWithdrawn(receivedId(each)));
	}

	#keepInInbox(stays: (received: Received) => boolean): void {
		this.ctx.storage.kv.put("inbox", this.#inbox().filter(stays));
	}

	async #openInbox(payload: unknown): Promise<LifecycleJobOutcome> {
		const again = { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		if (this.#running || this.#draining || this.#reading) return again;
		const [next] = this.#inbox();
		const waiting =
			(await this.ctx.storage.get<string>("unfinished")) ??
			(await this.#nextTurns())[0]?.id ??
			(next && receivedId(next));
		const { accountId = next?.accountId } = (payload ?? {}) as { accountId?: unknown };
		if (!waiting || typeof accountId !== "string") return undefined;
		if (this.#inboxTried === waiting) return { rescheduleAt: Date.now() + CARRY_ON_FALLBACK_MS };
		this.#inboxTried = waiting;
		this.ctx.waitUntil(this.recover(accountId));
		return again;
	}

	#inScheduleLine<T>(work: () => Promise<T>): Promise<T> {
		const done = this.#scheduling.then(work);
		this.#scheduling = done.catch(() => {});
		return done;
	}

	#tellSchedulesHeldLater(): Promise<unknown> {
		return this.#lifecycle.jobs.push({
			id: SCHEDULES_HELD,
			fn: SCHEDULES_HELD,
			time: Date.now() + CARRY_ON_BUSY_MS,
		});
	}

	async #tellSchedulesHeld(): Promise<LifecycleJobOutcome> {
		try {
			const workspace = await this.#workspace();
			await workspace?.holdSchedules(this.#botId, this.#schedulesHeld());
			return undefined;
		} catch (error) {
			console.error("The Workspace wasn't told which schedules are left:", error);
			return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		}
	}

	#schedulesHeld(): SchedulesOfBot {
		const pausedThemselves = this.#schedules.all().filter(pausedItself);
		return {
			ids: this.#schedules.holding(),
			pausedThemselves: pausedThemselves.map((schedule) => viewOf(schedule)),
		};
	}

	async #tellSchedulesHeldNow(): Promise<void> {
		if ((await this.#tellSchedulesHeld()) === undefined) {
			await this.#upkeep(this.#lifecycle.jobs.cancel(SCHEDULES_HELD));
		}
	}

	#mayChangeSchedules(turnId: string): boolean {
		const turn = this.#turn;
		return (
			turn?.id === turnId &&
			isStartedByOwner(turn) &&
			!this.#workThread() &&
			!this.#isStopped(turnId)
		);
	}

	async #schedule({
		call,
		what: written,
		at,
		repeat,
		zone: named,
	}: ScheduleOrder): Promise<{ text: string } | { refused: string }> {
		const turn = this.#turn;
		const accountId = this.#accountId;
		if (!turn || !accountId || !this.#mayChangeSchedules(turn.id)) {
			return { refused: NOT_THE_OWNERS_TURN };
		}
		const operation = `${turn.id}:${call}`;
		const isSet = ({ id, zone, next, when }: Schedule) => {
			if (!next) return { text: `${id} has already run.` };
			return {
				text:
					when.kind === "repeats"
						? `Scheduled as ${id}: ${ruleInWords(when.rule)}. The next run is on ${timeIn(zone, next)}. Tell the owner that rule, the next run and the time zone.`
						: `Scheduled as ${id} for ${timeIn(zone, next)}. Tell the owner that date, time and time zone.`,
			};
		};
		const what = written.trim();
		if (!what || what.length > SCHEDULED_WORK_LENGTH) {
			return { refused: `Say what to do, in up to ${SCHEDULED_WORK_LENGTH} characters.` };
		}
		const zone = named ? timeZoneNamed(named) : zoneOf(turn);
		if (!zone) {
			return {
				refused: named
					? `${named} is no time zone. Give an IANA name, such as Europe/London.`
					: "The owner's time zone isn't known, so nothing was scheduled. Ask them where they are.",
			};
		}
		if ((at === undefined) === (repeat === undefined)) {
			return { refused: "Give either at, for once, or repeat, for repeated work." };
		}
		const read = repeat && readRule(repeat);
		if (read && "refused" in read) return read;
		const when: ScheduleTime = read
			? { kind: "repeats", rule: read.rule }
			: { kind: "once", at: at ?? "" };
		if (when.kind === "once" && !instantAt(when.at, zone)) {
			return { refused: "Give at as a local date and time, such as 2027-01-31T16:00." };
		}
		return this.#inScheduleLine(async () => {
			const before = this.#schedules.orderedBy(operation);
			if (before) return isSet(before);
			const now = new Date();
			const next = firstRunAfter({ when, zone }, now.getTime());
			if (next === undefined) {
				return { refused: `That time has passed. It's now ${timeIn(zone, now)}.` };
			}
			const workspace = await this.#workspace();
			if (!workspace) return { refused: NOT_ORDERED };
			const id = `schedule-${crypto.randomUUID()}`;
			await this.#tellSchedulesHeldLater();
			const { ids, pausedThemselves } = this.#schedulesHeld();
			const held = await workspace.holdSchedules(this.#botId, {
				ids: [...ids, id],
				pausedThemselves,
			});
			if (held !== "held") {
				await this.#upkeep(this.#lifecycle.jobs.cancel(SCHEDULES_HELD));
				return {
					refused:
						held === "full"
							? `Nothing was scheduled: the owner's bots already have ${MAX_SCHEDULES} schedules together, the most there can be, paused ones and unfinished runs included. Tell them to cancel one first.`
							: NOT_ORDERED,
				};
			}
			await this.#setDueAlarm(accountId, id, next);
			if (!this.#mayChangeSchedules(turn.id)) {
				await this.#upkeep(this.#lifecycle.jobs.cancel(`${SCHEDULE_DUE}:${id}`));
				return { refused: "The turn ended, so nothing was scheduled." };
			}
			const recalled = [...this.#recalled.values()];
			const source = turn.read ?? this.#recalledIn(what).find((each) => each.read)?.read;
			const schedule: Schedule = {
				id,
				operation,
				what,
				asked: withSteers(ownersRequest(turn), turn.steered),
				zone,
				when,
				next: new Date(next).toISOString(),
				...(source && { read: source }),
				...appsReadIn(turn, ...recalled),
				createdAt: now.toISOString(),
			};
			this.#schedules.keep(schedule);
			await this.#upkeep(this.#lifecycle.jobs.cancel(SCHEDULES_HELD));
			return isSet(schedule);
		});
	}

	#waitingRuns(): string[] {
		return this.#inbox().flatMap((each) => ("run" in each ? [each.run.schedule] : []));
	}

	async #listSchedules(): Promise<{ text: string } | { refused: string }> {
		const turn = this.#turn;
		if (!turn) return { refused: NOT_THE_OWNERS_TURN };
		const waiting = this.#waitingRuns();
		const left = this.#schedules
			.all()
			.filter(({ id, next, paused }) => next !== null || paused || waiting.includes(id));
		for (const { read, appsRead = [] } of left) {
			if (read) await this.#read(turn.id, read);
			for (const app of appsRead) await this.#read(turn.id, { kind: "app", app });
		}
		return {
			text: left.length ? left.map(describeSchedule).join("\n") : "Nothing is scheduled with you.",
		};
	}

	async #cancelSchedule(id: string): Promise<{ text: string } | { refused: string }> {
		const turn = this.#turn;
		if (!turn || !this.#mayChangeSchedules(turn.id)) return { refused: NOT_THE_OWNERS_TURN };
		return this.#inScheduleLine(async () => {
			await this.#tellSchedulesHeldLater();
			const waiting = this.#waitingRuns();
			if (!this.#mayChangeSchedules(turn.id)) {
				return { refused: "The turn ended, so nothing was cancelled." };
			}
			const schedule = this.#schedules.get(id);
			if (!schedule) return { refused: "There is no such schedule of yours. List them first." };
			if (schedule.next === null && !schedule.paused && !waiting.includes(id)) {
				return { refused: "That one has already run, so there is nothing to cancel." };
			}
			await this.#dropSchedule(id);
			return {
				text: `Cancelled "${schedule.what}". It won't run${schedule.when.kind === "repeats" ? " again" : ""}.`,
			};
		});
	}

	#viewOf(schedule: Schedule): ScheduleView {
		return viewOf(schedule, { isWaiting: this.#waitingRuns().includes(schedule.id) });
	}

	#withdrawWaitingRun(schedule: string): void {
		this.#keepInInbox((each) => !("run" in each && each.run.schedule === schedule));
	}

	async #dropSchedule(id: string): Promise<void> {
		this.ctx.storage.transactionSync(() => {
			this.#schedules.forget(id);
			this.#withdrawWaitingRun(id);
		});
		await this.#upkeep(this.#lifecycle.jobs.cancel(`${SCHEDULE_DUE}:${id}`));
		await this.#tellSchedulesHeldNow();
	}

	async schedules(): Promise<ScheduleView[]> {
		await this.#passHold("schedule-list");
		return this.#schedules.listed().map((schedule) => this.#viewOf(schedule));
	}

	pauseSchedule(id: string): Promise<ScheduleChange | null> {
		return this.#inScheduleLine(async () => {
			const schedule = this.#schedules.getListed(id);
			if (!schedule) return null;
			if (schedule.paused) return { changed: this.#viewOf(schedule) };
			const { last } = schedule;
			const isWaiting = this.#waitingRuns().includes(id);
			if (schedule.next === null && !isWaiting) return { refused: "over" };
			const paused: Schedule = {
				...schedule,
				next: null,
				paused: { by: "owner", at: new Date().toISOString() },
				...(last && isWaiting && { last: { ...last, outcome: "stopped" } }),
			};
			this.ctx.storage.transactionSync(() => {
				this.#schedules.keep(paused);
				this.#withdrawWaitingRun(id);
			});
			await this.#upkeep(this.#lifecycle.jobs.cancel(`${SCHEDULE_DUE}:${id}`));
			return { changed: this.#viewOf(paused) };
		});
	}

	resumeSchedule(accountId: string, id: string): Promise<ScheduleChange | null> {
		return this.#inScheduleLine(async () => {
			const schedule = this.#schedules.getListed(id);
			if (!schedule) return null;
			if (!schedule.paused) return { changed: this.#viewOf(schedule) };
			const { paused: _, failures: __, ...rest } = schedule;
			const next = firstRunAfter(rest, Date.now());
			if (next === undefined) return { refused: "passed" };
			await this.#setDueAlarm(accountId, id, next);
			const resumed: Schedule = { ...rest, next: new Date(next).toISOString() };
			await this.#changingOnDesk(schedule, () => this.#schedules.keep(resumed));
			return { changed: this.#viewOf(resumed) };
		});
	}

	#setDueAlarm(accountId: string, id: string, time: number): Promise<unknown> {
		return this.#lifecycle.jobs.push({
			id: `${SCHEDULE_DUE}:${id}`,
			fn: SCHEDULE_DUE,
			time,
			payload: { accountId },
		});
	}

	async #changingOnDesk(schedule: Schedule, change: () => void): Promise<void> {
		const isOnDesk = pausedItself(schedule);
		if (isOnDesk) await this.#tellSchedulesHeldLater();
		change();
		if (isOnDesk) await this.#tellSchedulesHeldNow();
	}

	editSchedule(
		accountId: string,
		id: string,
		edit: ScheduleEdit,
	): Promise<ScheduleChange<EditRefusal> | null> {
		return this.#inScheduleLine(async () => {
			const schedule = this.#schedules.getListed(id);
			if (!schedule) return null;
			const isWaiting = () => this.#waitingRuns().includes(id);
			const answer = withEdit(schedule, edit, Date.now(), { isWaiting: isWaiting() });
			if ("refused" in answer) return answer;
			const { edited, callsOffWaitingRun } = answer;
			const alarm = `${SCHEDULE_DUE}:${id}`;
			const next = edited.next === null ? undefined : Date.parse(edited.next);
			if (next !== undefined) {
				const stillDueAt = schedule.next === null ? next : Date.parse(schedule.next);
				await this.#setDueAlarm(accountId, id, Math.min(stillDueAt, next));
			}
			if (callsOffWaitingRun && !isWaiting()) return { refused: "over" };
			await this.#changingOnDesk(schedule, () => {
				this.ctx.storage.transactionSync(() => {
					this.#schedules.keep(edited);
					if (callsOffWaitingRun) this.#withdrawWaitingRun(id);
					else this.#rewordWaitingRun(edited);
				});
			});
			if (next !== undefined) await this.#upkeep(this.#lifecycle.jobs.reschedule(alarm, next));
			return { changed: this.#viewOf(edited) };
		});
	}

	#rewordWaitingRun(schedule: Schedule): void {
		this.ctx.storage.kv.put(
			"inbox",
			this.#inbox().map((each) =>
				"run" in each && each.run.schedule === schedule.id
					? { ...each, run: runOf(schedule, each.run) }
					: each,
			),
		);
	}

	runSchedule(accountId: string, id: string): Promise<ScheduleChange<"going"> | null> {
		return this.#inScheduleLine(async () => {
			await this.#open();
			if (!this.#schedules.getListed(id)) return null;
			if (await this.#lastRunGoing(id)) return { refused: "going" };
			const schedule = this.#schedules.getListed(id);
			if (!schedule) return null;
			const now = Date.now();
			const isDue = schedule.next !== null && Date.parse(schedule.next) <= now;
			await this.#startRun(accountId, id, (handOver) =>
				isDue
					? this.#schedules.takeDueRun(id, now, handOver)
					: this.#schedules.takeRunNow(id, now, handOver),
			);
			return { changed: this.#viewOf(this.#schedules.get(id) ?? schedule) };
		});
	}

	async #startRun(
		accountId: string,
		id: string,
		take: (handOver: (run: ScheduledRun) => void) => ScheduledRun | undefined,
	): Promise<{ rescheduleAt: number } | undefined> {
		await this.#tellSchedulesHeldLater();
		await this.#lifecycle.jobs.push({
			id: INBOX,
			fn: INBOX,
			time: Date.now() + CARRY_ON_BUSY_MS,
			payload: { accountId },
		});
		this.#inboxTried = null;
		const run = take((given) =>
			this.ctx.storage.kv.put("inbox", [...this.#inbox(), { accountId, run: given }]),
		);
		const following = this.#untilNextRun(id);
		if (following) {
			await this.#lifecycle.jobs.reschedule(`${SCHEDULE_DUE}:${id}`, following.rescheduleAt);
		}
		if (run) this.ctx.waitUntil(this.recover(accountId));
		await this.#tellSchedulesHeldNow();
		return following;
	}

	deleteSchedule(
		id: string,
		{ stopsRun }: { stopsRun: boolean },
	): Promise<"deleted" | "run-begun" | null> {
		return this.#inScheduleLine(async () => {
			await this.#open();
			if (!this.#schedules.getListed(id)) return null;
			const isGoing = (await this.#lastRunGoing(id)) !== undefined;
			await this.#tellSchedulesHeldLater();
			const run = this.#schedules.get(id)?.last?.turn;
			const hasBegun = () => isGoing && !this.#waitingRuns().includes(id);
			if (run && stopsRun && isGoing) await this.#stopRunLater(run);
			if (hasBegun() && !stopsRun) return "run-begun";
			const stops = hasBegun() ? run : undefined;
			await this.#dropSchedule(id);
			if (run && isGoing) {
				const isStopped = !stops || (await this.#stopRun(stops)) === undefined;
				if (isStopped) await this.#upkeep(this.#lifecycle.jobs.cancel(`${STOP_RUN}:${run}`));
			}
			return "deleted";
		});
	}

	#stopRunLater(run: string): Promise<unknown> {
		return this.#lifecycle.jobs.push({
			id: `${STOP_RUN}:${run}`,
			fn: STOP_RUN,
			time: Date.now() + CARRY_ON_BUSY_MS,
		});
	}

	async #stopRun(run: string): Promise<LifecycleJobOutcome> {
		try {
			await this.#open();
			const { kv } = this.ctx.storage;
			if (!(await this.#isOver(run))) await this.withdraw([run]);
			const workspace = await this.#workspace();
			if (!workspace) return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
			const stopped = [run];
			for (const report of await workspace.stopHandedOn(this.#botId, run)) {
				const reading = this.#turnReading(report);
				const turn = kv.get<Turn>(`turn:${reading}`);
				if (turn && (!turn.reportsOnSchedule || (await this.#isOver(reading)))) continue;
				await this.withdraw([report]);
				stopped.push(reading);
			}
			await workspace.withdrawRequestsOf(this.#botId, stopped);
			return undefined;
		} catch (error) {
			console.error("A deleted schedule's run may still go on:", error);
			return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		}
	}

	#untilNextRun(id: string): { rescheduleAt: number } | undefined {
		const next = this.#schedules.get(id)?.next;
		return next ? { rescheduleAt: Date.parse(next) } : undefined;
	}

	async #settleSchedulesAt(time: number): Promise<void> {
		if (!this.#schedules.unsettled().length) return;
		await this.#upkeep(
			this.#lifecycle.jobs.push({ id: SCHEDULES_SETTLED, fn: SCHEDULES_SETTLED, time }),
		);
	}

	async #settleSchedules(): Promise<LifecycleJobOutcome> {
		try {
			await this.#open();
			for (const { id } of this.#schedules.unsettled()) {
				if (await this.#lastRunGoing(id)) continue;
				const next = this.#untilNextRun(id);
				if (next && next.rescheduleAt <= Date.now()) {
					await this.#lifecycle.jobs.reschedule(`${SCHEDULE_DUE}:${id}`, Date.now());
				}
			}
			return undefined;
		} catch (error) {
			console.error("How scheduled work went wasn't noted:", error);
			return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		}
	}

	async #lastRunGoing(id: string): Promise<StillGoing | undefined> {
		const run = this.#schedules.get(id)?.last?.turn;
		if (!run) return undefined;
		const standing = await this.#standingOfRun(run);
		if ("going" in standing) return standing.going;
		const notice = { id: pauseNoticeOf(run) };
		const before = this.#schedules.get(id);
		if (!before || before.last?.outcome) return undefined;
		const mayPause = standing.outcome === "failed";
		const mayChangeDesk = mayPause || pausedItself(before);
		const freesPlace = before.next === null && !before.paused;
		const mayChangeHeld = mayChangeDesk || freesPlace;
		if (mayPause) await this.#tellWroteLater(notice);
		if (mayChangeHeld) await this.#tellSchedulesHeldLater();
		let told: Turn | undefined;
		this.#schedules.settle(id, run, standing, new Date().toISOString(), (paused) => {
			told = this.#pauseNotice(paused, run);
			if (!told) return;
			this.ctx.storage.kv.put(`turn:${told.id}`, told);
			this.#log.append(openingMessage(told), botReply(told));
		});
		if (this.#schedules.get(id)?.paused) {
			await this.#upkeep(this.#lifecycle.jobs.cancel(`${SCHEDULE_DUE}:${id}`));
		}
		if (told) this.#broadcast({ type: "turn", turn: told });
		if (mayPause) await this.#tellWroteNow(notice);
		if (mayChangeHeld) {
			await this.#passHold("tell-schedules");
			await this.#tellSchedulesHeldNow();
		}
		return undefined;
	}

	async #whyInLine(accountId: string): Promise<"queued" | "model"> {
		const { kv } = this.ctx.storage;
		const unfinished = kv.get<string>("unfinished");
		if (unfinished) {
			return kv.get<Turn>(`turn:${unfinished}`)?.interruption ? "model" : "queued";
		}
		if (this.#running) return "queued";
		const pair = await this.#pairToBeginOn();
		const grant = pair === undefined ? undefined : await this.#grantWaiting(accountId, pair);
		return grant && "refused" in grant && grant.refused === "interrupted" ? "model" : "queued";
	}

	#pauseNotice(paused: Schedule, run: string): Turn | undefined {
		const { kv } = this.ctx.storage;
		const failed = kv.get<Turn>(`turn:${run}`);
		if (!failed?.schedule) return undefined;
		const { what, last, read, appsRead } = paused;
		const at = new Date().toISOString();
		return {
			id: pauseNoticeOf(run),
			pair: failed.pair,
			message: what,
			schedule: { ...failed.schedule, saysItPaused: true },
			reply: [
				`I paused this schedule, because its last ${FAILURES_BEFORE_PAUSE} runs in a row failed.`,
				...(last?.problem ? [`What went wrong last: ${last.problem}`] : []),
				"It doesn't run while it's paused. Choose Resume to start it again, or Delete to end it for good.",
			].join("\n\n"),
			status: "completed",
			startedAt: at,
			endedAt: at,
			...(read && { read }),
			...appsReadIn({ appsRead }),
		};
	}

	async #standingOfRun(run: string): Promise<{ going: StillGoing } | RunEnd> {
		const { kv } = this.ctx.storage;
		const isWaiting = (id: string) => this.#inbox().some((each) => receivedId(each) === id);
		const goingIn = async (id: string): Promise<StillGoing | undefined> => {
			const isBeingInterrupted =
				this.#running?.id === id && kv.get<Turn>(`turn:${id}`)?.status === "interrupted";
			if (!isBeingInterrupted && (await this.#isOver(id))) return undefined;
			const turn = kv.get<Turn>(`turn:${id}`);
			if (turn?.status === "paused" && !awaitsCommand(turn)) return "owner";
			return turn?.status === "interrupted" && turn.interruption ? "model" : "running";
		};
		if (isWaiting(run)) return { going: "queued" };
		const going = await goingIn(run);
		if (going) return { going };
		const workspace = await this.#workspace();
		if (!workspace) throw new Error("This bot's workspace wasn't found");
		const work: HandedOn = await workspace.handedOnIn(this.#botId, run);
		if (work.going) return { going: work.going };
		for (const report of work.reports) {
			if (isWaiting(report)) return { going: "handed-on" };
			const reading = await goingIn(this.#turnReading(report));
			if (reading) return { going: reading === "running" ? "handed-on" : reading };
		}
		const turn = kv.get<Turn>(`turn:${run}`);
		if (!turn || turn.status === "stopped") return { outcome: "stopped" };
		if (turn.status !== "completed") {
			return { outcome: "failed", problem: turn.problem ?? MODEL_STOPPED };
		}
		return work.failed === undefined
			? { outcome: "completed" }
			: { outcome: "failed", problem: `“${work.failed}” ended without a result.` };
	}

	#reportsOnSchedule(
		received: Received,
		together: readonly ReturnedResult[],
	): Pick<Turn, "reportsOnSchedule"> {
		if (!("result" in received)) return {};
		const [first, ...others] = [received.result, ...together].map(({ authority }) =>
			authority.bot === this.#botId
				? this.ctx.storage.kv.get<Turn>(`turn:${authority.turn}`)?.schedule
				: undefined,
		);
		return first && others.every((each) => each?.id === first.id)
			? { reportsOnSchedule: first }
			: {};
	}

	#scheduleDue(accountId: string, id: string): Promise<LifecycleJobOutcome> {
		return this.#inScheduleLine(async () => {
			const again = { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
			try {
				await this.#open();
				const next = this.#schedules.get(id)?.next;
				if (!next) return undefined;
				if (Date.parse(next) > Date.now()) return { rescheduleAt: Date.parse(next) };
				const workspace = await this.#workspace();
				if (!workspace) return again;
				const held = await workspace.holdSchedules(this.#botId, this.#schedulesHeld());
				if (held === "not-a-member") return undefined;
				const going = await this.#lastRunGoing(id);
				if (going) {
					const because = going === "queued" ? await this.#whyInLine(accountId) : going;
					this.#schedules.skipDueRun(id, Date.now(), because);
					if (because === "model") this.ctx.waitUntil(this.recover(accountId));
					const following = this.#untilNextRun(id);
					const isKeptDue = following && following.rescheduleAt <= Date.now();
					return isKeptDue ? { rescheduleAt: Date.now() + CARRY_ON_FALLBACK_MS } : following;
				}
				return await this.#startRun(accountId, id, (handOver) =>
					this.#schedules.takeDueRun(id, Date.now(), handOver),
				);
			} catch (error) {
				console.error("Scheduled work that is due didn't start:", error);
				return again;
			}
		});
	}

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

	async #tellReadsTogether(turn: string, joined: string[]): Promise<boolean> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) return false;
			await workspace.readsTogether(this.#botId, turn, joined);
			return true;
		} catch (error) {
			console.error("The Workspace wasn't told which results one turn reads:", error);
			return false;
		}
	}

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

	async #tellStarted(turnId: string): Promise<LifecycleJobOutcome> {
		const again = { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		const turn = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		if (!turn) {
			const waits = this.#inbox().some((each) => receivedId(each) === turnId);
			return waits ? again : undefined;
		}
		try {
			const workspace = await this.#workspace();
			if (turn.thread) {
				if (!workspace) return again;
				await workspace.threadPostStarted(this.#botId, turnId);
			} else {
				for (const delivery of deliveriesReadIn(turn)) {
					await workspace?.taskStarted(this.#botId, delivery);
				}
			}
			return undefined;
		} catch (error) {
			console.error("The Workspace wasn't told a turn began:", error);
			return again;
		}
	}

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
			const had = {
				...appsReadIn(turn),
				...(this.#workThread() ? { steered: this.#steeredSoFar() } : {}),
			};
			const wasRead = turn.status === "completed" || !this.#isWithdrawn(turnId);
			for (const { id: delivery } of turn.joined ?? []) {
				if (!wasRead) await workspace?.endedUnread(this.#botId, delivery);
				else await workspace?.endedWithoutResult(this.#botId, delivery, appsReadIn(turn));
			}
			if (turn.joined && !turn.assignment && !wasRead)
				await workspace?.endedUnread(this.#botId, turnId);
			else if (text === undefined || !turn.assignment)
				await workspace?.endedWithoutResult(this.#botId, turnId, had);
			else {
				await workspace?.proposeResult(this.#botId, {
					operation: turnId,
					turn: turnId,
					text,
					...had,
				});
			}
			return undefined;
		} catch (error) {
			console.error("The Workspace wasn't told how a task's turn ended:", error);
			return again;
		}
	}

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

	#keepSaid(said: SaidToBot): Promise<unknown> {
		return this.#lifecycle.jobs.push({
			id: `${SAID}:${said.id}`,
			fn: SAID,
			time: Date.now() + CARRY_ON_BUSY_MS,
			payload: said,
		});
	}

	async #tellSaidNow(said: SaidToBot): Promise<void> {
		if ((await this.#tellSaid(said)) === undefined) {
			await this.#upkeep(this.#lifecycle.jobs.cancel(`${SAID}:${said.id}`));
		}
	}

	async #reached(queued: Queued, turnId = queued.id): Promise<void> {
		this.#log.append(ownerMessage(queued.id, queued.message, queued.queuedAt, turnId));
		await this.#tellSaidNow(saidOf(queued));
	}

	async #tellSaid(said: SaidToBot): Promise<LifecycleJobOutcome> {
		const again = { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		try {
			const workspace = await this.#workspace();
			if (!workspace) return again;
			await workspace.recordMessage(this.#botId, said);
			return undefined;
		} catch (error) {
			console.error("The team timeline didn't record a message:", error);
			return again;
		}
	}

	#showsItsWordsHere(turn: Pick<Turn, "thread">): boolean {
		return !turn.thread && !this.#workThread();
	}

	async #tellWroteLater(turn: Pick<Turn, "id" | "thread">): Promise<void> {
		if (!this.#showsItsWordsHere(turn)) return;
		await this.#upkeep(
			this.#lifecycle.jobs.push({
				id: `${WROTE}:${turn.id}`,
				fn: WROTE,
				time: Date.now() + CARRY_ON_BUSY_MS,
			}),
		);
	}

	async #tellWroteNow(turn: Pick<Turn, "id" | "thread">): Promise<void> {
		if (!this.#showsItsWordsHere(turn)) return;
		await this.#passHold("tell-wrote");
		if ((await this.#tellWrote(turn.id)) === undefined) {
			await this.#upkeep(this.#lifecycle.jobs.cancel(`${WROTE}:${turn.id}`));
		}
	}

	async #tellWrote(turnId: string): Promise<LifecycleJobOutcome> {
		const position = this.#log.lastBotPosition(turnId);
		if (position === undefined) return undefined;
		const again = { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		try {
			const workspace = await this.#workspace();
			if (!workspace) return again;
			await workspace.botWrote(this.#botId, position);
			return undefined;
		} catch (error) {
			console.error("The Workspace wasn't told that a bot wrote:", error);
			return again;
		}
	}

	#tellEnd(id: string, time = Date.now()): Promise<unknown> {
		return this.#lifecycle.jobs.push({
			id: `${TASK_ENDED}:${id}`,
			fn: TASK_ENDED,
			time,
			payload: {},
		});
	}

	async #ending(turn: Turn, write: () => Promise<unknown>): Promise<void> {
		const { id, assignment, result } = turn;
		const tells = assignment || result;
		const settles = turn.schedule || result;
		if (settles) await this.#settleSchedulesAt(Date.now() + CARRY_ON_BUSY_MS);
		if (tells) await this.#upkeep(this.#tellEnd(id, Date.now() + CARRY_ON_BUSY_MS));
		const text = wordsForThread(turn);
		const failure = turn.problem ?? (turn.status === "failed" ? MODEL_STOPPED : undefined);
		const said: ThreadReply | undefined =
			turn.thread && turn.status !== "stopped" && (text || failure)
				? {
						thread: turn.thread.id,
						turn: id,
						text,
						...(failure && { failure }),
						...appsReadIn(turn),
					}
				: undefined;
		const job = said && { id: `${THREAD_REPLY}:${id}`, fn: THREAD_REPLY, payload: said };
		if (job) {
			const time = Date.now() + CARRY_ON_BUSY_MS;
			await this.#upkeep(this.#lifecycle.jobs.push({ ...job, time }));
		}
		const isAwaited = askedOwnerForApps(turn);
		if (isAwaited) await this.#upkeep(this.#tellTurnOverLater(id));
		await write();
		if (isAwaited && (await this.#tellTurnOver(id)) === undefined) {
			await this.#upkeep(this.#lifecycle.jobs.cancel(`${APP_TURN_OVER}:${id}`));
		}
		if (settles) await this.#settleSchedulesAt(Date.now());
		if (tells) await this.#upkeep(this.#tellEnd(id));
		if (said && job && (await this.#tellThread(said)) === undefined) {
			await this.#upkeep(this.#lifecycle.jobs.cancel(job.id));
		}
	}

	#tellTurnOverLater(turnId: string): Promise<unknown> {
		return this.#lifecycle.jobs.push({
			id: `${APP_TURN_OVER}:${turnId}`,
			fn: APP_TURN_OVER,
			time: Date.now() + CARRY_ON_BUSY_MS,
		});
	}

	async #tellTurnOver(turnId: string): Promise<LifecycleJobOutcome> {
		const again = { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		if (!(await this.#isOver(turnId))) return again;
		try {
			const workspace = await this.#workspace();
			const late = (await workspace?.appTurnOver(this.#botId, turnId)) ?? [];
			for (const approval of late) this.#broadcast({ type: "approval", approval });
			return undefined;
		} catch (error) {
			console.error("The Workspace wasn't told that nothing runs an answered change:", error);
			return again;
		}
	}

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

	#ordering(): OrderingTurn | null {
		const turn = this.#turn;
		if (!turn) return null;
		const { id, assignment, result, joined, thread, steered } = turn;
		const drawnOn = appsReadIn(turn, ...this.#recalled.values());
		const origin = { id, ...(steered ? { steered } : {}), ...drawnOn };
		if (assignment) return { ...origin, task: assignment.task };
		if (thread && thread.from !== "owner") return null;
		if (result) {
			const together = joined && { joined: joined.map((each) => each.id) };
			return { ...origin, result: true, ...together };
		}
		return { ...origin, message: ownersRequest(turn) };
	}

	async readSiteList(accountId: string, text: string): Promise<ReadSiteList | { refused: string }> {
		if (this.#running || this.#draining || this.#tidying || this.#reading) {
			return { refused: "Ditto is busy with a reply. Try again once it ends." };
		}
		this.#reading = true;
		try {
			const override = (await this.ctx.storage.get<Pair>("override")) ?? null;
			const grant = await this.#grant(accountId, override);
			if ("refused" in grant) return { refused: "Ditto has no model to read the list with now." };
			const transport = this.#transport(accountId, grant);
			const prompt = { system: READ_SITE_LIST, prompt: text };
			const answer = await this.#conversation.ask(transport, prompt, AbortSignal.timeout(60_000));
			const read = readSiteList(answer);
			return read ?? { refused: "Ditto couldn’t read that as sites. Try one site per line." };
		} catch (error) {
			console.error("A pasted list wasn't read:", error);
			return { refused: "Ditto couldn’t read the list. Try again." };
		} finally {
			this.#reading = false;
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
		const moving = this.#moving.get(id);
		if (moving) return moving;
		const turn = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		const fact = this.#memory.facts().find((each) => each.id === id && !each.forgotten);
		if (!fact) {
			const now = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
			const again = (now ? sharesOf(now) : []).find(
				(share) => share.from === id && !share.returned,
			);
			return again ? { shared: again.factId } : null;
		}
		const shares = turn ? sharesOf(turn) : [];
		if (fact.unverified || !shares.some((share) => share.returned === id)) return null;
		return this.#moveToTeam(fact, turnId);
	}

	async takeBack(
		sharedId: string,
		fact: MovedFact,
		turnId: string,
	): Promise<{ kept: string } | { refused: string }> {
		await this.#open();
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

	async logStored(): Promise<void> {
		testStageOnly(this.env);
		const stored = await this.ctx.storage.list<Turn>({ prefix: "turn:" });
		const turns = [...stored.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
		this.#log.append(...turns.flatMap((turn) => [openingMessage(turn), botReply(turn)]));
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

	schedulesKept(): (Schedule & { alarm: number | null })[] {
		testStageOnly(this.env);
		return this.#schedules.all().map((schedule) => ({
			...schedule,
			alarm: this.#lifecycle.jobs.get(`${SCHEDULE_DUE}:${schedule.id}`)?.time ?? null,
		}));
	}

	async makeScheduleDue(
		accountId: string,
		id: string,
		{ at = new Date().toISOString(), alarmOnly = false }: ScheduleDue = {},
	): Promise<boolean> {
		testStageOnly(this.env);
		const schedule = this.#schedules.get(id);
		if (!schedule) return false;
		if (schedule.next && !alarmOnly) this.#schedules.keep({ ...schedule, next: at });
		await this.#setDueAlarm(accountId, id, Date.now());
		return true;
	}

	carryOnsWaiting(): number {
		testStageOnly(this.env);
		return this.#lifecycle.jobs
			.list()
			.filter((job) => job.fn === CARRY_ON || job.fn === APPROVAL_BACK).length;
	}

	failNext(faults: BotFaults): void {
		testStageOnly(this.env);
		const wrapped = this.#faults !== null;
		this.#faults = { alarms: 0, erases: 0, grants: 0, logs: 0, turns: 0, wakes: 0, ...faults };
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

	#failIfAsked(of: keyof BotFaults): void {
		if (!this.#faults?.[of]) return;
		this.#faults[of] -= 1;
		throw new Error(`The test stage failed one of the bot's ${of}`);
	}

	pauseErase(ms: number): void {
		testStageOnly(this.env);
		this.#erasePauseMs = ms;
	}

	holdAt(point: HoldPoint, hold?: boolean): boolean {
		testStageOnly(this.env);
		if (hold) {
			let resolve = () => {};
			const promise = new Promise<void>((done) => (resolve = done));
			this.#held.set(point, { waiting: false, promise, resolve });
		} else if (hold === false) {
			this.#held.get(point)?.resolve();
			this.#held.delete(point);
		}
		return this.#held.get(point)?.waiting ?? false;
	}

	async #passHold(point: HoldPoint): Promise<void> {
		const held = this.#held.get(point);
		if (!held) return;
		held.waiting = true;
		await held.promise;
	}

	keepMemoryFile(name: string, text: string, source: Untrusted): boolean {
		testStageOnly(this.env);
		return "written" in this.#files.write(name, text, { ...source, at: new Date().toISOString() });
	}

	async #recall(turnId: string): Promise<string | undefined> {
		const turn = await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		const { usable } = this.#apps;
		const maySay = turn?.appSources?.every((source) => isStillOpen(usable, source)) ?? true;
		if (!turn?.reply || !maySay) return undefined;
		this.#recalled.set(turnId, turn);
		return turn.reply;
	}

	#recalledIn(text: string): Turn[] {
		const turn = this.#turn;
		if (!turn) return [];
		const recalled = [...this.#recalled.values()];
		const owner = [turn, ...recalled].map(ownersWords).join("\n");
		return recalled.filter(({ reply }) => repeatsWhatOnlyRecalled(text, owner, reply));
	}

	#source(saving: string): FactSource | undefined {
		const turnId = this.#running?.id;
		if (!turnId) return undefined;
		const at = new Date().toISOString();
		const running = this.#turn?.id === turnId ? this.#turn : undefined;
		const { read: first, appsRead } =
			running?.read || running?.appsRead ? running : (this.#recalledIn(saving)[0] ?? {});
		const read: Untrusted | undefined = appsRead
			? { kind: "app", app: appsRead.join(" and ") }
			: first;
		if (read) return { ...read, turnId, at };
		return { kind: "message", turnId, at, ...(running?.schedule && { scheduled: true }) };
	}

	async #quoted(turnIds: string[]): Promise<boolean> {
		const turnId = this.#running?.id;
		if (!turnId || !turnIds.length) return false;
		const turns = await this.ctx.storage.get<Turn>(turnIds.map((id) => `turn:${id}`));
		const quoted = turnIds.flatMap((id) => turns.get(`turn:${id}`) ?? []);
		const read = quoted.find((turn) => turn.read)?.read;
		if (read) await this.#read(turnId, read);
		for (const app of new Set(quoted.flatMap(({ appsRead = [] }) => appsRead))) {
			await this.#read(turnId, { kind: "app", app });
		}
		await this.#drawOn(
			turnId,
			quoted.flatMap(({ appSources = [] }) => appSources),
		);
		return Boolean(read);
	}

	async #drawOn(turnId: string, sources: readonly AppSource[]): Promise<void> {
		const turn = this.#turn;
		if (turn?.id !== turnId || sources.length === 0) return;
		const drawnOn = [...(turn.appSources ?? []), ...sources];
		turn.appSources = drawnOn.filter(
			({ connection, repository }, at) =>
				drawnOn.findIndex(
					(each) => each.connection === connection && each.repository === repository,
				) === at,
		);
		await this.ctx.storage.put(`turn:${turn.id}`, turn);
	}

	async #read(turnId: string | undefined, source: Untrusted): Promise<void> {
		const turn = this.#turn;
		if (!turnId || turn?.id !== turnId) return;
		const opened = turn.assignment ?? turn.result;
		const isFirst = !turn.read || (opened !== undefined && turn.read.kind === "bot");
		const isNewApp = source.kind === "app" && !turn.appsRead?.includes(source.app);
		if (!isFirst && !isNewApp) return;
		if (isFirst) turn.read = source;
		if (isNewApp) turn.appsRead = [...(turn.appsRead ?? []), source.app];
		await this.ctx.storage.put(`turn:${turn.id}`, turn);
	}

	#isStopped(turnId: string): boolean {
		return this.#running?.id !== turnId || this.#running.controller.signal.aborted;
	}

	#noteLastingProblem(turnId: string, refusal: AppRefusal, { app }: Pick<UsableApp, "app">): void {
		if (!("ends" in refusal && refusal.ends)) return;
		this.#appWork = { turnId, problem: problemOf(refusal, app.name) };
	}

	async #useApp(
		turnId: string,
		{ connection, app, who }: Omit<UsableApp, "handle">,
		step: string,
		standing: ChipStanding | null,
	): Promise<void> {
		await this.#annotate(turnId, ({ apps = [] }) => {
			const isSameUse = (each: TurnAppUse) =>
				standing?.phase === "earlier"
					? each.phase === "earlier" && each.at === standing.at
					: each.phase !== "earlier";
			const before = apps.find((each) => each.connection === connection && isSameUse(each));
			const others = (before?.steps ?? []).filter((each) => each !== step);
			const steps = standing ? [...others, step] : others;
			const at = new Date().toISOString();
			const use: TurnAppUse = {
				connection,
				app,
				...(who && { who }),
				...(before?.kind && { kind: before.kind }),
				steps,
				at,
				...(standing ?? { phase: "done" }),
			};
			if (!before) return { apps: standing ? [...apps, use] : apps };
			return {
				apps: apps.flatMap((each) => (each !== before ? [each] : steps.length ? [use] : [])),
			};
		});
	}

	async #readApps(turn: Turn): Promise<void> {
		const read = async () => (await this.#workspace())?.usableApps(this.#botId);
		const usable = await read().catch((error: unknown) => {
			console.error("A bot's apps weren't read:", error);
			return undefined;
		});
		const isSetUp = usable !== undefined && Boolean(this.env.COMPOSIO_API_KEY);
		const earlier = this.#appResults.before(turn.id, usable ?? []);
		this.#apps = { usable: usable ?? [], isSetUp, earlier };
		if (this.#workThread()) {
			const privateCode = await (await this.#workspace())?.privateCodeReadBy(this.#botId);
			if (privateCode) await this.#read(turn.id, { kind: "app", app: privateCode });
		}
		this.#appWork = null;
		delete turn.problem;
	}

	async #waitToReconnect(
		turnId: string,
		{ reconnect }: Extract<AppRefusal, { failed: unknown }>,
	): Promise<void> {
		if (!reconnect) return;
		await this.#annotate(turnId, (turn) => ({
			waitsForAnswers: alsoAwaiting(turn, reconnect.id),
			reconnects: turn.reconnects?.some(({ id }) => id === reconnect.id)
				? turn.reconnects
				: [...(turn.reconnects ?? []), { id: reconnect.id, at: turn.reply.length }],
		}));
		this.#broadcast({ type: "reconnect", request: reconnect });
	}

	#problemWith(turn: Turn, outcome: Outcome): string | undefined {
		const { ended } = outcome;
		if (ended === "failed" && isWithoutToolsText(outcome.error)) return MODEL_WITHOUT_TOOLS;
		if (answersAwaited(turn).length > 0) return undefined;
		const work = this.#appWork?.turnId === turn.id ? this.#appWork : null;
		if (ended === "out-of-rounds") return RAN_OUT_OF_STEPS;
		return ended === "by-a-tool" ? work?.problem : undefined;
	}

	get #botId(): string {
		return this.ctx.id.name ?? this.ctx.id.toString();
	}

	#credentials(accountId: string) {
		return this.env.CREDENTIALS.getByName(accountId);
	}

	async #join(request: Request): Promise<Response> {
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
			const [page, pending, siteRequests, approvals, reconnects, handedOn, roster, unsent] =
				await Promise.all([
					this.history(null, reach),
					this.pending(ids),
					this.#siteRequests(),
					this.#approvals(),
					this.#reconnects(),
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
				botWroteAt: page.botWroteAt,
				...roster,
				siteRequests,
				approvals,
				reconnects,
				...handedOn,
				...(unsent.length ? { unsent } : {}),
			};
		} while (seen !== this.#changes && ++tries < SYNC_TRIES);
		const { 0: client, 1: server } = new WebSocketPair();
		this.ctx.acceptWebSocket(server, [SOCKET]);
		server.send(JSON.stringify(synced));
		return new Response(null, { status: 101, webSocket: client });
	}

	#tellActivity(turn: Turn): void {
		const status = turn.status === "paused" && awaitsCommand(turn) ? "running" : turn.status;
		const moved = `${turn.id}:${status}`;
		if (this.#toldActivity === moved || turn.thread?.catchUpFor) return;
		this.#toldActivity = moved;
		const isReadElsewhere = turn.status === "stopped" || Boolean(turn.thread);
		const activity: BotActivity = {
			turn: turn.id,
			status,
			at: (status !== "running" && turn.endedAt) || new Date().toISOString(),
			subject: oneLine(subjectOf(turn)).slice(0, SUBJECT_LENGTH),
			...(isReadElsewhere ? { seen: true } : {}),
		};
		this.#tellingActivity = this.#tellingActivity.then(async () => {
			try {
				await (await this.#workspace())?.turnMoved(this.#botId, activity);
			} catch (error) {
				if (this.#toldActivity === moved) this.#toldActivity = undefined;
				console.error("The Workspace wasn't told what a bot is doing:", error);
			}
		});
		this.ctx.waitUntil(this.#tellingActivity);
	}

	#shows(turn: Turn, work: TurnWork | undefined, aside: number | undefined): void {
		if (this.#turn !== turn || (turn.work === work && turn.aside === aside)) return;
		if (work) turn.work = work;
		else delete turn.work;
		if (aside === undefined) delete turn.aside;
		else turn.aside = aside;
		if (aside !== undefined) this.#tellLatest(turn.id, turn.reply.slice(aside));
		this.#broadcast({ type: "turn", turn });
	}

	#tellLatest(turnId: string, said: string): void {
		const text = oneLine(said).slice(0, SUBJECT_LENGTH);
		if (!text || !this.#workThread()) return;
		this.#tellingActivity = this.#tellingActivity.then(async () => {
			try {
				await (await this.#workspace())?.workThreadSaid(this.#botId, turnId, text);
			} catch (error) {
				console.error("The Workspace wasn't told what a work thread said:", error);
			}
		});
		this.ctx.waitUntil(this.#tellingActivity);
	}

	#broadcast(event: ConversationEvent): void {
		if (event.type === "turn") this.#tellActivity(event.turn);
		this.#changes += 1;
		const frame = JSON.stringify(
			event.type === "turn"
				? { ...event, botWroteAt: this.#log.lastBotPosition(event.turn.id) }
				: event,
		);
		for (const socket of this.ctx.getWebSockets(SOCKET)) {
			try {
				socket.send(frame);
			} catch {}
		}
	}

	async #workspace() {
		const lookup = (this.#workspaceId ??= this.#listedWorkspaceId());
		let id: string | undefined;
		try {
			id = await lookup;
		} finally {
			if (!id && this.#workspaceId === lookup) this.#workspaceId = null;
		}
		return id ? this.env.WORKSPACE.getByName(id) : null;
	}

	async #listedWorkspaceId(): Promise<string | undefined> {
		const { kv } = this.ctx.storage;
		const kept = kv.get<string>(WORKSPACE_ID);
		if (kept) return kept;
		const [membership] = await drizzle(this.env.DB)
			.select({ workspaceId: workspaceBot.workspaceId })
			.from(workspaceBot)
			.where(eq(workspaceBot.botId, this.#botId));
		if (membership) kv.put(WORKSPACE_ID, membership.workspaceId);
		return membership?.workspaceId;
	}

	async #members(): Promise<{ members: Member[]; deleted: Member[] }> {
		const team = await (await this.#workspace())?.team(this.#botId);
		if (!team) return { members: [], deleted: [] };
		return { members: [team.chiefOfStaff, ...team.specialists], deleted: team.deleted };
	}

	async #handedOn(): Promise<{ tasks: TaskView[]; workThreads: WorkThreadView[] }> {
		const workspace = await this.#workspace();
		if (!workspace) return { tasks: [], workThreads: [] };
		const [tasks, workThreads] = await Promise.all([
			workspace.tasksOf(this.#botId),
			workspace.workThreadsOf(this.#botId),
		]);
		return { tasks, workThreads };
	}

	async #approvals(): Promise<ActionApproval[]> {
		const workspace = await this.#workspace();
		return workspace ? await workspace.approvalsOf(this.#botId) : [];
	}

	async #reconnects(): Promise<ReconnectRequest[]> {
		const workspace = await this.#workspace();
		return workspace ? await workspace.reconnectsOf(this.#botId) : [];
	}

	async #siteRequests(): Promise<BlockedSite[]> {
		const workspace = await this.#workspace();
		return workspace ? await workspace.siteRequests(this.#botId) : [];
	}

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

	async #annotate(
		turnId: string,
		note: (
			turn: Turn,
		) => Pick<
			Turn,
			| "shares"
			| "followed"
			| "publications"
			| "refusedPushes"
			| "pullRequests"
			| "approvals"
			| "uncertain"
			| "reconnects"
			| "waitsForAnswers"
			| "waitsForCommands"
			| "proposed"
			| "apps"
			| "missingApp"
		>,
	): Promise<boolean> {
		const turn =
			this.#turn?.id === turnId ? this.#turn : await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		if (!turn) return false;
		const noted = note(turn);
		if (noted.shares) delete turn.shared;
		Object.assign(turn, noted);
		await this.ctx.storage.put(`turn:${turnId}`, turn);
		this.#broadcast({ type: "turn", turn: { ...turn } });
		return true;
	}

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

	async #openPage(turnId: string, url: string): Promise<ToolOutcome> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) return { text: NOT_OPENED["not-a-member"], pause: false };
			const opened = await workspace.openPage(this.#botId, turnId, url);
			if ("refused" in opened) return { text: describeOpened(opened), pause: false };
			await this.#read(turnId, { kind: "site", host: pageOf(url) });
			const waiting = opened.blocked.filter((site) => site.status === "pending");
			if (waiting.length > 0) {
				if (this.#raised?.turnId !== turnId) this.#raised = { turnId, requests: [] };
				this.#raised.requests.push(...waiting.map(({ host }) => ({ host, url })));
				for (const request of waiting) this.#broadcast({ type: "site", request });
			}
			return { text: describeOpened(opened), pause: waiting.length > 0 };
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			return { text: `The page could not be opened: ${why}`, pause: false };
		}
	}

	async #useScreen(turnId: string, action: Record<string, unknown>): Promise<ToolOutcome> {
		const said = (text: string) => ({ text, pause: false });
		try {
			const workspace = await this.#workspace();
			if (!workspace) return said(NOT_ON_SCREEN["not-a-member"]);
			const running = this.#running?.id === turnId ? this.#running : null;
			const seconds = Number(this.env.SCREEN_WAIT_SECONDS ?? SCREEN_WAIT_SECONDS);
			const until = Date.now() + seconds * 1000;
			let acted: ActedOnScreen;
			while (true) {
				if (!running || running.controller.signal.aborted) return said(NOT_ON_SCREEN.ended);
				const lastAsk = Date.now() >= until;
				acted = await workspace.act(this.#botId, turnId, action, lastAsk);
				if (!("refused" in acted) || acted.refused !== "busy" || lastAsk) break;
				this.#movedAt = Date.now();
				await scheduler
					.wait(SCREEN_ASK_MS, { signal: running.controller.signal })
					.catch(() => undefined);
			}
			if ("refused" in acted) {
				if (acted.refused === "computer-busy") return await this.#waitForComputer(turnId, acted);
				return said(refusal(NOT_ON_SCREEN[acted.refused], acted.detail));
			}
			if (URL.canParse(acted.url) && /^https?:$/.test(new URL(acted.url).protocol)) {
				await this.#read(turnId, { kind: "site", host: pageOf(acted.url) });
			} else await this.#read(turnId, { kind: "computer" });
			return said(describeActed(acted));
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			if (["click", "type", "key"].includes(String(action.kind))) {
				return said(
					`The screen didn't answer, so this may have happened: ${why}\nRead the screen before anything else, and don't repeat it unless the page shows it didn't happen.`,
				);
			}
			return said(`The action failed: ${why}`);
		}
	}

	async #waitForComputer(turnId: string, { wait }: ComputerBusy): Promise<ToolOutcome> {
		await this.#annotate(turnId, (turn) => ({ waitsForAnswers: alsoAwaiting(turn, wait) }));
		return {
			text: "Another work thread is using the computer, so this hasn't happened. You'll be told when it's your turn.",
			pause: true,
		};
	}

	#giveBackScreen(turnId: string): void {
		const told = this.#workspace()
			.then((workspace) => workspace?.giveBackScreen(this.#botId, turnId))
			.catch((error: unknown) => console.error("A screen wasn't given back:", error));
		this.ctx.waitUntil(told);
	}

	async #shell(
		turnId: string,
		{ command, job: known, timeout, wait }: ShellOrder,
	): Promise<ToolOutcome> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) return { text: NOT_RUN.shell["not-a-member"] ?? "", pause: false };
			if (known !== undefined) {
				const job = await workspace.job(this.#botId, known, SHELL_WAIT_SECONDS);
				if (!job) return { text: "There is no such job of yours.", pause: false };
				await this.#readPages(turnId, job);
				return await this.#toldJob(workspace, turnId, job, wait);
			}
			return await this.#command(
				turnId,
				{ kind: "shell", command: command ?? "" },
				{ timeout, wait },
			);
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			return { text: `The command failed: ${why}`, pause: false };
		}
	}

	async #toldJob(
		workspace: Pick<WorkspaceRpc, "awaitCommand">,
		turnId: string,
		job: ShellJob,
		wait: boolean | undefined,
	): Promise<ToolOutcome> {
		const text = describeJob(job);
		if (!wait || job.state !== "running") return { text, pause: false };
		const id = crypto.randomUUID();
		const isAwaited = await workspace
			.awaitCommand({ id, bot: this.#botId, turn: turnId, job: job.job })
			.catch((error: unknown) => {
				console.error("A wait for a command wasn't recorded:", error);
				return false;
			});
		if (!isAwaited) {
			return {
				text: `${text}\nWaiting for it didn't work, so nobody will tell you.`,
				pause: false,
			};
		}
		if (this.#running?.id !== turnId || this.#running.controller.signal.aborted) {
			await this.#stopAwaitedLater(turnId);
			return { text: "The turn ended, so the command is stopped.", pause: true };
		}
		await this.#annotate(turnId, (turn) => ({
			waitsForAnswers: alsoAwaiting(turn, id),
			waitsForCommands: [...(turn.waitsForCommands ?? []), id],
		}));
		return { text: `${text}\nYou'll be told when it ends, so don't check it.`, pause: true };
	}

	async #command(
		turnId: string,
		action: ShellAction,
		{ timeout, wait }: Pick<ShellOrder, "timeout" | "wait">,
	): Promise<ToolOutcome> {
		const call = crypto.randomUUID();
		const read = async (
			workspace: Pick<WorkspaceRpc, "job" | "awaitCommand">,
			{ ran, found, ended }: Extract<GatedOutcome, { ran: unknown }>,
		) => {
			if (ended) {
				const kept = describeJob(ran.answer).replace(/\n?It printed nothing\.$/, "");
				return { text: `${kept}\nIts output can't be read any more.`, pause: false };
			}
			const job = await workspace.job(this.#botId, ran.answer.job, SHELL_WAIT_SECONDS);
			if (!job) return null;
			await this.#readPages(turnId, job);
			const before = found ? "It had already started, so it wasn't sent again.\n" : "";
			const { text, pause } = await this.#toldJob(workspace, turnId, job, wait);
			return { text: before + text, pause };
		};
		let why = "The computer lost track of it.";
		try {
			const workspace = await this.#workspace();
			if (!workspace) return { text: NOT_RUN.shell["not-a-member"] ?? "", pause: false };
			const outcome = await this.#gated(workspace, turnId, action, call, timeout);
			const answer = "text" in outcome ? outcome : await read(workspace, outcome);
			if (answer) return answer;
		} catch (error) {
			why = error instanceof Error ? error.message : String(error);
		}
		try {
			const workspace = await this.#workspace();
			const outcome = workspace ? await workspace.sent(this.#botId, turnId, call) : null;
			if (!outcome) return { text: `The command wasn't sent: ${why}`, pause: false };
			if ("refused" in outcome) return await this.#notRun(turnId, action.kind, outcome);
			const answer = workspace && (await read(workspace, outcome));
			if (answer) return answer;
		} catch (error) {
			console.error("A command's outcome wasn't read:", error);
		}
		return {
			text: `${lostAction(action)}\nDon't run it again: tell the owner what may have happened.`,
			pause: false,
		};
	}

	async #publish(turnId: string, path: string): Promise<string> {
		try {
			const workspace = await this.#workspace();
			if (!workspace) return NOT_PUBLISHED["not-a-member"];
			const outcome = await workspace.publish(this.#botId, turnId, path);
			if ("refused" in outcome) {
				return refusal(NOT_PUBLISHED[outcome.refused], outcome.detail);
			}
			const { name, bytes, link } = outcome.published;
			await this.#annotate(turnId, (turn) => ({
				publications: [...(turn.publications ?? []), { name, bytes, link }],
			}));
			return `Published ${name} (${bytes} bytes). The owner can open it at ${link}, even once the computer stops.`;
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			return `The file was not published: ${why}`;
		}
	}

	async #openPullRequest(
		turnId: string | undefined,
		asked: Record<string, string>,
		call: string,
	): Promise<ToolOutcome> {
		const told = (text: string) => ({ text, pause: false });
		const ask = async () => {
			const workspace = await this.#workspace();
			return workspace && turnId
				? workspace.openPullRequest(this.#botId, turnId, asked, call)
				: ({ refused: "not-a-member" } as const);
		};
		try {
			const outcome = await ask().catch((error: unknown) => {
				console.error("A push's outcome was lost, so it is looked up:", error);
				return ask();
			});
			if (!turnId) return told(NOT_RUN.push["not-a-member"] ?? "");
			if ("refused" in outcome) return await this.#notRun(turnId, "push", outcome);
			if ("problem" in outcome) {
				const { problem, said } = outcome;
				return told(said ? `${problem} Git said:\n"""\n${said}\n"""` : problem);
			}
			if ("workflowFiles" in outcome) {
				const { workflowFiles, patch } = outcome;
				await this.#annotate(turnId, (turn) => ({
					refusedPushes: [
						...(turn.refusedPushes ?? []),
						{
							workflowFiles,
							patch: { name: patch.name, bytes: patch.bytes, link: patch.link },
							at: turn.reply.length,
						},
					],
				}));
				return told(
					`Nothing was pushed: Ditto can't push changes to workflow files, and these commits change ${workflowFiles.join(", ")}. The owner sees that and can open the whole work as a patch at ${patch.link}. If the work is useful without those files, take them out of every commit and call this again; otherwise say so in your result.`,
				);
			}
			const { opened, found } = outcome;
			await this.#annotate(turnId, (turn) => ({
				pullRequests: [
					...(turn.pullRequests ?? []).filter(({ url }) => url !== opened.url),
					opened,
				],
			}));
			return told(
				`${found ? "It was open already" : "The pull request is open"}: #${opened.number} in ${opened.repository}, at ${opened.url}`,
			);
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			return told(
				`Ditto couldn't say what happened: ${why}\nCall this again exactly as it was. Ditto looks on GitHub first, so nothing is pushed twice.`,
			);
		}
	}

	#hasReadApp(turnId: string): boolean {
		const recalled = [...this.#recalled.values()];
		return (
			this.#turn?.id !== turnId ||
			[this.#turn, ...recalled].some(({ appsRead }) => appsRead !== undefined)
		);
	}

	async #gated(
		workspace: Pick<WorkspaceRpc, "gated">,
		turnId: string,
		action: ShellAction,
		call: string,
		timeout: number | undefined,
	): Promise<Extract<GatedOutcome, { ran: unknown }> | ToolOutcome> {
		const hasReadApp = this.#hasReadApp(turnId);
		let outcome: GatedOutcome = await workspace.gated(
			this.#botId,
			turnId,
			action,
			"unreviewed",
			call,
			hasReadApp,
			timeout,
		);
		if ("refused" in outcome && outcome.refused === "needs-review") {
			const verdict = await this.#review(turnId, action);
			outcome = await workspace.gated(
				this.#botId,
				turnId,
				action,
				verdict,
				call,
				hasReadApp,
				timeout,
			);
		}
		return "refused" in outcome ? this.#notRun(turnId, action.kind, outcome) : outcome;
	}

	async #changed(
		turnId: string,
		step: string,
		order: AppOrder,
		named: UsableApp | undefined,
		outcome: ChangeOutcome,
	): Promise<Awaited<ReturnType<AppOrders["run"]>>> {
		const account = "changed" in outcome ? outcome.changed : named;
		const use = async (standing: ChipStanding | null) => {
			if (!account) return;
			const source = { connection: account.connection, ...repositoryIn(order.args) };
			if (standing) await this.#drawOn(turnId, [source]);
			await this.#useApp(turnId, account, step, standing);
		};
		if ("changed" in outcome) {
			const { answer, found, changed } = outcome;
			if (answer) await this.#read(turnId, { kind: "app", app: labelOf(changed) });
			await use({ kind: "change", phase: "done" });
			return { made: true, ...(answer && { answer }), ...(found && { found }) };
		}
		if (outcome.refused === "app-refused") {
			const { why } = outcome;
			if ("failed" in why) await this.#waitToReconnect(turnId, why);
			if ("refused" in why) await use(null);
			else {
				const name = account?.app.name ?? "The app";
				if (why.detail !== undefined) {
					const app = account ? labelOf(account) : order.app;
					await this.#read(turnId, { kind: "app", app });
				}
				await use({ kind: "change", phase: "failed", problem: problemOf(why, name) });
				if (account) this.#noteLastingProblem(turnId, why, account);
			}
			return { notMade: why };
		}
		await use(
			outcome.refused === "uncertain"
				? {
						kind: "change",
						phase: "failed",
						problem: `${account?.app.name ?? "The app"} never said whether this went through`,
					}
				: null,
		);
		return this.#notRun(turnId, "app", outcome);
	}

	async #notRun(turnId: string, kind: ActionKind, outcome: NotRun): Promise<ToolOutcome> {
		if (outcome.refused === "uncertain") {
			const lost = outcome.action;
			const waits = lost.task === turnId ? "This waits" : "Your task waits";
			const until =
				lost.kind === "push"
					? "until Ditto finds it on GitHub, or the owner says whether to try again"
					: "for the owner to say whether to try again";
			await this.#annotate(turnId, (turn) =>
				waitingOnUncertain(turn, lost, Boolean(this.#workThread())),
			);
			return {
				text: `${lostAction(lost)}\n${waits} ${until}; you'll be told.`,
				pause: true,
			};
		}
		if (outcome.refused === "computer-busy") return this.#waitForComputer(turnId, outcome);
		if (outcome.refused === "not-again") {
			return {
				text: `${lostAction(outcome.action)}\nThe owner doesn't want it tried again, so it wasn't. Carry on without it.`,
				pause: false,
			};
		}
		if (outcome.refused === "needs-approval" || outcome.refused === "awaiting-approval") {
			const { approval } = outcome;
			await this.#annotate(turnId, (turn) => ({
				waitsForAnswers: alsoAwaiting(turn, approval.id),
				approvals: turn.approvals?.some((each) => each.id === approval.id)
					? turn.approvals
					: [...(turn.approvals ?? []), { id: approval.id, at: turn.reply.length }],
			}));
			this.#broadcast({ type: "approval", approval });
			return {
				text: `This needs the owner's approval, so it hasn't happened. ${this.#turn?.assignment ? "Your task waits" : "This waits"} for their answer; you'll be told it.`,
				pause: true,
			};
		}
		const why = NOT_RUN[kind][outcome.refused] ?? "It didn't happen.";
		const detail = "detail" in outcome ? outcome.detail : undefined;
		return { text: refusal(why, detail), pause: false };
	}

	async #readPages(turnId: string, job: ShellJob): Promise<void> {
		const origin = /AGENT_BROWSER_PAGE_CONTENT nonce=\S+ origin=(\S+)/.exec(job.output)?.[1];
		if (origin && URL.canParse(origin) && /^https?:$/.test(new URL(origin).protocol)) {
			await this.#read(turnId, { kind: "site", host: pageOf(origin) });
		}
		if (job.reached === null) await this.#read(turnId, { kind: "site", host: "the web" });
		const [host] = job.reached ?? [];
		await this.#read(turnId, host ? { kind: "site", host } : { kind: "computer" });
		if (job.privateCode) await this.#read(turnId, { kind: "app", app: job.privateCode });
	}

	#steeredSoFar(): TurnSteer[] {
		return [...this.ctx.storage.kv.list<Turn>({ prefix: "turn:" })]
			.map(([id, stored]) => (this.#turn && id === `turn:${this.#turn.id}` ? this.#turn : stored))
			.sort((a, b) => a.startedAt.localeCompare(b.startedAt))
			.flatMap(({ steered = [] }) => steered);
	}

	async #review(turnId: string, action: ActionOf<RuledKind>): Promise<Verdict> {
		const turn =
			this.#turn?.id === turnId ? this.#turn : await this.ctx.storage.get<Turn>(`turn:${turnId}`);
		if (!turn) return "ask";
		const opened = turn.result ?? turn.assignment;
		const thread = turn.thread;
		const bot = thread && thread.from !== "owner" ? thread.from : undefined;
		const owner = thread ? (thread.owner ?? NO_OWNER_WORDS) : ownersRequest(turn);
		try {
			const prompt = reviewPrompt({
				message: withSteers(
					opened ? jointAuthority(opened, turn.joined).message : owner,
					this.#workThread() ? this.#steeredSoFar() : turn.steered,
				),
				...(opened
					? {
							brief: {
								from: opened.from.name,
								text: [turn.message, ...(turn.joined ?? []).map(({ text }) => text)].join("\n\n"),
							},
						}
					: bot
						? { brief: { from: bot.name, text: turn.message } }
						: {}),
				...(turn.schedule && turn.schedule.asked !== turn.message && { noted: turn.message }),
				action,
				folder: `/work/${this.#botId}`,
				readFrom: turn.read && turn.read.kind !== "app" ? refOf(turn.read) : null,
				appsRead: turn.appsRead ?? [],
			});
			const answer = await this.#conversation.beside(
				{ system: REVIEWS[action.kind], prompt },
				AbortSignal.timeout(REVIEW_TIMEOUT_MS),
			);
			return readVerdict(answer) ?? "ask";
		} catch (error) {
			console.error("An action wasn't reviewed, so the owner is asked:", error);
			return "ask";
		}
	}

	#approvalBack({ accountId, approval }: ApprovalBack): Promise<LifecycleJobOutcome> {
		return this.#answerBack(accountId, approval.turn ?? approval.task, approval.id, (turn) =>
			approvalAnswer(turn, approval),
		);
	}

	#reconnectBack({ accountId, request }: ReconnectBack): Promise<LifecycleJobOutcome> {
		return this.#answerBack(accountId, request.turn, request.id, (turn) =>
			reconnectAnswer(turn, request),
		);
	}

	#uncertainBack({ accountId, answered: stored }: UncertainBack): Promise<LifecycleJobOutcome> {
		const answered = readAnswer(stored);
		return this.#answerBack(accountId, answered.turn, answered.id, (turn) =>
			uncertainAnswer(turn, answered),
		);
	}

	#commandBack({
		accountId,
		ended,
	}: {
		accountId: string;
		ended: EndedCommand;
	}): Promise<LifecycleJobOutcome> {
		return this.#answerBack(accountId, ended.turn, ended.id, (turn) => commandEnd(turn, ended));
	}

	#answerBack(
		accountId: string,
		turnId: string,
		id: string,
		noteFor: (turn: Turn) => string,
	): Promise<LifecycleJobOutcome> {
		const waits = (turn: Turn) => answersAwaited(turn).includes(id);
		return this.#carryOnPaused(accountId, turnId, {
			waits,
			ready: async (before) => {
				const site = before.waitsForSites && (await this.#answeredSite(before));
				const paused = this.#pausedNow(turnId, waits);
				if (!paused) return { outcome: undefined };
				const others = answersAwaited(paused).filter((each) => each !== id);
				if (others.length > 0 || (paused.waitsForSites && !site)) {
					const turn: Turn = {
						...paused,
						waitsForAnswers: others,
						answered: [...(paused.answered ?? []), noteFor(paused)],
					};
					this.ctx.storage.kv.put(`turn:${turnId}`, turn);
					this.#broadcast({ type: "turn", turn });
					return { outcome: undefined };
				}
				return (resumed, grant, signal, answered) => {
					const notes = [...answered, noteFor(resumed)];
					if (site) return this.#carryOnRun(accountId, site, resumed, grant, signal, notes);
					const note = carryingOn(resumed, notes.join("\n\n"));
					return this.#run(accountId, resumed, grant, signal, () => {}, note);
				};
			},
		});
	}

	async #answeredSite({ id, waitsForSites = [] }: Turn): Promise<BlockedSite | undefined> {
		return (await this.#siteRequests()).find(
			({ task, host, status }) =>
				task === id && waitsForSites.includes(host) && status !== "pending",
		);
	}

	#carryOn({ accountId, request: answered }: CarryOn): Promise<LifecycleJobOutcome> {
		return this.#carryOnPaused(accountId, answered.task, {
			waits: (turn) =>
				answersAwaited(turn).length === 0 &&
				(turn.waitsForSites?.includes(answered.host) ??
					turn.siteRequests?.some((each) => each.host === answered.host) === true),
			ready: async () => {
				try {
					const current = (await this.#siteRequests()).find(
						(each) => each.task === answered.task && each.host === answered.host,
					);
					if (!current || current.status === "pending") return { outcome: undefined };
					return (resumed, grant, signal, notes) =>
						this.#carryOnRun(accountId, current, resumed, grant, signal, notes);
				} catch (error) {
					console.error("An answered site request wasn't read again:", error);
					return { outcome: { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS } };
				}
			},
		});
	}

	#pausedNow(id: string, waits: Resumption["waits"]): Turn | null {
		const turn = this.ctx.storage.kv.get<Turn>(`turn:${id}`);
		return turn?.status === "paused" && !this.#isWithdrawn(id) && waits(turn) ? turn : null;
	}

	async #carryOnPaused(
		accountId: string,
		task: string,
		{ waits, ready }: Resumption,
	): Promise<LifecycleJobOutcome> {
		await this.#open();
		const busy = () => Boolean(this.#running || this.#draining || this.#reading);
		if (busy()) return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		if (await this.ctx.storage.get<string>("unfinished")) {
			return { rescheduleAt: Date.now() + CARRY_ON_FALLBACK_MS };
		}
		const before = this.#pausedNow(task, waits);
		if (!before) return undefined;
		const grant = await this.#grantWaiting(accountId, before.pair);
		if (!grant) return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		await this.#passHold("carry-on");
		const carry = await ready(before);
		if (typeof carry !== "function") return carry.outcome;
		if (busy()) return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
		const turn = this.#pausedNow(task, waits);
		if (!turn) return undefined;
		if ("refused" in grant && grant.refused === "no-model") {
			await this.#fail({ ...turn, problem: NO_MODEL[grant.gone?.what ?? "connection"] });
			return undefined;
		}
		if ("refused" in grant) {
			const recorded = await this.#registerWait(accountId, grant.pair);
			if (recorded === undefined) return { rescheduleAt: Date.now() + CARRY_ON_BUSY_MS };
			return recorded ? { rescheduleAt: Date.now() + CARRY_ON_FALLBACK_MS } : "yield";
		}
		const running: Running = { id: turn.id, controller: new AbortController() };
		this.#running = running;
		this.ctx.waitUntil(
			(async () => {
				try {
					await this.#yieldTidy();
					if (this.#isWithdrawn(turn.id)) return;
					const { endedAt: _, ...rest } = withoutWaits(turn);
					const resumed: Turn = { ...rest, status: "running" };
					await this.#begin(resumed);
					await carry(resumed, grant, running.controller.signal, turn.answered ?? []);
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

	#takeRaised(turn: Turn): boolean {
		const raised = this.#raised;
		if (raised?.turnId !== turn.id || raised.requests.length === 0) return false;
		this.#raised = null;
		const at = turn.reply.length;
		const byHost = new Map((turn.siteRequests ?? []).map((request) => [request.host, request]));
		for (const { host, url } of raised.requests) {
			byHost.delete(host);
			byHost.set(host, { host, url, at });
		}
		turn.siteRequests = [...byHost.values()];
		turn.waitsForSites = raised.requests.map(({ host }) => host);
		return true;
	}

	#carryOnSoon(): void {
		if (this.#running || this.#draining || this.#reading) return;
		const jobs = this.#lifecycle.jobs;
		const now = Date.now();
		for (const job of jobs.list()) {
			const carries = CARRIES_ON.has(job.fn);
			if (!carries || job.time <= now) continue;
			this.ctx.waitUntil(
				jobs.reschedule(job.id, now).catch((error: unknown) => {
					console.error("A paused turn's carry-on wasn't made due:", error);
				}),
			);
		}
	}

	async #carryOnRun(
		accountId: string,
		request: BlockedSite,
		resumed: Turn,
		grant: Granted,
		signal: AbortSignal,
		answered: string[],
	): Promise<void> {
		this.#turn = resumed;
		const task = aboutTask(resumed, request.host);
		let note = `${task}\n\n${notNow(request.host)}`;
		if (request.status === "allowed" && !request.url) {
			note = `${task}\n\nThe owner allowed ${allowedBy(request)}. Nothing was opened yet, because the request didn't show them the address. Call open_page again for the page you need, then carry on with the task.`;
		} else if (request.status === "allowed" && request.url) {
			const reopened = await this.#openPage(resumed.id, request.url);
			if (reopened.pause && !this.#isWithdrawn(resumed.id)) {
				this.#takeRaised(resumed);
				Object.assign(resumed, {
					status: "paused",
					endedAt: new Date().toISOString(),
					...(answered.length > 0 && { answered }),
				});
				await this.ctx.storage.put(`turn:${resumed.id}`, resumed);
				this.#notLive(resumed.id);
				this.#broadcast({ type: "turn", turn: resumed });
				this.#turn = null;
				return;
			}
			note = `${task}\n\nThe owner allowed ${allowedBy(request)}. ${reopened.text} Carry on with the task.`;
		}
		await this.#run(
			accountId,
			resumed,
			grant,
			signal,
			() => {},
			carryingOn(resumed, [...answered, note].join("\n\n")),
		);
	}

	async #fail(turn: Turn): Promise<Turn> {
		const endedAt = new Date().toISOString();
		const ended: Turn = this.#isStopping(turn.id)
			? { ...withoutWaits(turn), status: "stopped", endedAt }
			: { ...turn, status: "failed", endedAt };
		await this.#ending(ended, () => {
			if (this.#isWithdrawn(turn.id)) ended.status = "stopped";
			return this.ctx.storage.put(`turn:${ended.id}`, ended);
		});
		this.#broadcast({ type: "turn", turn: ended });
		return ended;
	}

	async #endWithoutModel(
		waiting: Turn,
		endedAt: string,
		gone: keyof typeof NO_MODEL = "connection",
	): Promise<void> {
		const { interruption: _, ...turn } = waiting;
		const ended: Turn = { ...turn, status: "failed", problem: NO_MODEL[gone], endedAt };
		const { kv } = this.ctx.storage;
		const { logged = 0 } = turn;
		const wrote = ended.reply.length > logged;
		await this.#ending(ended, async () => {
			if (wrote) await this.#tellWroteLater(ended);
			if (this.#isWithdrawn(turn.id)) ended.status = "stopped";
			ended.logged = ended.reply.length;
			this.ctx.storage.transactionSync(() => {
				if (wrote) this.#log.append(botReply(ended, logged));
				kv.put(`turn:${turn.id}`, ended);
				if (kv.get("unfinished") === turn.id) kv.delete("unfinished");
			});
		});
		this.#broadcast({ type: "turn", turn: ended });
		if (wrote) await this.#tellWroteNow(ended);
	}

	async #failWaitingRuns(missing: NoModel): Promise<void> {
		if (!this.#waitingRuns().length) return;
		await this.#settleSchedulesAt(Date.now() + CARRY_ON_BUSY_MS);
		const at = new Date().toISOString();
		const failed = this.ctx.storage.transactionSync(() => {
			const turns = this.#inbox().flatMap((each): Turn[] =>
				"run" in each
					? [
							{
								id: each.run.id,
								pair: missing.gone?.pair ?? NO_PAIR,
								...openingOf(each),
								reply: "",
								status: "failed",
								problem: whyNoRun(missing),
								startedAt: at,
								endedAt: at,
							},
						]
					: [],
			);
			this.#keepInInbox((each) => !("run" in each));
			for (const turn of turns) {
				this.ctx.storage.kv.put(`turn:${turn.id}`, turn);
				this.#log.append(openingMessage(turn));
			}
			return turns;
		});
		for (const turn of failed) this.#broadcast({ type: "turn", turn });
		await this.#settleSchedulesAt(Date.now());
	}

	#waitForAnotherModel(unfinished: Turn): void {
		if (unfinished.status === "interrupted" && unfinished.interruption) return;
		const turn: Turn = {
			...unfinished,
			status: "interrupted",
			interruption: "Unavailable",
			endedAt: new Date().toISOString(),
		};
		this.ctx.storage.kv.put(`turn:${turn.id}`, turn);
		this.#notLive(turn.id);
		this.#broadcast({ type: "turn", turn });
	}

	async #endAlreadyStuck(): Promise<void> {
		const { kv } = this.ctx.storage;
		if (kv.get(ENDED_ALREADY_STUCK)) return;
		try {
			const unfinished = kv.get<string>("unfinished");
			const stuck: Turn[] = [];
			for (const [, turn] of kv.list<Turn>({ prefix: "turn:" })) {
				if (turn.status === "interrupted" && turn.id !== unfinished) stuck.push(turn);
			}
			for (const turn of stuck) {
				await this.#endWithoutModel(turn, turn.endedAt ?? turn.startedAt);
			}
			kv.put(ENDED_ALREADY_STUCK, true);
		} catch (error) {
			console.error("Replies stuck on a removed connection weren't ended:", error);
		}
	}

	#open(): Promise<void> {
		this.#opened ??= this.#conversation
			.open()
			.then(() => this.#settle())
			.then(() => this.#endAlreadyStuck())
			.catch((error: unknown) => {
				this.#opened = null;
				throw error;
			});
		return this.#opened;
	}

	async #takeEarlierOffer(
		turn: Turn,
		writtenAt: string,
	): Promise<{ [BOT_OFFER_BEFORE_WORK_THREADS]?: null }> {
		const offer = await this.ctx.storage.get<EarlierBotOffer | null>(BOT_OFFER_BEFORE_WORK_THREADS);
		if (!offer || writtenAt <= offer.at) return {};
		turn.answers = { request: offer.request, offered: offer.offered };
		return { [BOT_OFFER_BEFORE_WORK_THREADS]: null };
	}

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

	#notLive(id: string): void {
		this.ctx.storage.sql.exec("DELETE FROM ditto_live_turns WHERE turn_id = ?", id);
		this.ctx.storage.kv.delete(STOPPING + id);
	}

	#isStopping(id: string): boolean {
		return this.ctx.storage.kv.get(STOPPING + id) === true;
	}

	async #settle(): Promise<void> {
		await this.#unsteer();
		const live = this.ctx.storage.sql
			.exec<{ turn_id: string }>("SELECT turn_id FROM ditto_live_turns")
			.toArray();
		if (live.length === 0) return;
		const unfinished = await this.ctx.storage.get<string>("unfinished");
		for (const { turn_id: id } of live) {
			const turn = await this.ctx.storage.get<Turn>(`turn:${id}`);
			const isStopping = this.#isStopping(id);
			if (isStopping && id === unfinished) await this.ctx.storage.delete("unfinished");
			if (turn?.status === "running" && !isStopping && answersAwaited(turn).length > 0) {
				await this.#pauseCutOff(turn, unfinished);
			} else if (turn?.status === "running" && !isStopping && id === unfinished) {
				const waiting: Turn = { ...turn, status: "interrupted" };
				await this.ctx.storage.put(`turn:${id}`, waiting);
				this.#broadcast({ type: "turn", turn: waiting });
			} else if (turn?.status === "running") {
				const { logged = 0 } = turn;
				const wrote = turn.reply.length > logged;
				if (wrote) {
					await this.#tellWroteLater(turn);
					const endedAt = new Date().toISOString();
					this.#log.append(botReply({ ...turn, endedAt }, logged));
				}
				const ended = await this.#fail(turn);
				if (wrote) await this.#tellWroteNow(ended);
				await this.#conversation.keepCutOff(id, ended.reply).catch((error: unknown) => {
					console.error("A cut-off reply wasn't kept for the model:", error);
				});
			}
			this.#notLive(id);
			this.#giveBackScreen(id);
		}
	}

	async #pauseCutOff(turn: Turn, unfinished: string | undefined): Promise<void> {
		const paused: Turn = { ...turn, status: "paused", endedAt: new Date().toISOString() };
		const wrote = paused.reply.length > (paused.logged ?? 0);
		if (wrote) {
			await this.#tellWroteLater(paused);
			this.#log.append(botReply(paused, paused.logged ?? 0));
			paused.logged = paused.reply.length;
		}
		await this.ctx.storage.put(`turn:${turn.id}`, paused);
		if (turn.id === unfinished) await this.ctx.storage.delete("unfinished");
		this.#broadcast({ type: "turn", turn: paused });
		if (wrote) await this.#tellWroteNow(paused);
	}

	async #asksAfterCutOff(turn: Turn): Promise<boolean> {
		const lost = await this.#workspace()
			.then(async (workspace): Promise<SentAction | null> => {
				return workspace ? await workspace.uncertainIn(this.#botId, turn.id) : null;
			})
			.catch((error: unknown) => {
				console.error("What a cut-off turn had sent wasn't read:", error);
				return null;
			});
		if (!lost) return false;
		await this.#conversation.keepCutOff(turn.id, turn.reply).catch((error: unknown) => {
			console.error("A cut-off reply wasn't kept for the model:", error);
		});
		await this.#pauseCutOff(
			{ ...turn, ...waitingOnUncertain(turn, lost, Boolean(this.#workThread())) },
			turn.id,
		);
		return true;
	}

	async #grant(accountId: string, pair: Pair | null, waitingBot?: string): Promise<Grant> {
		this.#failIfAsked("grants");
		await this.#passHold("grant");
		try {
			return await this.#credentials(accountId).grant(pair, waitingBot);
		} catch {
			return this.#credentials(accountId).grant(pair, waitingBot);
		}
	}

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

	async #pairToBeginOn(): Promise<Pair | null | undefined> {
		if (!this.#workThread()) return (await this.ctx.storage.get<Pair>("override")) ?? null;
		try {
			return await this.override();
		} catch (error) {
			console.error("A work thread's bot didn't say which model to use:", error);
			return undefined;
		}
	}

	async #recordMet(accountId: string, turnId: string): Promise<Fault | null | undefined> {
		const met = await this.ctx.storage.get<UnrecordedFault>("unrecorded");
		if (met?.turnId !== turnId) return null;
		const recorded = await this.#registerWait(accountId, met.pair, met);
		if (recorded !== undefined) await this.ctx.storage.delete("unrecorded");
		return recorded;
	}

	async #registerWait(
		accountId: string,
		pair: Pair,
		met?: MetFault,
	): Promise<Fault | null | undefined> {
		try {
			return await this.#credentials(accountId).recordFault(this.#botId, pair, met);
		} catch (error) {
			console.error("Credentials may not wake this bot once its connection answers:", error);
			return undefined;
		}
	}

	async #waiting(): Promise<boolean> {
		const unfinished = await this.ctx.storage.get<string>("unfinished");
		return unfinished !== undefined || (await this.#nextTurns()).length > 0;
	}

	async #nextTurns(): Promise<Queued[]> {
		if (this.#workThread()) return [];
		return (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
	}

	async tellWorkThread(
		workThread: WorkThreadIdentity,
		message: string,
		key?: string,
	): Promise<string> {
		await this.#open();
		this.#becomeWorkThread(workThread);
		const queued: Queued = {
			id: crypto.randomUUID(),
			message,
			queuedAt: new Date().toISOString(),
			...(key ? { key } : {}),
		};
		await this.#inQueue(async () => {
			const queue = this.ctx.storage.kv.get<Queued[]>("queue") ?? [];
			this.ctx.storage.kv.put("queue", [...queue, queued]);
		});
		this.#broadcast({ type: "queued", queued, key });
		await this.steer(queued.id);
		return queued.id;
	}

	async #enqueue(
		accountId: string,
		message: string,
		{ key, takes, zone }: Sending,
		first = false,
	): Promise<{ queued: string }> {
		const queued: Queued = {
			id: crypto.randomUUID(),
			message,
			queuedAt: new Date().toISOString(),
			...(key ? { key } : {}),
			...(zone ? { zone } : {}),
		};
		const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
		const taking = await this.#taking(takes);
		const sent = this.#sentAlready(message, takes, taking, queued.id);
		if (sent) return { queued: sent };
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

	async #drain(accountId: string): Promise<void> {
		await this.#open();
		for (;;) {
			const unfinishedId = await this.ctx.storage.get<string>("unfinished");
			const unfinished = unfinishedId
				? await this.ctx.storage.get<Turn>(`turn:${unfinishedId}`)
				: undefined;
			const next = unfinished ? undefined : (await this.#nextTurns())[0];
			const received = unfinished || next ? undefined : this.#inbox()[0];
			if (!unfinished && !next && !received) return;
			if (unfinished && this.#isWithdrawn(unfinished.id)) {
				await this.#stopWaiting(unfinished);
				continue;
			}
			if (unfinished && (await this.#asksAfterCutOff(unfinished))) continue;
			if (unfinished && (await this.#recordMet(accountId, unfinished.id)) === undefined) {
				return this.#inboxLater(accountId);
			}

			const pair = unfinished?.pair ?? (await this.#pairToBeginOn());
			if (pair === undefined) return this.#inboxLater(accountId);
			const waitsForAnother = unfinished?.pair.connectionId === INCLUDED;
			const waitingBot = unfinished && !waitsForAnother ? undefined : this.#botId;
			const grant = await this.#grantWaiting(accountId, pair, waitingBot);
			if (!grant) return this.#inboxLater(accountId);
			const showsTheLimit =
				next && "refused" in grant && grant.refused === "interrupted" && grant.fault.spendingLimit;
			if ("refused" in grant && !showsTheLimit) {
				if (grant.refused === "interrupted") {
					const recorded = await this.#registerWait(accountId, grant.pair);
					if (recorded === null) continue;
					if (recorded === undefined) await this.#inboxLater(accountId);
					return;
				}
				if (unfinished) {
					if (this.#isWithdrawn(unfinished.id)) continue;
					if (unfinished.status === "interrupted" || unfinished.status === "running") {
						const isScheduled = unfinished.schedule ?? unfinished.reportsOnSchedule;
						if (waitsForAnother && !isScheduled) return this.#waitForAnotherModel(unfinished);
						await this.#endWithoutModel(unfinished, new Date().toISOString(), grant.gone?.what);
					} else await this.ctx.storage.delete("unfinished");
					continue;
				}
				return this.#failWaitingRuns(grant);
			}
			const begins = unfinished?.id ?? (received && receivedId(received));
			if (begins && this.#isWithdrawn(begins)) continue;
			let turn: Turn;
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
					...(next.zone ? { zone: next.zone } : {}),
				};
				begin = async () => {
					const answered = await this.#takeEarlierOffer(turn, saidOf(next).at);
					const queue = (await this.ctx.storage.get<Queued[]>("queue")) ?? [];
					await this.#begin(
						turn,
						{
							...answered,
							unfinished: turn.id,
							queue: queue.filter((queued) => queued.id !== next.id),
						},
						{ said: saidOf(next) },
					);
					await this.#reached(next);
				};
			} else if (received) {
				if ((await this.#nextTurns()).length) continue;
				const id = receivedId(received);
				if ("thread" in received) {
					const live = await this.#askThread("threadPostLive", id);
					if (live === undefined) return this.#inboxLater(accountId);
					if (!live) {
						this.#keepInInbox((each) => receivedId(each) !== id);
						continue;
					}
					if ((await this.#nextTurns()).length) continue;
				}
				if ("thread" in received) await this.#passHold("thread-start");
				if (!this.#inbox().some((each) => receivedId(each) === id)) {
					if ("thread" in received) await this.#release(id);
					continue;
				}
				if ("thread" in received) {
					const started = await this.#askThread("threadPostStarted", id);
					if (started === undefined) return this.#inboxLater(accountId);
					if (!started) {
						this.#keepInInbox((each) => receivedId(each) !== id);
						continue;
					}
					if ((await this.#nextTurns()).length) continue;
				}
				const inbox = this.#inbox();
				if (!inbox.some((each) => receivedId(each) === id)) continue;
				if ("thread" in received && received.thread.catchUpFor) {
					await this.#catchUp(
						received.thread,
						grant.pair,
						inbox.filter((each) => receivedId(each) !== id),
					);
					continue;
				}
				const together = reportedTogetherWith(received, inbox);
				const joined = together.map((each) => each.id);
				if ("result" in received && received.result.workThread) {
					if (!(await this.#tellReadsTogether(id, joined))) return this.#inboxLater(accountId);
					if ((await this.#nextTurns()).length) continue;
				}
				const taken = [id, ...joined];
				const left = this.#inbox();
				if (!taken.every((each) => left.some((one) => receivedId(one) === each))) continue;
				turn = {
					id,
					pair: grant.pair,
					...openingOf(left.find((each) => receivedId(each) === id) ?? received, together),
					...this.#reportsOnSchedule(received, together),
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
						inbox: this.#inbox().filter((each) => !taken.includes(receivedId(each))),
						...Object.fromEntries(together.map((each) => [JOINED + each.id, id])),
					});
					this.#log.append(openingMessage(turn));
				};
			} else return;

			const running: Running = {
				id: turn.id,
				controller: new AbortController(),
				...(turn.key ? { key: turn.key } : {}),
			};
			this.#running = running;
			try {
				await begin();
				await this.#yieldTidy();
				const { signal } = running.controller;
				const status =
					"refused" in grant
						? await this.#finishAtLimit(accountId, turn, signal, () => {}, grant.fault)
						: await this.#run(accountId, turn, grant, signal, () => {});
				if (status === "interrupted") return;
			} finally {
				await this.#unclaim(running);
			}
		}
	}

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

	#transport(accountId: string, grant: Granted): Transport {
		if ("included" in grant) {
			const through = this.#credentials(accountId);
			const fetch: Transport["fetch"] = (_url, init) => {
				const askId = crypto.randomUUID();
				return answerOrAbort(
					() =>
						through.included(
							typeof init?.body === "string" ? init.body : "",
							askId,
							new Headers(init?.headers).get("x-session-affinity") ?? undefined,
						),
					init?.signal,
					() =>
						this.ctx.waitUntil(
							through
								.stopIncluded(askId)
								.catch((error: unknown) =>
									console.error("An included request ends once it falls silent:", error),
								),
						),
				);
			};
			if (grant.included === "workers-ai") {
				return { provider: "cloudflare-workers-ai", model: grant.pair.model, fetch };
			}
			const { url, model } = grant.included;
			return {
				provider: "connection",
				model: model.id,
				credential: { type: "api_key", key: KEY_STAYS_WITH_CREDENTIALS },
				fetch,
				offered: {
					...completionsModel({ kind: "custom", url }, model),
					maxTokens: model.maxTokens,
				},
			};
		}
		return {
			provider: grant.kind === "opencode" ? "opencode" : "connection",
			model: grant.model.id,
			credential: { type: "api_key", key: grant.key },
			fetch: fetchForTurn(this.env, grant, grant.model),
			offered: providerModel(grant, grant.model),
		};
	}

	async #run(
		accountId: string,
		turn: Turn,
		grant: Granted,
		signal: AbortSignal,
		emit: (event: TurnEvent) => void,
		note?: string,
	): Promise<Ended> {
		const from = turn.logged ?? (note === undefined ? 0 : turn.reply.length);
		const base = turn.reply.length;
		let status: Ended;
		let fault: Fault | null = null;
		const seen: { answer: Response | "unreachable" | null } = { answer: null };
		const faultFrom = (error?: string) => {
			const found = faultOf(seen.answer, error);
			return "included" in grant ? onOperatorsAccount(found) : found;
		};
		const nudged = () => signal.reason === CUT_OFF || signal.reason === GIVEN_UP;
		this.#turn = turn;
		this.#accountId = accountId;
		this.#recalled.clear();
		if (!this.#workThread()) {
			this.#team = await this.#orders.team().catch((error: unknown) => {
				console.error("The team wasn't read:", error);
				return this.#team;
			});
		}
		try {
			const transport = this.#transport(accountId, grant);
			await this.#readApps(turn);
			const observed: typeof fetch = async (input, init) => {
				this.#movedAt = Date.now();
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
			const outcome: Outcome =
				this.#isWithdrawn(turn.id) || signal.aborted
					? { ended: "stopped" }
					: await this.#conversation.run(
							note === undefined
								? { id: turn.id, message: openingPrompt(turn), reply: turn.reply }
								: {
										id: turn.id,
										message: note,
										reply: "",
										operation: crypto.randomUUID(),
										hasRead: hasReadBesidesBots(turn),
									},
							{ ...transport, fetch: observed },
							signal,
							({ text, lastPartFrom }) => {
								const at = turn.reply.length;
								const before = turn.reply;
								this.#movedAt = Date.now();
								turn.reply = before.slice(0, base) + text;
								const isLonger = turn.reply.startsWith(before);
								if (!isLonger) movePlacesBack(turn, base + lastPartFrom);
								void this.ctx.storage.put(`turn:${turn.id}`, turn).catch(() => {});
								const added = isLonger ? turn.reply.slice(at) : text.slice(lastPartFrom);
								emit({ type: "delta", text: added });
								this.#broadcast(
									isLonger
										? { type: "delta", turnId: turn.id, at, text: added }
										: { type: "turn", turn },
								);
							},
							(id, at) => this.#steered(turn, id, base + at),
							() => this.#placeSteers(turn),
							(step, aside) =>
								this.#shows(turn, workOf(step), aside === undefined ? undefined : base + aside),
						);
			if (outcome.ended === "failed" && !signal.aborted) fault = faultFrom(outcome.error);
			if (grant.isRecovering && !["failed", "stopped"].includes(outcome.ended)) {
				this.#tellAnswered(accountId, grant.pair);
			}
			const problem =
				this.#problemWith(turn, outcome) ??
				(!fault && isRefusal(outcome, seen.answer) ? TURN_REFUSED : undefined);
			if (problem && !signal.aborted) turn.problem = problem;
			const failed = outcome.ended === "failed" ? outcome.error : (turn.problem ?? null);
			status =
				outcome.ended === "stopped" || (signal.aborted && !(nudged() && outcome.ended !== "failed"))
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
		if (status === "stopped" && signal.reason === CUT_OFF) status = "interrupted";
		if (status === "stopped" && signal.reason === GIVEN_UP) status = "failed";
		const keyId = "keyId" in grant ? grant.keyId : undefined;
		return this.#finish(accountId, turn, status, emit, from, fault, keyId);
	}

	#tellAnswered(accountId: string, pair: Pair): void {
		this.ctx.waitUntil(
			this.#credentials(accountId)
				.turnAnswered(pair)
				.catch((error: unknown) =>
					console.error("A connection's next fault may be checked less often at first:", error),
				),
		);
	}

	async #finishAtLimit(
		accountId: string,
		turn: Turn,
		signal: AbortSignal,
		emit: (event: TurnEvent) => void,
		limit: Fault | null,
	): Promise<Ended> {
		await this.#passHold("at-limit");
		return signal.aborted
			? this.#finish(accountId, turn, "stopped", emit, 0, null)
			: this.#finish(accountId, turn, "interrupted", emit, 0, limit);
	}

	async #finish(
		accountId: string,
		turn: Turn,
		status: Ended,
		emit: (event: TurnEvent) => void,
		from: number,
		fault: Fault | null,
		keyId?: string,
	): Promise<Ended> {
		await this.#passHold("finish");
		if (this.#running?.id === turn.id) this.#running.ending = true;
		delete turn.work;
		delete turn.aside;
		await this.#unsteer(turn);
		if (this.#isWithdrawn(turn.id)) {
			status = "stopped";
			fault = null;
		}
		if (fault) turn.interruption = fault.state;
		if (this.#takeRaised(turn) && status === "completed") status = "paused";
		if (answersAwaited(turn).length > 0) {
			if (status === "completed") status = "paused";
			if (status !== "paused") {
				if (status === "stopped" && turn.waitsForCommands) {
					await this.#upkeep(this.#stopAwaitedLater(turn.id));
				}
				if (status === "interrupted" && turn.waitsForCommands) {
					turn.waitsForAnswers = turn.waitsForCommands;
				} else {
					delete turn.waitsForAnswers;
					delete turn.waitsForCommands;
				}
			}
		}
		if (["stopped", "failed"].includes(status) && turn.apps) turn.apps = turn.apps.map(cutShort);
		const endedAt = new Date().toISOString();
		const repeated = this.#recalledIn(turn.reply.slice(from)).map(({ id }) => id);
		if (repeated.length > 0) {
			turn.repeatsRecalled = true;
			await this.#quoted(repeated);
		}
		const wrote = status !== "interrupted" && turn.reply.length > from;
		if (wrote) await this.#tellWroteLater(turn);
		Object.assign(turn, { status, endedAt });
		if (this.#turn === turn) this.#turn = null;
		if (wrote) {
			this.#log.append(botReply(turn, from));
			turn.logged = turn.reply.length;
		}
		const keep = () => this.ctx.storage.put(`turn:${turn.id}`, turn);
		const waits = status === "interrupted" || status === "paused";
		await this.#settleInstructions(turn, waits);
		await (waits ? keep() : this.#ending(turn, keep));
		this.#notLive(turn.id);
		if (fault) {
			const met: UnrecordedFault = { turnId: turn.id, pair: turn.pair, fault, at: endedAt, keyId };
			await this.ctx.storage.put({ unfinished: turn.id, unrecorded: met });
			if (!(await this.#recordMet(accountId, turn.id))) await this.#inboxLater(accountId);
		} else if (status === "interrupted") {
			await this.ctx.storage.put("unfinished", turn.id);
		} else {
			if ((await this.ctx.storage.get<string>("unfinished")) === turn.id) {
				await this.ctx.storage.delete("unfinished");
			}
		}
		this.#giveBackScreen(turn.id);
		emit({ type: "end", status });
		this.#broadcast({ type: "turn", turn });
		if (wrote) await this.#tellWroteNow(turn);
		await this.#idleFromNow(accountId);
		return status;
	}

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

	async #yieldTidy(): Promise<void> {
		const tidying = this.#tidying;
		if (!tidying) return;
		tidying.controller.abort();
		await tidying.done;
	}

	async #tidy(accountId: string): Promise<LifecycleJobOutcome> {
		const busy = () => Boolean(this.#running || this.#draining || this.#tidying || this.#reading);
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
			const grant = await this.#credentials(accountId).idleGrant(override);
			if (controller.signal.aborted) return undefined;
			if ("refused" in grant) {
				return grant.refused === "off" ? undefined : { rescheduleAt: Date.now() + IDLE_AFTER_MS };
			}
			const answer = await this.#conversation.ask(
				this.#transport(accountId, grant),
				tidyRequest(facts, new Date().toISOString().slice(0, 10)),
				AbortSignal.any([controller.signal, AbortSignal.timeout(TIDY_TIMEOUT_MS)]),
			);
			const plan = tidyPlan(answer, facts);
			if (!plan) {
				console.error("An idle tidy-up's answer wasn't one:", answer.slice(0, 500));
				return undefined;
			}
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
