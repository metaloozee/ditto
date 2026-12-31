import * as z from "zod/mini";

import type {
	AppOrder,
	AppRead,
	AppRefusal,
	BotApps,
	FoundActions,
	MissingApp,
	UsableApp,
} from "./app-rpc.ts";
import type {
	Fact,
	FactChange,
	FactEdit,
	MovedFact,
	ScheduleView,
	TurnPublication,
	TurnSteer,
	TurnStatus,
} from "./bot-rpc.ts";
import type { App, ShownApp } from "./lib/apps.ts";
import type { OpenedPullRequest, ProposedPush } from "./lib/pushes.ts";
import type { WorkspaceTestRpc } from "./lib/test-stage.ts";
import type { GitAnswer, GitAsk } from "./private-git.ts";

export interface ChiefOfStaff {
	id: string;
	name: "Ditto";
}

export type OpenedWorkspace =
	| {
			workspaceId: string;
			chiefOfStaff: ChiefOfStaff;
			computer: "stopped" | "running";
	  }
	| { refused: "not the owner" };

export interface ComputerPolicy {
	workspaceId: string;
	hosts: string[];
	everySite: boolean;
}

export type IsolationFailure =
	| "unchecked"
	| "report-missing"
	| "report-unreadable"
	| "policy-mismatch"
	| "fence-absent"
	| "evidence-missing"
	| "route-around-filter"
	| "list-changed";

export type NetworkStatus =
	| { verified: true }
	| { verified: false; reason: IsolationFailure; detail: string };

export type IsolationReport = { status: number; body: string } | null;

export interface IsolationCheck {
	checkedAt: string;
	policy: boolean;
	fence: boolean;
	bypass: boolean;
	problem: { reason: IsolationFailure; detail: string } | null;
}

export type ComputerStatus =
	| {
			computer: "stopped";
			starting?: true;
			files: FilesBackup[];
			filesUnsaved?: FilesUnsaved;
	  }
	| {
			computer: "running";
			starting?: true;
			policy: ComputerPolicy | null;
			deadline: string | null;
			isolation: IsolationCheck | null;
			network: NetworkStatus;
			files: FilesBackup[];
			filesRestore: FilesRestore | null;
			filesUnsaved?: FilesUnsaved;
			screens: HeldScreen[];
			waiting: ScreenWait[];
	  };

export type StopLoss = "work" | "files";

export interface HeldScreen {
	screen: number;
	bot: Pick<Member, "id" | "name">;
	after?: { bot: string; why: "idle" | "released" };
}

export interface ScreenWait {
	bot: Pick<Member, "id" | "name">;
	holders: Pick<Member, "id" | "name">[];
	waited: number;
	gaveUp: boolean;
}

export interface FilesBackup {
	bot: string;
	savedAt: string;
	bytes: number;
}

export interface FilesUnsaved {
	stoppedAt: string;
	bots: string[];
}

export type FilesRestore = "restored" | "failed";

export type BlockedKind = "navigation" | "subresource";

export type BlockedSource = "load" | "shell" | number;

export type SiteAnswer =
	| { kind: "site" }
	| { kind: "set"; set: string }
	| { kind: "list"; hosts: string[] }
	| { kind: "all" }
	| { kind: "not-now" };

export interface SiteChoice {
	hosts: string[];
	sets: string[];
	everySite: boolean;
}

export interface ApprovedSites extends SiteChoice {
	computer: "stopped" | "starting" | "confirmed" | "unconfirmed";
}

export interface SitesAdded extends SiteChoice {
	restricted?: string[];
	restrictionRevision?: number;
}

export interface BlockedSite {
	task: string;
	bot: string;
	host: string;
	url?: string;
	kind: BlockedKind;
	screen?: BlockedSource;
	status: "pending" | "allowed" | "declined";
	answer?: SiteAnswer;
	added?: SitesAdded;
	overruledInSettings?: SiteChoice;
	settledBy?: { task: string; host: string; bot: string };
	answeredAt?: string;
	answeredVia?: SiteAnsweredVia;
	firstAt: string;
	lastAt: string;
}

