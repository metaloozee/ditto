import type { Rpc } from "@cloudflare/workers-types";

import type { AppSource } from "./app-rpc.ts";
import type { Fault } from "./credentials-rpc.ts";
import type { AppUse, ShownApp } from "./lib/apps.ts";
import type { Pair } from "./lib/model-access.ts";
import type { OpenedPullRequest, WorkflowPush } from "./lib/pushes.ts";
import type { BotTestRpc } from "./lib/test-stage.ts";
import type {
	ActionApproval,
	AnsweredAction,
	EndedCommand,
	Assignment,
	BlockedSite,
	InstructionDelivery,
	Member,
	ReadSiteList,
	ReconnectRequest,
	ReturnedResult,
	TaskView,
	WorkThreadView,
	ThreadDelivery,
	ThreadRef,
	TurnStanding,
	WorkThreadIdentity,
} from "./workspace-rpc.ts";

export type TurnStatus = "running" | "completed" | "stopped" | "failed" | "interrupted" | "paused";

export interface TurnApproval {
	id: string;
	at: number;
}

export interface TurnSteer {
	id: string;
	message: string;
	at: number;
}

export type TurnWork = "thinking" | "apps" | "web" | "computer" | "memory";

export interface TurnPublication {
	name: string;
	bytes: number;
	link: string;
}

export interface TurnSiteRequest {
	host: string;
	url: string;
	at: number;
}

export type JoinedResult = Omit<ReturnedResult, "within" | "appsRead">;

export interface TurnSchedule {
	id: string;
	due: string;
	zone: string;
	what: string;
	asked: string;
	timeTheySet?: string;
	rule?: string;
	startedNow?: true;
	saysItPaused?: true;
}

export const WEEKDAYS = [
	"monday",
	"tuesday",
	"wednesday",
	"thursday",
	"friday",
	"saturday",
	"sunday",
] as const;

export type Weekday = (typeof WEEKDAYS)[number];

export type RepeatingRule = { times: string[] } & (
	| { every: "day" }
	| { every: "week"; weekdays: Weekday[] }
	| { every: "month"; monthDays: number[] }
);

export type ScheduleTime = { kind: "once"; at: string } | { kind: "repeats"; rule: RepeatingRule };

export type StillGoing = "queued" | "running" | "owner" | "model" | "handed-on";

export interface RunEnd {
	outcome: "completed" | "failed" | "stopped";
	problem?: string;
}

export interface LastRun extends Partial<RunEnd> {
	turn: string;
	due: string;
	startedNow?: true;
	skipped?: { due: string; because: StillGoing; times: number };
}

export type SchedulePause = { at: string } & (
	| { by: "owner" }
	| { by: "failures"; problem?: string }
);

interface DrawnFrom {
	read?: Untrusted;
	appsRead?: string[];
}

export interface Schedule extends DrawnFrom {
	id: string;
	operation: string;
	what: string;
	asked: string;
	timeTheySet?: string;
	zone: string;
	when: ScheduleTime;
	next: string | null;
	lastPlanned?: string;
	last?: LastRun;
	failures?: number;
	paused?: SchedulePause;
	createdAt: string;
}

export interface ScheduleView extends Pick<
	Schedule,
	| "id"
	| "what"
	| "asked"
	| "zone"
	| "when"
	| "next"
	| "lastPlanned"
	| "last"
	| "paused"
	| "createdAt"
> {
	rule?: string;
	going: boolean;
	waits?: true;
}

export interface ScheduleEdit {
	what: string;
	zone: string;
	when: ScheduleTime;
}

export type EditRefusal = "words" | "zone" | "time" | "rule" | "often" | "passed" | "over";

export type ScheduleChange<Refusal extends string = "over" | "passed"> =
	| { changed: ScheduleView }
	| { refused: Refusal };

export interface ScheduledRun extends DrawnFrom {
	id: string;
	schedule: string;
	what: string;
	asked: string;
	timeTheySet?: string;
	zone: string;
	due: string;
	rule?: string;
	startedNow?: true;
}

export interface Turn {
	id: string;
	pair: Pair;
	message: string;
	zone?: string;
	schedule?: TurnSchedule;
	reportsOnSchedule?: TurnSchedule;
	answers?: { request: string; offered: string };
	assignment?: Omit<Assignment, "id" | "brief" | "appsRead">;
	result?: Omit<ReturnedResult, "id" | "text" | "within" | "appsRead">;
	joined?: JoinedResult[];
	instructed?: TurnSteer[];
	thread?: ThreadRef &
		Pick<ThreadDelivery, "from" | "earlier" | "owner" | "catchUpFor" | "caughtUp">;
	proposed?: string;
	reply: string;
	status: TurnStatus;
	interruption?: Fault["state"];
	siteRequests?: TurnSiteRequest[];
	waitsForSites?: string[];
	waitsForAnswers?: string[];
	waitsForCommands?: string[];
	answered?: string[];
	approvals?: TurnApproval[];
	uncertain?: TurnApproval[];
	reconnects?: TurnApproval[];
	steered?: TurnSteer[];
	publications?: TurnPublication[];
	refusedPushes?: (WorkflowPush & { at: number })[];
	pullRequests?: OpenedPullRequest[];
	read?: Untrusted;
	appsRead?: string[];
	appSources?: AppSource[];
	repeatsRecalled?: boolean;
	apps?: TurnAppUse[];
	missingApp?: { app: ShownApp; accounts: number };
	work?: TurnWork;
	aside?: number;
	problem?: string;
	logged?: number;
	startedAt: string;
	endedAt?: string;
	key?: string;
	shares?: TurnShare[];
	shared?: TurnShare;
	followed?: Followed[];
}