export interface ReadSiteList {
	hosts: string[];
	unread: string[];
}

export type OpenedPage =
	| { refused: "stopped" | "not-a-page" | "not-a-member" | "cancelled" }
	| {
			host: string;
			blocked: BlockedSite[];
			status?: number;
			error?: string;
	  };

export type ScreenAction =
	| { kind: "navigate"; url: string }
	| { kind: "click"; x: number; y: number }
	| { kind: "type"; text: string }
	| { kind: "key"; key: ScreenKey }
	| { kind: "scroll"; direction: "up" | "down"; amount: number }
	| { kind: "read" };

export const SCREEN_KEYS = [
	"Return",
	"Tab",
	"Escape",
	"BackSpace",
	"Delete",
	"space",
	"Up",
	"Down",
	"Left",
	"Right",
	"Page_Up",
	"Page_Down",
	"Home",
	"End",
	"shift+Tab",
	"ctrl+a",
	"ctrl+c",
	"ctrl+v",
	"ctrl+x",
	"ctrl+z",
] as const;
export type ScreenKey = (typeof SCREEN_KEYS)[number];

export const SCREEN_SIZE = { width: 1280, height: 800 };

export const SCREEN_LIMITS = { typed: 500, scroll: 10 };

export interface ComputerBusy {
	refused: "computer-busy";
	wait: string;
}

export type ActedOnScreen =
	| ComputerBusy
	| {
			refused: "stopped" | "not-a-member" | "not-an-action" | "read-first" | "cancelled" | "busy";
			detail?: string;
	  }
	| {
			url: string;
			title: string;
			text?: string;
			decision?: "allow" | "deny" | null;
			error?: string;
	  };

export interface ShellAction {
	kind: "shell";
	command: string;
}

export type JsonText = string;

export type ChangeEffect = "change" | "unmarked" | "delete";

export interface AppChangeAction {
	kind: "app";
	connection: string;
	app: ShownApp;
	who?: string;
	action: string;
	effect: ChangeEffect;
	args: JsonText;
	defaults?: JsonText;
	mayAddMore?: true;
}

export interface PushAction extends ProposedPush {
	kind: "push";
	connection: string;
	app: ShownApp;
	who?: string;
}

export type AccountAction = AppChangeAction | PushAction;

export type GatedAction = ShellAction | AccountAction;
export type ActionKind = GatedAction["kind"];
export type ActionOf<K extends ActionKind> = Extract<GatedAction, { kind: K }>;

export const tooLateSchema = z.enum(["turn-over", "access-ended"]);
export type TooLate = z.infer<typeof tooLateSchema>;

export interface ActionApproval {
	id: string;
	bot: string;
	folder?: string;
	task: string;
	turn?: string;
	action: GatedAction;
	digest: string;
	status: "pending" | "approved" | "declined" | "used" | "expired" | "withdrawn";
	askedAt: string;
	expiresAt?: string;
	answeredAt?: string;
	always?: boolean;
	usedAt?: string;
	answeredVia?: AnsweredVia;
	tooLate?: TooLate;
	heldUp?: true;
	replaced?: true;
}

export const answeredViaSchema = z.enum(["desk", "conversation"]);
export type AnsweredVia = z.infer<typeof answeredViaSchema>;

export const siteAnsweredViaSchema = z.enum([...answeredViaSchema.options, "settings"]);
export type SiteAnsweredVia = z.infer<typeof siteAnsweredViaSchema>;

interface DeskSubject {
	title: string;
	workThread?: string;
}

export interface DeskApproval extends DeskSubject {
	approval: ActionApproval;
}

export interface DeskSite extends DeskSubject {
	site: BlockedSite;
}

export interface ReconnectAnswered {
	status: "reconnected" | "different" | "declined";
	answeredVia: SiteAnsweredVia;
	answeredFrom?: string;
	signedInAs?: string;
}

export interface AskedToReconnect extends Pick<ReconnectRequest, "bot" | "connection"> {
	workThread?: string;
}

export interface ReconnectRequest extends Partial<Omit<ReconnectAnswered, "status">> {
	id: string;
	bot: string;
	turn: string;
	connection: string;
	app: App;
	who?: string;
	status: "waiting" | ReconnectAnswered["status"];
	askedAt: string;
	answeredAt?: string;
}

export interface Reconnected {
	connection: string;
	request?: string;
	via: SiteAnsweredVia;
	isSameAccount: boolean;
	signedInAs?: string;
}

export interface DeskReconnect extends DeskSubject {
	request: ReconnectRequest;
}

export interface DeskAction extends DeskSubject {
	action: TaskAction;
	bot: string;
	isOver?: boolean;
}

interface RuleTargets {
	shell: { pattern: string };
	app: { connection: string; action: string };
}

export type RuledKind = keyof RuleTargets;

export type RuleTarget<K extends RuledKind = RuledKind> = {
	[Kind in K]: { kind: Kind } & RuleTargets[Kind];
}[K];

export type NewRule<K extends RuledKind = RuledKind> = RuleTarget<K> & {
	effect: "ask" | "allow" | "deny";
};

export type ActionRule<K extends RuledKind = RuledKind> = NewRule<K> & {
	id: string;
	createdAt: string;
};

export type Verdict = "allow" | "ask";

export interface ShellJob {
	job: string;
	state: "running" | "exited" | "killed" | "timed-out";
	exit: number | null;
	output: string;
	truncated: boolean;
	reached?: string[] | null;
	blocked?: string[];
	privateCode?: string;
}

export const COMMAND_SECONDS = { usual: 600, most: 3_600 } as const;

export type CommandEnd =
	| "lost"
	| (Pick<ShellJob, "exit"> & { state: Exclude<ShellJob["state"], "running"> });

export interface EndedCommand {
	id: string;
	turn: string;
	job: string;
	command: string;
	end: CommandEnd;
}

export const endedCommandSchema: z.ZodMiniType<EndedCommand> = z.object({
	id: z.string(),
	turn: z.string(),
	job: z.string(),
	command: z.string(),
	end: z.union([
		z.literal("lost"),
		z.object({
			state: z.enum(["exited", "killed", "timed-out"]),
			exit: z.nullable(z.number()),
		}),
	]),
});

export type GatedOutcome =
	| {
			ran: { status: 201; answer: ShellJob };
			by: "approval" | "rule" | "review" | "retry";
			approval?: ActionApproval;
			rule?: ActionRule;
			found?: true;
			ended?: true;
	  }
	| NotRun;

export type ChangeOutcome =
	| { changed: AppChangeAction; answer?: ReadPart; found?: true }
	| { refused: "app-refused"; why: AppRefusal }
	| NotRun;

export type PushOutcome =
	| { opened: OpenedPullRequest; found?: true }
	| { workflowFiles: string[]; patch: TurnPublication }
	| { problem: string; said?: string }
	| NotRun;

export interface ChangeStanding {
	hasReadApp: boolean;
	review?: { digest: string; verdict: Verdict };
}

export interface ReviewNeeded {
	needsReview: AppChangeAction;
	digest: string;
}

export type NotRun =
	| ComputerBusy
	| { refused: "denied"; rule: ActionRule }
	| { refused: "needs-review" }
	| {
			refused: "needs-approval" | "awaiting-approval" | "declined" | "expired";
			approval: ActionApproval;
	  }
	| { refused: "uncertain" | "not-again"; action: SentAction }
	| {
			refused: "not-an-action" | "not-a-member" | "stopped" | "cancelled";
			detail?: string;
	  }
	| { refused: "computer-refused"; status: number; approval?: ActionApproval; detail?: string };

export type Published = TurnPublication & { publishedAt: string };

export type PublishOutcome =
	| { published: Published }
	| {
			refused:
				| "not-a-member"
				| "cancelled"
				| "stopped"
				| "not-a-file"
				| "too-large"
				| "computer-refused"
				| "upload-failed";
			detail?: string;
	  };