export const isStartedByOwner = ({
	assignment,
	result,
	thread,
	schedule,
}: Pick<Turn, "assignment" | "result" | "thread" | "schedule">): boolean =>
	!assignment && !result && !schedule && (!thread || thread.from === "owner");

export const awaitsCommand = ({
	waitsForAnswers = [],
	waitsForCommands = [],
}: Pick<Turn, "waitsForAnswers" | "waitsForCommands">): boolean =>
	waitsForCommands.some((id) => waitsForAnswers.includes(id));

export const staysInItsThread = (
	turn: Pick<
		Turn,
		| "thread"
		| "siteRequests"
		| "approvals"
		| "uncertain"
		| "reconnects"
		| "publications"
		| "missingApp"
		| "interruption"
	>,
): boolean =>
	Boolean(turn.thread) &&
	![
		turn.siteRequests?.length,
		turn.approvals?.length,
		turn.uncertain?.length,
		turn.reconnects?.length,
		turn.publications?.length,
		turn.missingApp,
		turn.interruption,
	].some(Boolean);

export interface TurnAppUse extends Omit<AppUse, "kind" | "steps"> {
	connection: string;
	kind?: AppUse["kind"];
	steps: string[];
}

export interface TurnShare {
	factId: string;
	text: string;
	from?: string;
	returned?: string;
}

export const subjectOf = (turn: Pick<Turn, "result" | "assignment" | "message">) =>
	(turn.result ?? turn.assignment)?.title ?? turn.message;

export const sharesOf = (turn: Pick<Turn, "shares" | "shared">): TurnShare[] =>
	turn.shares ?? (turn.shared ? [turn.shared] : []);

export interface Followed {
	text: string;
	how: string;
}

export interface Queued {
	id: string;
	message: string;
	queuedAt: string;
	key?: string;
	zone?: string;
	steering?: string;
	placedAs?: string;
}

export interface Pending {
	turns: Turn[];
	unfinished: string | null;
	queue: Queued[];
}

export interface History {
	turns: Turn[];
	earlier: number | null;
	botWroteAt?: number;
}

export interface LoggedMessage {
	id: string;
	turnId: string;
	speaker: "owner" | "requester" | "member" | "schedule" | "bot";
	text: string;
	at: string;
}

export interface FoundMessage extends LoggedMessage {
	position: number;
}

export interface Found {
	messages: FoundMessage[];
}

export interface TranscriptMessage {
	role: "user" | "assistant";
	text: string;
}

export const searched = (query: string) => query.trim().replace(/^["“”](.+)["“”]$/u, "$1");

export const FACT_LIMIT = 40;

export const FACT_LENGTH = 400;

export const SUBJECT_LENGTH = 200;

export const MESSAGE_LENGTH = 32_000;

export type Untrusted =
	| { kind: "computer" }
	| { kind: "site"; host: string }
	| { kind: "email"; from: string }
	| { kind: "app"; app: string }
	| { kind: "bot"; bot: string };

const FROM_SCHEDULED_WORK = "scheduled";

export const scheduledIn = (ref: string) =>
	ref === FROM_SCHEDULED_WORK ? { scheduled: true as const } : {};

export function refOf(source: Untrusted | { kind: "message"; scheduled?: true }): string {
	switch (source.kind) {
		case "computer":
			return "the shared computer";
		case "site":
			return source.host;
		case "email":
			return source.from;
		case "app":
			return source.app;
		case "bot":
			return source.bot;
		case "message":
			return source.scheduled ? FROM_SCHEDULED_WORK : "";
	}
}

export type FactSource = (
	| { kind: "message"; turnId: string; scheduled?: true }
	| (Untrusted & { turnId?: string })
) & { at: string };

export const FILE_LENGTH = 8_000;

export const FILE_NAME_LENGTH = 100;

export const FILE_LIMIT = 200;

export type MemoryMatch = { source: FactSource; unverified: boolean } & (
	| { kind: "fact"; id: string; text: string }
	| { kind: "file"; name: string; text: string; updatedAt: string }
);

export interface FactVersion {
	text: string;
	how: "saved" | "edited" | "restored" | "tidied";
	at: string;
}

export interface FactShare {
	by: { id: string; name: string };
	turnId: string;
	at: string;
}

export interface Fact {
	id: string;
	scope: "bot" | "team";
	source: FactSource;
	shared?: FactShare;
	unverified: boolean;
	forgotten: boolean;
	versions: FactVersion[];
}

export type MovedFact = Pick<Fact, "source" | "versions">;