export interface Member {
	id: string;
	name: string;
	role?: string;
}

export type TaskState =
	| "pending"
	| "assigned"
	| "running"
	| "waiting"
	| "stalled"
	| "completed"
	| "failed"
	| "cancelled";

export type TaskWait =
	| { kind: "approval"; id: string }
	| { kind: "uncertain"; id: string; checking?: true }
	| { kind: "site"; host: string }
	| { kind: "reconnect"; id: string; app: string }
	| { kind: "subtasks" }
	| { kind: "place" }
	| { kind: "computer" }
	| { kind: "check"; checking?: true; overdue?: true }
	| { kind: "return" };

const OWNER_WAITS = ["approval", "uncertain", "site", "reconnect"] as const;

export type OwnerWait = Extract<TaskWait, { kind: (typeof OWNER_WAITS)[number] }>;

export const waitsOnOwner = (waitsFor: TaskWait | undefined): waitsFor is OwnerWait =>
	OWNER_WAITS.some((kind) => kind === waitsFor?.kind);

export interface FileRequirement {
	name: string;
	columns?: string[];
	rows?: number;
}

export interface Requirements {
	files?: FileRequirement[];
	criteria?: string[];
}

export interface Finding {
	criterion: number;
	met: boolean;
	quote: string;
	file?: string;
}

export interface ChangedFile {
	name: string;
	part: "file" | "columns" | "rows";
	quote: string;
}

export interface Judgement extends AppsRead {
	turn: string;
	accept: boolean;
	missing?: string;
	findings?: Finding[];
	changed?: ChangedFile[];
}

export type CheckOutcome = "accepted" | "returned" | "failed";

export interface TaskVerdict {
	delivery: string;
	outcome: CheckOutcome;
	at: string;
	missing?: string[];
	findings?: Finding[];
}

export type UncertainAnswer = "once" | "declined";

export type TaskAction = GatedAction & {
	id: string;
	task: string;
	outcome: "confirmed" | "stopped" | "unknown";
	sentAt: string;
	started: boolean;
	exit?: number | null;
	lostAt?: string;
	answer?: UncertainAnswer;
	answeredAt?: string;
	answeredVia?: AnsweredVia;
	tooLate?: TooLate;
	missing?: true;
};

export type SentAction = GatedAction & { id: string; task: string };

export type AnsweredAction = GatedAction & {
	id: string;
	bot: string;
	turn: string;
	answer: UncertainAnswer | "found";
};

export interface TaskAuthority {
	bot: string;
	turn: string;
	message: string;
}

export interface TaskFile extends TurnPublication {
	path: string;
	turn: string;
}

export interface AppsRead {
	appsRead?: string[];
}

export function appsReadIn(...parts: (AppsRead | undefined)[]): AppsRead {
	const read = new Set(parts.flatMap((part) => part?.appsRead ?? []));
	return read.size > 0 ? { appsRead: [...read] } : {};
}

export interface EndedTurn extends AppsRead {
	steered?: TurnSteer[];
}

export interface ProposedResult extends EndedTurn {
	operation: string;
	turn: string;
	text: string;
}

export interface TaskResult extends ProposedResult {
	files: TaskFile[];
	at: string;
	delivery: string;
}

export type Sender = "owner" | Member;

export type TimelineRecord = { id: string; at: string } & (
	| {
			kind: "message";
			from: Sender;
			to: Sender;
			place: { kind: "direct"; bot: Member };
			text: string;
	  }
	| {
			kind: "assigned";
			from: Member;
			to: Member;
			task: string;
			subtask: boolean;
	  }
	| {
			kind: "result";
			from: Member;
			to: Member;
			task: string;
			files: string[];
			verdict?: { kind: "verified" | "returned"; note: string };
	  }
	| {
			kind: "thread-message";
			from: Sender;
			to: Sender[];
			thread: ThreadRef;
			text: string;
	  }
	| { kind: "thread-stopped"; thread: ThreadRef; stop: ThreadStopRecord }
);

export type TimelineRead = { unchanged: true } | { revision: string; entries: TimelineRecord[] };

export interface ThreadRef {
	id: string;
	name?: string;
	members: Member[];
}

export interface GroupThreadRecord extends ThreadRef {
	createdAt: string;
	last?: { from: Sender; text: string };
	stop?: ThreadStopRecord;
}

export type ThreadStopRecord = { bot: Member; at: string } & (
	| { kind: "hops"; with: Member; count: number }
	| { kind: "rate"; count: number }
	| { kind: "depth"; task: string; max: number }
);

export type ThreadEntry = { id: string; seq: number; at: string } & (
	| ({ kind: "message"; from: Sender; text: string } & AppsRead)
	| { kind: "started"; members: Member[] }
	| { kind: "added"; bot: Member }
	| { kind: "failed"; bot: Member; text: string }
	| { kind: "removed"; bot: Member; deleted?: boolean }
);

export interface ThreadView extends GroupThreadRecord {
	answering?: string[];
	entries: ThreadEntry[];
}

export interface ThreadContinuation extends GroupThreadRecord {
	answering?: string[];
	after: number;
	newEntries: ThreadEntry[];
}

export type ThreadRead = ThreadView | ThreadContinuation;

export interface ThreadPost extends AppsRead {
	id: string;
	from: Sender;
	text: string;
	at: string;
}

export interface ThreadDelivery extends ThreadPost {
	thread: ThreadRef;
	earlier: ThreadPost[];
	owner?: string;
	zone?: string;
	catchUpFor?: string;
	caughtUp?: number;
}

export interface HandedOn {
	going?: "owner" | "handed-on";
	failed?: string;
	reports: string[];
}

export interface TeamSchedules {
	schedules: (ScheduleView & { bot: Member })[];
	missing: Member[];
}

export interface SchedulesOfBot {
	ids: string[];
	pausedThemselves: ScheduleView[];
}

export interface DeskSchedule {
	schedule: ScheduleView;
	bot: string;
}

export type HeldSchedules = "held" | "full" | "not-a-member";

export type ThreadRefused = { missing: true } | { refused: string };

export interface ThreadReply extends AppsRead {
	thread: string;
	turn: string;
	text: string;
	failure?: string;
}

export const threadReplySchema: z.ZodMiniType<ThreadReply> = z.object({
	thread: z.string(),
	turn: z.string(),
	text: z.string(),
	failure: z.optional(z.string()),
	appsRead: z.optional(z.array(z.string())),
});

export interface SaidToBot {
	id: string;
	text: string;
	at: string;
}

export const saidToBotSchema: z.ZodMiniType<SaidToBot> = z.object({
	id: z.string(),
	text: z.string(),
	at: z.string(),
});

export interface DelegatedTask extends AppsRead {
	id: string;
	title: string;
	brief: string;
	instructions?: Instruction[];
	state: TaskState;
	waitsFor?: TaskWait;
	requester: Member;
	bot: Member;
	workThread?: true;
	parent?: string;
	depth: number;
	authority: TaskAuthority;
	requires: Requirements;
	files: TaskFile[];
	result?: TaskResult;
	verdict?: TaskVerdict;
	returns: number;
	createdAt: string;
	updatedAt: string;
}

export interface Instruction extends AppsRead {
	id: string;
	text: string;
	at: string;
}

export interface InstructionDelivery extends Instruction {
	turn: string;
}

export interface TaskUpdate {
	id: string;
	at: string;
	state: TaskState;
	waitsFor?: TaskWait;
	files?: TurnPublication[];
	missing?: string[];
}

export interface TaskView extends Pick<
	DelegatedTask,
	"id" | "title" | "bot" | "state" | "waitsFor"
> {
	subtasks: Pick<DelegatedTask, "id" | "title" | "bot" | "requester" | "state" | "waitsFor">[];
	files: TurnPublication[];
	missing?: string[];
	notices: TaskUpdate[];
	approvals: ActionApproval[];
	actions: TaskAction[];
}

export interface WorkThreadStanding {
	latest?: string;
	filesUnsaved?: { savedAt?: string };
}