export interface FactChange {
	id: string;
	factId: string;
	kind: "edited" | "restored" | "confirmed" | "forgotten";
}

export type TurnEvent =
	| { type: "start"; turnId: string; pair: Pair }
	| { type: "delta"; text: string }
	| { type: "end"; status: Exclude<TurnStatus, "running"> };

export type ConversationEvent =
	| ({
			type: "sync";
			members?: Member[];
			deleted?: Member[];
			siteRequests?: BlockedSite[];
			approvals?: ActionApproval[];
			reconnects?: ReconnectRequest[];
			tasks?: TaskView[];
			workThreads?: WorkThreadView[];
			unsent?: Queued[];
			botWroteAt?: number;
	  } & Pending)
	| { type: "turn"; turn: Turn; key?: string; botWroteAt?: number }
	| { type: "delta"; turnId: string; at: number; text: string }
	| { type: "queued"; queued: Queued; key?: string }
	| { type: "unsent"; unsent: Queued[] }
	| { type: "unsentTaken"; ids: string[] }
	| { type: "site"; request: BlockedSite }
	| { type: "approval"; approval: ActionApproval }
	| { type: "reconnect"; request: ReconnectRequest }
	| { type: "task"; task: TaskView }
	| { type: "workThreads"; workThreads: WorkThreadView[] }
	| { type: "member"; bot: Member };

export type TurnRefusal = "no-model" | "busy";

export type ResumeAnswer = "resumed" | "refused" | "unknown";

export const BOT_ERASED = "This bot was deleted.";

export interface BotRpc extends Rpc.DurableObjectBranded, BotTestRpc {
	send(
		accountId: string,
		message: string,
		key?: string,
		steer?: boolean,
		takes?: string[],
		zone?: string,
	): Promise<
		{ stream: ReadableStream<Uint8Array> } | { queued: string } | { refused: TurnRefusal }
	>;
	recover(accountId: string): Promise<void>;
	resumeOn(accountId: string, turnId: string, pair: Pair): Promise<ResumeAnswer>;
	pending(ids: string[]): Promise<Pending>;
	history(before: number | null, reach?: number): Promise<History>;
	search(query: string): Promise<Found>;
	steer(id: string): Promise<boolean>;
	tellWorkThread(workThread: WorkThreadIdentity, message: string, key?: string): Promise<string>;
	stop(turnId: string): Promise<Queued[]>;
	discardUnsent(ids: string[]): Promise<void>;
	override(): Promise<Pair | null>;
	chooseOverride(accountId: string, pair: Pair | null): Promise<boolean>;
	memory(): Fact[];
	changeFact(id: string, change: FactEdit): { change: FactChange; facts: Fact[] } | null;
	undoFactChange(id: string): Fact[] | null;
	searchMemory(query: string): MemoryMatch[];
	siteRequestChanged(accountId: string, request: BlockedSite): Promise<boolean>;
	approvalAnswered(accountId: string, approval: ActionApproval): Promise<boolean>;
	commandEnded(accountId: string, ended: EndedCommand): Promise<void>;
	uncertainAnswered(accountId: string, answered: AnsweredAction): Promise<boolean>;
	reconnectAnswered(accountId: string, request: ReconnectRequest): Promise<void>;
	whyNoTasks(accountId: string): Promise<string | null>;
	assigned(
		accountId: string,
		assignment: Assignment,
		workThread?: WorkThreadIdentity,
	): Promise<void>;
	instructed(instruction: InstructionDelivery): Promise<void>;
	resultReturned(accountId: string, result: ReturnedResult): Promise<void>;
	threadMessage(accountId: string, delivery: ThreadDelivery): Promise<void>;
	computerFree(accountId: string, wait: string, turnId: string): Promise<void>;
	withdraw(turns: string[]): Promise<void>;
	erase(): Promise<void>;
	lookAfter(
		accountId: string,
		turnId: string,
		look: { quietMs: number; giveUp: boolean },
	): Promise<TurnStanding>;
	taskChanged(task: TaskView): void;
	workThreadsChanged(workThreads: WorkThreadView[]): void;
	readSiteList(accountId: string, text: string): Promise<ReadSiteList | { refused: string }>;
	shareFact(id: string, turnId: string): Promise<{ shared: string } | { refused: string } | null>;
	takeBack(
		sharedId: string,
		fact: MovedFact,
		turnId: string,
	): Promise<{ kept: string } | { refused: string }>;
	idleSoon(accountId: string): Promise<void>;
	schedules(): Promise<ScheduleView[]>;
	pauseSchedule(id: string): Promise<ScheduleChange | null>;
	resumeSchedule(accountId: string, id: string): Promise<ScheduleChange | null>;
	editSchedule(
		accountId: string,
		id: string,
		edit: ScheduleEdit,
	): Promise<ScheduleChange<EditRefusal> | null>;
	runSchedule(accountId: string, id: string): Promise<ScheduleChange<"going"> | null>;
	deleteSchedule(id: string, how: { stopsRun: boolean }): Promise<"deleted" | "run-begun" | null>;
}

export type FactEdit =
	| { edit: string }
	| { restore: number }
	| { confirm: true }
	| { forget: true };