export interface WorkThreadView
	extends Pick<DelegatedTask, "id" | "title" | "state" | "waitsFor">, WorkThreadStanding {
	bot: string;
	startedIn: string;
	reportedIn?: string;
	createdAt: string;
	endedAt?: string;
	placeInLine?: number;
	startingAgain?: true;
	brief?: string;
	missing?: string[];
	result?: {
		text: string;
		files: TurnPublication[];
		appsRead: ShownApp[];
		pullRequests?: OpenedPullRequest[];
	};
}

export const RECENT_WORK_THREADS = 5;

export interface Assignment extends AppsRead {
	id: string;
	task: string;
	title: string;
	brief: string;
	from: Member;
	depth: number;
	authority: TaskAuthority;
	again?: true;
	requires?: Requirements;
	returned?: true;
	fromThread?: true;
	instructions?: Instruction[];
}

export interface WorkThreadIdentity {
	workspace: string;
	bot: string;
}

export interface ReturnedResult extends AppsRead {
	id: string;
	task: string;
	title: string;
	from: Member;
	text: string;
	files: TurnPublication[];
	authority: TaskAuthority;
	stalled?: "open" | "over" | "stopped";
	workThread?: true;
	brief?: string;
	instructions?: Instruction[];
	steered?: TurnSteer[];
	requires?: Requirements;
	failed?: string[];
	within?: Omit<Assignment, "id" | "brief">;
}

export type OrderingTurn = { id: string; steered?: TurnSteer[] } & AppsRead &
	({ message: string } | { task: string } | { result: true; joined?: string[] });

export interface BotOrder {
	operation: string;
	name: string;
	role?: string;
}

export interface AssignOrder {
	operation: string;
	bot: string;
	title: string;
	brief: string;
	requires?: Requirements;
}

export type WorkThreadOrder = Omit<AssignOrder, "bot">;

export interface InstructionOrder extends AppsRead {
	operation: string;
	task: string;
	text: string;
}

export const TASK_QUIET_MS = 10 * 60_000;
export const MAX_REVIVALS = 2;
export const MAX_RETRIES = 2;

export interface BotActivity {
	turn: string;
	status: TurnStatus;
	at: string;
	subject: string;
	seen?: true;
}

export interface ReadPosition {
	wrote: number;
	read: number;
}

export type TurnStanding = { movedAt: number } | "paused" | "over" | "quiet";

export const MAX_TASK_DEPTH = 2;
export const MAX_TASKS_PER_MESSAGE = 5;
export const MAX_SPECIALISTS = 10;
export const MAX_WORK_THREADS = 3;
export const MAX_WORK_THREADS_ON_COMPUTER = 1;
export const MAX_INSTRUCTIONS = 20;
export const WORK_THREAD_NAME = "a work thread";
export const BOT_NAME_LENGTH = 40;
export const BOT_ROLE_LENGTH = 80;
export const THREAD_NAME_LENGTH = 80;
export const THREAD_MESSAGE_LENGTH = 8_000;
export const MAX_THREAD_HOPS = 8;
export const MAX_THREAD_RATE = 20;
export const THREAD_RATE_WINDOW_MS = 60_000;
export const oneLine = (text: string) => text.trim().replace(/\s+/g, " ");
export const TASK_TITLE_LENGTH = 120;
export const TASK_BRIEF_LENGTH = 8_000;
export const MAX_REQUIREMENTS = 10;
export const REQUIREMENT_LENGTH = 300;
export const MAX_COLUMNS = 50;
export const RESULT_LENGTH = 16_000;
export const MISSING_LENGTH = 2_000;
export const MAX_RETURNS = 3;
export const READ_LENGTH = 16_000;

export interface ReadPart {
	text: string;
	next?: number;
}

export interface UnfinishedTask {
	id: string;
	title: string;
	others: { bot: string; title: string }[];
}

export interface Deletion {
	files: number;
	work: UnfinishedTask[];
}

export interface Team {
	self: Member;
	chiefOfStaff: ChiefOfStaff;
	specialists: Member[];
	deleted: Member[];
	tasks: DelegatedTask[];
	stoppedThreads: StoppedThread[];
}

export const STOPPED_THREADS_LISTED = 20;

export interface StoppedThread {
	id: string;
	ownerWrote: string;
}

export interface OpenFaults {
	failProjection?: boolean;
}

export interface BotAppAccess {
	bot: string;
	connection: string;
	on: boolean;
	repositories?: string[];
}

export interface ActionSchema {
	required?: readonly string[];
	properties?: Record<string, ActionSchema>;
	[keyword: string]: unknown;
}

export interface AppAction {
	slug: string;
	parameters: ActionSchema;
}

export type AppCallRefusal =
	| "not-a-member"
	| "off"
	| "no-repository"
	| "not-chosen"
	| "other-repository"
	| "undeclared";

export type AppCallCheck =
	| { may: "send" }
	| { may: "list-chosen"; repositories: string[] }
	| { refused: AppCallRefusal };

export interface WorkspaceRpc extends WorkspaceTestRpc {
	open(workspaceId: string, accountId: string, faults?: OpenFaults): Promise<OpenedWorkspace>;
	members(): Promise<Member[]>;
	deletedBots(): Promise<Member[]>;
	deletion(bot: string): Promise<Deletion | null>;
	deleteBot(
		bot: string,
		shown: string[],
	): Promise<{ deleted: Member } | { refused: string; work?: UnfinishedTask[] } | null>;
	reconcileBotList(): Promise<void>;
	team(bot: string): Promise<Team | null>;
	createBot(
		by: "owner" | { bot: string; turn: OrderingTurn },
		order: BotOrder,
	): Promise<{ created: Member } | { refused: string }>;
	assign(
		requester: string,
		order: AssignOrder,
		turn: OrderingTurn,
	): Promise<{ assigned: DelegatedTask } | { refused: string }>;
	retryTask(
		requester: string,
		task: string,
	): Promise<{ retried: DelegatedTask } | { refused: string }>;
	startWorkThread(
		bot: string,
		order: WorkThreadOrder,
		turn: OrderingTurn,
	): Promise<{ assigned: DelegatedTask } | { refused: string }>;
	messageWorkThread(
		bot: string,
		order: InstructionOrder,
	): Promise<{ instructed: DelegatedTask } | { refused: string }>;
	stopWorkThread(
		bot: string,
		task: string,
		turn: string,
	): Promise<{ stopped: DelegatedTask } | { refused: string }>;
	workThreadsOf(bot: string): WorkThreadView[];
	workThread(id: string): { worker: string; view: WorkThreadView } | null;
	workThreadSaid(thread: string, turn: string, text: string): Promise<void>;
	taskStarted(bot: string, turn: string): Promise<void>;
	readsTogether(bot: string, turn: string, joined: string[]): Promise<void>;
	proposeResult(bot: string, result: ProposedResult): Promise<void>;
	recordMessage(bot: string, said: SaidToBot): Promise<void>;
	holdSchedules(bot: string, schedules: SchedulesOfBot): Promise<HeldSchedules>;
	schedules(): Promise<TeamSchedules>;
	handedOnIn(bot: string, turn: string): HandedOn;
	stopHandedOn(bot: string, turn: string): Promise<string[]>;
	withdrawRequestsOf(bot: string, turns: string[]): Promise<void>;
	turnMoved(bot: string, activity: BotActivity): void;
	turnSeen(bot: string, turn: string): boolean;
	botWrote(bot: string, position: number): void;
	conversationRead(bot: string, position: number): boolean;
	timeline(knownRevision?: string): Promise<TimelineRead>;
	threads(): Promise<GroupThreadRecord[]>;
	thread(id: string, after?: number): Promise<ThreadRead | null>;
	startThread(order: {
		operation: string;
		members: string[];
		name?: string;
	}): Promise<{ started: GroupThreadRecord } | { refused: string }>;
	sayInThread(
		id: string,
		said: { operation: string; text: string; zone?: string },
	): Promise<{ said: ThreadEntry } | ThreadRefused>;
	changeThread(
		id: string,
		change: { add: string } | { remove: string },
	): Promise<{ changed: ThreadView } | ThreadRefused>;
	replyInThread(bot: string, reply: ThreadReply): Promise<void>;
	threadPostLive(bot: string, post: string): Promise<boolean>;
	threadPostStarted(bot: string, post: string): Promise<boolean>;
	threadPostReleased(bot: string, post: string): Promise<void>;
	endedWithoutResult(bot: string, turn: string, had?: EndedTurn): Promise<void>;
	endedUnread(bot: string, turn: string): Promise<void>;
	readResultFile(
		bot: string,
		turn: string,
		name: string,
		from?: number,
	): Promise<ReadPart | { refused: string }>;
	judge(
		bot: string,
		judgement: Judgement,
	): Promise<{ outcome: CheckOutcome } | { refused: string }>;
	tasksOf(bot: string): TaskView[];
	openPage(bot: string, task: string, url: string): Promise<OpenedPage>;
	act(bot: string, turn: string, action: unknown, lastAsk?: boolean): Promise<ActedOnScreen>;
	giveBackScreen(bot: string, turn: string): Promise<void>;
	gated(
		bot: string,
		turn: string,
		action: unknown,
		verdict?: Verdict | "unreviewed",
		call?: string,
		hasReadApp?: boolean,
		timeout?: number,
	): Promise<GatedOutcome>;
	openGit(ask: GitAsk): Promise<GitAnswer>;
	privateCodeReadBy(worker: string): Promise<string | null>;
	awaitCommand(wait: { id: string; bot: string; turn: string; job: string }): Promise<boolean>;
	stopTurn(bot: string, turn: string): Promise<void>;
	sent(bot: string, turn: string, call: string): Promise<GatedOutcome | null>;
	uncertainIn(bot: string, turn: string): Promise<SentAction | null>;
	job(bot: string, job: string, wait?: number): Promise<ShellJob | null>;
	publish(bot: string, turn: string, path: unknown): Promise<PublishOutcome>;
	siteRequests(bot: string): Promise<BlockedSite[]>;
	approvalsOf(bot: string): ActionApproval[];
	checkAppCall(
		bot: string,
		connection: string,
		action: AppAction,
		args: Record<string, unknown>,
	): AppCallCheck;
	usableApps(bot: string): Promise<UsableApp[]>;
	appsOfOthers(bot: string): Promise<BotApps[]>;
	missingApp(bot: string, asked: string): Promise<MissingApp>;
	findAppActions(
		bot: string,
		turn: string,
		app: string,
		query: string,
	): Promise<FoundActions | AppRefusal>;
	runAppAction(
		bot: string,
		turn: string,
		order: AppOrder,
		call: string,
		standing?: ChangeStanding,
	): Promise<AppRead | AppRefusal | { gated: ChangeOutcome } | ReviewNeeded>;
	openPullRequest(bot: string, turn: string, asked: unknown, call: string): Promise<PushOutcome>;
	whyNotReopen(
		bot: string,
		turn: string,
		connection: string,
		repository?: string,
	): Promise<Extract<AppRefusal, { refused: unknown }> | null>;
	appTurnOver(bot: string, turn: string): ActionApproval[];
	stopAppWork(turn: string): void;
	endAppAccess(connection: string): Promise<void>;
	reconnectsOf(bot: string): ReconnectRequest[];
	askedToReconnect(request: string): AskedToReconnect | null;
	appReconnected(done: Reconnected): Promise<void>;
	sharedProfile(): Fact[];
	sharedPreferences(bot: string): string[];
	share(
		bot: string,
		fact: MovedFact,
		turnId: string,
		origin: string,
	): Promise<{ shared: string } | { refused: string }>;
	changeSharedFact(id: string, change: FactEdit): { change: FactChange; facts: Fact[] } | null;
	undoSharedChange(id: string): Fact[] | null;
	unshare(id: string): Promise<{ facts: Fact[]; returned: string } | { refused: string } | null>;
}
