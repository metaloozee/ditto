// The Workspace object's RPC surface, kept free of Worker imports so the browser-side
// program can type its binding without loading the class.

import * as z from "zod/mini";

import type {
	Fact,
	FactChange,
	FactEdit,
	MovedFact,
	TurnPublication,
	TurnSteer,
} from "./bot-rpc.ts";
import type { WorkspaceTestRpc } from "./lib/test-stage.ts";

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

/** What the shared computer's filter is told to enforce. */
export interface ComputerPolicy {
	workspaceId: string;
	/**
	 * The approved exact hosts and the chosen site sets' hosts; every other host is denied unless
	 * `everySite` is on.
	 */
	hosts: string[];
	/** The owner allowed every site (ADR-0014). `hosts` stays, so a list can come back. */
	everySite: boolean;
}

/** Why the computer's current network policy could not be verified. */
export type IsolationFailure =
	/** The instance runs, but no isolation check is recorded for this start yet. */
	| "unchecked"
	/** The instance did not report its isolation. */
	| "report-missing"
	/** The instance's isolation report could not be read. */
	| "report-unreadable"
	/** The instance runs under another workspace ID or sites than it was last sent. */
	| "policy-mismatch"
	/** Something besides the filter has a route out. */
	| "fence-absent"
	/** The instance didn't show that its browser and shell users have no route out but the filter. */
	| "evidence-missing"
	/** The browser or shell user reached out without the filter. */
	| "route-around-filter"
	/** The approved sites changed, and the instance has not confirmed them yet. */
	| "list-changed";

export type NetworkStatus =
	| { verified: true }
	| { verified: false; reason: IsolationFailure; detail: string };

/** The instance's answer at `/isolation` or to a new policy, or null when none came. */
export type IsolationReport = { status: number; body: string } | null;

/**
 * What the Workspace object recorded about the instance's isolation, at its start and after each
 * change to its sites.
 */
export interface IsolationCheck {
	checkedAt: string;
	/** The instance reported this workspace's ID and the sites it was last sent. */
	policy: boolean;
	/** The instance reported that only the filter has a route out. */
	fence: boolean;
	/**
	 * The instance's probes, run as its browser user and as the user bots' shell commands run as,
	 * found neither could resolve a name or connect out without the filter.
	 */
	bypass: boolean;
	/** Why `policy`, `fence` or `bypass` is false; null when all three were verified. */
	problem: { reason: IsolationFailure; detail: string } | null;
}

export type ComputerStatus =
	| {
			computer: "stopped";
			starting?: true;
			files: FilesBackup[];
	  }
	| {
			computer: "running";
			/** The policy last sent to the instance, at its start or with a later change. */
			policy: ComputerPolicy | null;
			/** When the instance is destroyed regardless, as scheduled at start. */
			deadline: string | null;
			/** Null until the start's check is recorded. */
			isolation: IsolationCheck | null;
			network: NetworkStatus;
			files: FilesBackup[];
			/**
			 * Whether this instance got every bot's backup back. Once `failed`, after a second try at
			 * any of them, it never backs up, so its changes are lost when it stops. Null until the
			 * start restores them.
			 */
			filesRestore: FilesRestore | null;
			/** The bots that hold a screen now, by screen. */
			screens: HeldScreen[];
			/** The bots waiting for one, the longest first. */
			waiting: ScreenWait[];
	  };

/**
 * A screen for `use_screen` and the bot that holds it. Screens are numbered as the computer's
 * displays: 0 is the shared browser, where agent-browser works, which no bot holds.
 */
export interface HeldScreen {
	screen: number;
	bot: Pick<Member, "id" | "name">;
	/** The bot that held it before, and whether it gave it back or left it unused for five minutes. */
	after?: { bot: string; why: "idle" | "released" };
}

/** A bot that found every screen taken, and the bots it waits for. */
export interface ScreenWait {
	bot: Pick<Member, "id" | "name">;
	holders: Pick<Member, "id" | "name">[];
	/** Seconds since it first asked. */
	waited: number;
	/** None came free in time, so it went on without one. Kept until it asks again. */
	gaveUp: boolean;
}

/**
 * The last backup of one bot's working folder in R2 (#90, #129), which the next start restores:
 * what a lost computer can lose of it is everything changed since `savedAt`.
 */
export interface FilesBackup {
	bot: string;
	savedAt: string;
	bytes: number;
}

export type FilesRestore = "restored" | "failed";

/**
 * What a refused request was, as the filter classified it: a page load, or anything else, such
 * as a page's image or font or Chromium's own traffic.
 */
export type BlockedKind = "navigation" | "subresource";

/**
 * Where a refusal came from: a bot's own page load, a bot's shell command, or Chrome on that
 * display of the computer.
 */
export type BlockedSource = "load" | "shell" | number;

/**
 * How the owner answered a site request (ADR-0014): the blocked site, a site set by ID (with the
 * blocked site when the set lacks it), a list they confirmed, every site, or Not now.
 */
export type SiteAnswer =
	| { kind: "site" }
	| { kind: "set"; set: string }
	| { kind: "list"; hosts: string[] }
	| { kind: "all" }
	| { kind: "not-now" };

/** What one answer added to the approved sites, which its Undo takes away again. */
export interface SitesAdded {
	hosts: string[];
	sets: string[];
	everySite: boolean;
	/**
	 * The earlier grant this set or list answer keeps for Undo (ADR-0014). The keys name the
	 * All answers that had allowed every site, or the list is empty for an explicit setting.
	 */
	restricted?: string[];
	/** Orders set and list answers even when the sites were already restricted. */
	restrictionRevision?: number;
}

/**
 * A site the filter refused during a task (a bot turn), kept once per host per task (#49). The
 * host is the filter's own, never a name a bot or page supplied. Only a navigation interrupts
 * the task, as a site request the owner answers (#51); a subresource is recorded and the task
 * carries on. A declined request keeps the host from asking again in the same task.
 */
export interface BlockedSite {
	/** The bot turn the refusal happened in. */
	task: string;
	/** The bot whose turn it was. */
	bot: string;
	host: string;
	/** A navigation once any refusal of the host in this task was a page load. */
	kind: BlockedKind;
	/**
	 * Where the filter refused it: always the bot's own page load, since a refusal from Chrome on
	 * a screen belongs to no task. Absent from records kept before sources.
	 */
	screen?: BlockedSource;
	/** Waiting for the owner, allowed by their answer, or declined with Not now. */
	status: "pending" | "allowed" | "declined";
	/** The owner's answer and what it added, while it stands. */
	answer?: SiteAnswer;
	added?: SitesAdded;
	/**
	 * The request the owner answered, when that answer settled this one too. All it settled share
	 * that one answer, so Undo on any of them takes it back for all.
	 */
	settledBy?: { task: string; host: string; bot: string };
	/** When and where the owner gave the answer that stands. */
	answeredAt?: string;
	answeredVia?: AnsweredVia;
	/** When the filter first and last refused the host in this task. */
	firstAt: string;
	lastAt: string;
}

/** The pasted list as the bot read it: exact hosts, and what it couldn't read as a site. */
export interface ReadSiteList {
	hosts: string[];
	unread: string[];
}

/** How a bot's page load on the shared computer went. */
export type OpenedPage =
	| { refused: "stopped" | "not-a-page" | "not-a-member" | "cancelled" }
	| {
			host: string;
			/** The page loads the filter refused on the way, each kept as a pending record. */
			blocked: BlockedSite[];
			/** The site's status code once the page arrived, or why it didn't. */
			status?: number;
			error?: string;
	  };

/**
 * One of the bounded actions a bot may take on its screen (#85, ADR-0013): open an https page,
 * click a point of the 1280×800 screen, type text, press an allowed key, scroll, or read the
 * page's accessibility tree.
 */
export type ScreenAction =
	| { kind: "navigate"; url: string }
	| { kind: "click"; x: number; y: number }
	| { kind: "type"; text: string }
	| { kind: "key"; key: ScreenKey }
	| { kind: "scroll"; direction: "up" | "down"; amount: number }
	| { kind: "read" };

/** The keys a bot may press: editing and moving, never a window manager's. */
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

/** The screen's size in pixels, which a click's point must fall within. */
export const SCREEN_SIZE = { width: 1280, height: 800 };

/** The most characters one `type` sends, and the most steps one `scroll` takes. */
export const SCREEN_LIMITS = { typed: 500, scroll: 10 };

/** How a bot's action on its screen went: the page it shows after, or why it didn't run. */
export type ActedOnScreen =
	| {
			/** `busy`: other bots hold every screen, and `detail` names them. Asked again later, it may be free. */
			refused: "stopped" | "not-a-member" | "not-an-action" | "read-first" | "cancelled" | "busy";
			detail?: string;
	  }
	| {
			url: string;
			title: string;
			/** For `read`: the page's accessible names, one per line. */
			text?: string;
			/** For `navigate`: whether the computer's filter let the page's host through. */
			decision?: "allow" | "deny" | null;
			error?: string;
	  };

/** The exact command that the owner's rules and action review decide (ADR-0015). */
export interface GatedAction {
	kind: "shell";
	command: string;
}

/**
 * The owner's approval of one execution of `action` in member `bot`'s `task`: the delegated task
 * its turn works on, or else the turn itself. `turn` is the one that waits for the answer, and
 * absent from requests kept before tasks were delegated, whose `task` is the turn. `digest` names that exact action, so a changed one is another request. `expired` once `expiresAt`
 * passed while it was approved and unused; a request waiting for the owner never expires.
 * `withdrawn` once the owner cancelled its task before it was used.
 */
export interface ActionApproval {
	id: string;
	bot: string;
	task: string;
	turn?: string;
	action: GatedAction;
	digest: string;
	status: "pending" | "approved" | "declined" | "used" | "expired" | "withdrawn";
	askedAt: string;
	/** Once approved: when the approval lapses unused. A request waiting for an answer has none. */
	expiresAt?: string;
	answeredAt?: string;
	/** Approved with Always allow, which also kept a rule allowing the action. */
	always?: boolean;
	usedAt?: string;
	/** Where the owner gave the answer that counted. */
	answeredVia?: AnsweredVia;
}

/** Where the owner answered a request: on the Desk, or on its card in the conversation. */
export const answeredViaSchema = z.enum(["desk", "conversation"]);
export type AnsweredVia = z.infer<typeof answeredViaSchema>;

/** An approval request as the Desk lists it, with the title of what it is needed for. */
export interface DeskApproval {
	approval: ActionApproval;
	title: string;
}

/** A site request as the Desk lists it, with the title of what its turn worked for. */
export interface DeskSite {
	site: BlockedSite;
	title: string;
}

/**
 * One of the owner's standing rules for gated actions (ADR-0015). `pattern` matches a whole shell
 * command, where `*` stands for any text and `\*` for a star.
 * Never allow wins over Ask first, which wins over Allow.
 */
export interface ActionRule {
	id: string;
	effect: "ask" | "allow" | "deny";
	kind: GatedAction["kind"];
	pattern: string;
	createdAt: string;
}

/** What the reviewer made of an action: let it run, or ask the owner. */
export type Verdict = "allow" | "ask";

/** A shell command's run on the computer, as the bot that started it reads it. */
export interface ShellJob {
	job: string;
	state: "running" | "exited" | "killed" | "timed-out";
	exit: number | null;
	output: string;
	/** Whether `output` holds only the start and end of a long output. */
	truncated: boolean;
	/**
	 * The hosts shell traffic reached through the filter while the job ran: any bot's, since they
	 * share one shell user, so never fewer than its own. Null when the filter couldn't say.
	 */
	reached?: string[] | null;
	/** The hosts the filter refused while the job ran: its own requests, or a page in a tab. */
	blocked?: string[];
}

/** How a gated action went: the computer's answer once it ran, or why it didn't. */
export type GatedOutcome =
	| {
			ran: { status: 201; answer: ShellJob };
			/** What let it run: the owner's approval, which it spent; a rule; or the reviewer. */
			by: "approval" | "rule" | "review" | "retry";
			approval?: ActionApproval;
			rule?: ActionRule;
			/** It had started already, though its bot never heard so: nothing was sent again. */
			found?: true;
			/** How it ended was kept, but its output can no longer be read: `answer` has none. */
			ended?: true;
	  }
	/** The owner's Never allow rule. */
	| { refused: "denied"; rule: ActionRule }
	/** Nothing the owner set decides it, so the reviewer must, before it is sent again. */
	| { refused: "needs-review" }
	| {
			/**
			 * `needs-approval` raised a request the owner must answer; `awaiting-approval` waits on
			 * one already raised. `declined` and `expired` block the action for this task.
			 */
			refused: "needs-approval" | "awaiting-approval" | "declined" | "expired";
			approval: ActionApproval;
	  }
	/**
	 * `action`, the same command or an earlier one of its task, was sent and nobody can tell whether
	 * it ran. `uncertain` waits for the owner's word before
	 * another try; `not-again` means they said no.
	 */
	| { refused: "uncertain" | "not-again"; action: Pick<TaskAction, "id" | "command"> }
	| {
			/** `cancelled`: the owner cancelled the task, so nothing more runs for it. */
			refused: "not-an-action" | "not-a-member" | "stopped" | "cancelled";
			detail?: string;
	  }
	| { refused: "computer-refused"; status: number; approval?: ActionApproval; detail?: string };

/** A file a bot published from the shared computer (#91), as its turn keeps it, and when. */
export type Published = TurnPublication & { publishedAt: string };

/**
 * How a bot's publication of a file from the shared computer went (#91). Only an upload R2
 * confirmed answers `published`, with the owner's link, which works while the computer is stopped.
 */
export type PublishOutcome =
	| { published: Published }
	| {
			/** `upload-failed` leaves no link: the bot may publish the file again. */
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
	/** What the owner made the bot for, in their words. */
	role?: string;
}

/**
 * Where a delegated task stands. `pending` until its bot acknowledged it, `assigned` until that
 * bot's turn began. `completed`, `failed` and `cancelled` are final.
 */
export type TaskState =
	| "pending"
	| "assigned"
	| "running"
	| "waiting"
	| "stalled"
	| "completed"
	| "failed"
	| "cancelled";

/**
 * What a `waiting` task waits for: the owner's answer (`uncertain` names a `TaskAction`), the
 * subtasks its bot handed on, its requester to check the result that was proposed (ADR-0008),
 * which it is `checking` while its turn on that result runs and `overdue` once it never ruled, or
 * its bot to take up what the check returned.
 */
export type TaskWait =
	| { kind: "approval"; id: string }
	| { kind: "uncertain"; id: string }
	| { kind: "site"; host: string }
	| { kind: "subtasks" }
	| { kind: "check"; checking?: true; overdue?: true }
	| { kind: "return" };

/** Whether `waitsFor` waits on the owner's answer: an approval, an uncertain action or a site. */
export const waitsOnOwner = (
	waitsFor: TaskWait | undefined,
): waitsFor is Extract<TaskWait, { kind: "approval" | "uncertain" | "site" }> =>
	waitsFor?.kind === "approval" || waitsFor?.kind === "uncertain" || waitsFor?.kind === "site";

/**
 * A file a task's result must come with, published as `name`. Code checks it, and for a CSV that
 * its header holds `columns` and that it has exactly `rows` rows below the header.
 */
export interface FileRequirement {
	name: string;
	columns?: string[];
	rows?: number;
}

/** What the requester of a task said its result must meet. */
export interface Requirements {
	/** Checked by code. */
	files?: FileRequirement[];
	/** What takes judgment, each in one sentence. The requester checks them against evidence. */
	criteria?: string[];
}

/**
 * One criterion as a checker found it: the first is 1. `quote` is the evidence, word for word,
 * from `file` when it names one of the result's files.
 */
export interface Finding {
	criterion: number;
	met: boolean;
	quote: string;
	file?: string;
}

/** A requester's ruling on the result it reads in its turn `turn`. */
export interface Judgement {
	turn: string;
	accept: boolean;
	/** What the result still lacks, when it isn't accepted. */
	missing?: string;
	findings?: Finding[];
}

/** How the check of a result came out. `failed`: incomplete, and returned too often already. */
export type CheckOutcome = "accepted" | "returned" | "failed";

/** The ruling on the result delivered as `delivery`, kept so the same one is never made twice. */
export interface TaskVerdict {
	delivery: string;
	outcome: CheckOutcome;
	at: string;
	missing?: string[];
	findings?: Finding[];
}

/** The owner's answer about an uncertain action: one further try, or none. Never a standing rule. */
export type UncertainAnswer = "once" | "declined";

/**
 * A command a task ran on the computer, or may have: `unknown` when nobody could confirm it, and
 * `stopped` when the owner's cancellation cut it short, so nobody can tell how far it got.
 */
export interface TaskAction {
	id: string;
	/** The task it was sent for. */
	task: string;
	command: string;
	outcome: "confirmed" | "stopped" | "unknown";
	sentAt: string;
	/** Whether the computer said it started, even if it never said how it went. */
	started: boolean;
	exit?: number | null;
	/** When it became uncertain. */
	lostAt?: string;
	answer?: UncertainAnswer;
	answeredAt?: string;
	answeredVia?: AnsweredVia;
}

/** The owner's answer about uncertain action `id`, as the bot whose `turn` waits for it is told. */
export interface AnsweredAction {
	id: string;
	bot: string;
	turn: string;
	command: string;
	answer: UncertainAnswer;
}

/**
 * What a task may act on: the owner's own `message`, in turn `turn` of bot `bot`, which led to
 * it. A subtask inherits this origin. Only steers read from the owner can add to its words.
 */
export interface TaskAuthority {
	bot: string;
	turn: string;
	message: string;
}

/** A file published for a task, from `path` on the computer, in its bot's turn `turn`. */
export interface TaskFile extends TurnPublication {
	path: string;
	turn: string;
}

/**
 * A result put forward for a task, which nobody has checked. `operation` names it, so the same
 * one proposed again changes nothing: for a turn's own result it is the turn's ID.
 */
export interface ProposedResult {
	operation: string;
	/** The bot's turn it came from. */
	turn: string;
	/** What the bot says it found or made. */
	text: string;
}

/** The result a task's bot proposed last, with the task's files then. */
export interface TaskResult extends ProposedResult {
	files: TaskFile[];
	at: string;
	/** The delivery to the requester, and the turn it reads the result in. */
	delivery: string;
}

/**
 * Who said something, by the Workspace's record, never by what it says: the owner, or one of the
 * workspace's bots.
 */
export type Sender = "owner" | Member;

/**
 * One entry on the team timeline, as the Workspace records it: who sent what to whom, never
 * edited after. A bot's brief is recorded as that bot's, whatever it claims.
 */
export type TimelineRecord = { id: string; at: string } & (
	| {
			kind: "message";
			from: Sender;
			to: Sender;
			/** Where it was said: a bot's own conversation with the owner. */
			place: { kind: "direct"; bot: Member };
			text: string;
	  }
	| {
			kind: "assigned";
			from: Member;
			to: Member;
			task: string;
			/** A specialist handing part of its own task on, rather than Ditto assigning one. */
			subtask: boolean;
	  }
	| {
			kind: "result";
			from: Member;
			to: Member;
			task: string;
			files: string[];
			/** What the bot that asked for the work made of it, once it ruled. */
			verdict?: { kind: "verified" | "returned"; note: string };
	  }
	| {
			kind: "thread-message";
			from: Sender;
			/** Everyone else in the thread when it was said. */
			to: Sender[];
			thread: ThreadRef;
			text: string;
	  }
	| { kind: "thread-stopped"; thread: ThreadRef; stop: ThreadStopRecord }
);

/** A group thread as a message in it names it: its name, and its bots when it was said. */
export interface ThreadRef {
	id: string;
	name?: string;
	members: Member[];
}

/** A conversation between the owner and the bots they chose for it. */
export interface GroupThreadRecord extends ThreadRef {
	createdAt: string;
	/** Its latest message, for the sidebar. */
	last?: { from: Sender; text: string };
	/** Why a bot stopped the thread, until the owner writes there again. */
	stop?: ThreadStopRecord;
}

/**
 * A bot hit a thread limit: bots answering each other `MAX_THREAD_HOPS` times without the owner,
 * `MAX_THREAD_RATE` bot-to-bot messages within a minute, or work from the thread handed on past
 * `MAX_TASK_DEPTH`. Nothing bots say there reaches another bot until the owner writes again.
 */
export type ThreadStopRecord = { bot: Member; at: string } & (
	| { kind: "hops"; with: Member; count: number }
	| { kind: "rate"; count: number }
	| { kind: "depth"; task: string; max: number }
);

/** What a group thread records, in order: a message, or the owner changing who is in it. */
export type ThreadEntry = { id: string; seq: number; at: string } & (
	| { kind: "message"; from: Sender; text: string }
	| { kind: "started"; members: Member[] }
	| { kind: "added"; bot: Member }
	/** `deleted` when the bot left because the owner deleted it. */
	| { kind: "removed"; bot: Member; deleted?: boolean }
);

/** A group thread with everything said in it, oldest first. */
export interface ThreadView extends GroupThreadRecord {
	entries: ThreadEntry[];
}

/** A message said in a group thread, as a bot reads it. */
export interface ThreadPost {
	id: string;
	from: Sender;
	text: string;
	at: string;
}

/**
 * One group thread message on its way to one of the thread's bots, through the Workspace's
 * outbox. Its ID is the message's, which the bot's turn takes, so a retried delivery is one turn.
 */
export interface ThreadDelivery extends ThreadPost {
	thread: ThreadRef;
	/** What was said before it that the bot hasn't read yet, such as before it joined. Oldest first. */
	earlier: ThreadPost[];
	/** The owner's latest words in the thread up to it: all that authorises anything there. */
	owner?: string;
	/**
	 * Set on a delivery that only catches the bot up, ahead of thread message `catchUpFor`: more
	 * was unread before that message than one delivery carries. It holds no message of its own
	 * (its sender and time are that message's) and starts no reply.
	 */
	catchUpFor?: string;
	/** How many unread messages before `earlier` went ahead of it to catch the bot up. */
	caughtUp?: number;
}

/** A bot's reply in a group thread, as it reports it: once by its turn. */
/** Why the owner's change to a thread didn't happen: there is no such thread, or why not. */
export type ThreadRefused = { missing: true } | { refused: string };

export interface ThreadReply {
	thread: string;
	turn: string;
	text: string;
}

export const threadReplySchema: z.ZodMiniType<ThreadReply> = z.object({
	thread: z.string(),
	turn: z.string(),
	text: z.string(),
});

/** An owner's direct message to a bot, as that bot reports it to the timeline. */
export interface SaidToBot {
	/** The message's ID in the bot's conversation, which records it once. */
	id: string;
	text: string;
	at: string;
}

export const saidToBotSchema: z.ZodMiniType<SaidToBot> = z.object({
	id: z.string(),
	text: z.string(),
	at: z.string(),
});

/** A piece of work one bot handed another, as the Workspace keeps it. */
export interface DelegatedTask {
	id: string;
	title: string;
	/** What the requester asked for, in its own words: not the owner's. */
	brief: string;
	state: TaskState;
	waitsFor?: TaskWait;
	requester: Member;
	/** The one bot responsible for it. */
	bot: Member;
	parent?: string;
	/** 1 for a task Ditto assigned, and one more for each hand-over below it. */
	depth: number;
	authority: TaskAuthority;
	requires: Requirements;
	/** The files published for it, the newest from each path. */
	files: TaskFile[];
	result?: TaskResult;
	verdict?: TaskVerdict;
	/** How often a result of it was returned. */
	returns: number;
	createdAt: string;
	updatedAt: string;
}

/** A change to a task worth telling the owner, as the task stood then. */
export interface TaskUpdate {
	id: string;
	at: string;
	state: TaskState;
	waitsFor?: TaskWait;
	files?: TurnPublication[];
	/** What its result lacked, when it was returned or failed for that. */
	missing?: string[];
}

/** A task as the owner's page shows it, with every task under it and what it reported. */
export interface TaskView extends Pick<
	DelegatedTask,
	"id" | "title" | "bot" | "state" | "waitsFor"
> {
	subtasks: Pick<DelegatedTask, "id" | "title" | "bot" | "requester" | "state" | "waitsFor">[];
	/** Once it is cancelled, those published under it too. */
	files: TurnPublication[];
	/** What the result checked last lacked, while the task isn't done. */
	missing?: string[];
	/** Oldest first. */
	notices: TaskUpdate[];
	/** The approval requests raised for it or a task under it. */
	approvals: ActionApproval[];
	/** What it, and every task under it, did outside Ditto or may have, each task's in order. */
	actions: TaskAction[];
}

/** A task on its way to its bot. `id` names the delivery, and the turn the bot works on it in. */
export interface Assignment {
	id: string;
	task: string;
	title: string;
	brief: string;
	from: Member;
	depth: number;
	authority: TaskAuthority;
	/** Set when its bot had it before and stopped without a result. */
	again?: true;
	requires?: Requirements;
	/** Set when it comes back because its result lacked something, which the brief then ends with. */
	returned?: true;
	/**
	 * Set when the owner's message behind it was said in a group thread, which a hand-off past
	 * `MAX_TASK_DEPTH` stops.
	 */
	fromThread?: true;
}

/**
 * A proposed result on its way to the bot that asked for the work. `id` names the delivery, and
 * the turn the bot reads it in.
 */
export interface ReturnedResult {
	id: string;
	task: string;
	title: string;
	from: Member;
	text: string;
	files: TurnPublication[];
	authority: TaskAuthority;
	/**
	 * Set when there is no result: its bot stopped without one, which `text` says. `open` can be
	 * tried again; `over` was, as often as it may.
	 */
	stalled?: "open" | "over";
	/** What the reading bot asked for, which the result is checked against. */
	brief?: string;
	requires?: Requirements;
	/** What it lacks, when the task failed for that and there is nothing left to check. */
	failed?: string[];
	/** The task the reading bot works on itself, when this was a part of it. */
	within?: Omit<Assignment, "id" | "brief">;
}

/**
 * The turn a bot gives an order in: one the owner's `message` started, one on task `task`, or one
 * that word of a task woke, its result or its stall, whose authority the Workspace looks up.
 */
export type OrderingTurn = { id: string; steered?: TurnSteer[] } & (
	| { message: string }
	| { task: string }
	| { result: true }
);

/** An order for a new bot. `operation` names the order, so a replay is the same one. */
export interface BotOrder {
	operation: string;
	name: string;
	role?: string;
}

/** A bot's order to hand work on. `operation` names the order, so a replay is the same one. */
export interface AssignOrder {
	operation: string;
	/** The name of the bot to do it. */
	bot: string;
	title: string;
	brief: string;
	requires?: Requirements;
}

/** How long a task goes without progress before the Workspace looks after it (#102). */
export const TASK_QUIET_MS = 10 * 60_000;
/** How often the Workspace tries to get one quiet turn going again before it gives that turn up. */
export const MAX_REVIVALS = 2;
/** How often a stalled task, or a result nobody checked, is tried again before the task fails. */
export const MAX_RETRIES = 2;

/**
 * How a turn on a task stands when the Workspace looks after it: when it last got further, or
 * waits on its connection; `paused` on the owner; `over`; or `quiet`, though the bot was nudged.
 */
export type TurnStanding = { movedAt: number } | "paused" | "over" | "quiet";

/** How deep work may be handed on: Ditto to a specialist, and once more from there. */
export const MAX_TASK_DEPTH = 2;
/**
 * How many tasks Ditto starts on one message of the owner's, in their turn and in the turns their
 * results wake. Work returned or tried again, and subtasks, don't count.
 */
export const MAX_TASKS_PER_MESSAGE = 5;
/** The most specialists one workspace has. */
export const MAX_SPECIALISTS = 10;
/** The longest a bot's name and role, a task's title and its brief may be, in characters. */
export const BOT_NAME_LENGTH = 40;
export const BOT_ROLE_LENGTH = 80;
/** The longest a group thread's name and one message in it may be, in characters. */
export const THREAD_NAME_LENGTH = 80;
export const THREAD_MESSAGE_LENGTH = 8_000;
/** The most bot messages in a group thread since the owner last wrote there. */
export const MAX_THREAD_HOPS = 8;
/** The most bot-to-bot messages in a group thread within `THREAD_RATE_WINDOW_MS`. */
export const MAX_THREAD_RATE = 20;
export const THREAD_RATE_WINDOW_MS = 60_000;
/** A bot's name or role as Workspace keeps it, and checks against those limits: one line, its spaces collapsed. */
export const oneLine = (text: string) => text.trim().replace(/\s+/g, " ");
export const TASK_TITLE_LENGTH = 120;
export const TASK_BRIEF_LENGTH = 8_000;
/** The most of each kind a task requires, and the longest each, and its columns' names, may be. */
export const MAX_REQUIREMENTS = 10;
export const REQUIREMENT_LENGTH = 300;
export const MAX_COLUMNS = 50;
/** The longest a proposed result's text is kept, and what is asked for when one is returned. */
export const RESULT_LENGTH = 16_000;
export const MISSING_LENGTH = 2_000;
/** How often a task's result is returned before the task fails instead. */
export const MAX_RETURNS = 3;
/** How much of a published file a checker reads at once, in characters. */
export const READ_LENGTH = 16_000;

/** Part of a file a result came with. `next` is where the rest starts, when there is more. */
export interface ReadPart {
	text: string;
	next?: number;
}

/** An unfinished task tree a bot has a part in, by its root. Deleting the bot cancels all of it. */
export interface UnfinishedTask {
	id: string;
	title: string;
	/** What other bots are doing in it, which stops too. */
	others: { bot: string; title: string }[];
}

/**
 * What the owner is told before they delete a bot: how many files it published, which stay, and
 * the task trees that deleting it cancels.
 */
export interface Deletion {
	files: number;
	work: UnfinishedTask[];
}

/** The team as member `self` sees it, with the open tasks `self` handed on. */
export interface Team {
	self: Member;
	chiefOfStaff: ChiefOfStaff;
	specialists: Member[];
	/** The bots the owner deleted, whom its tasks and threads still name. */
	deleted: Member[];
	tasks: DelegatedTask[];
}

/** Test stage only: faults the object honours when TEST_HOOKS is on. */
export interface OpenFaults {
	failProjection?: boolean;
}

export interface WorkspaceRpc extends WorkspaceTestRpc {
	open(workspaceId: string, accountId: string, faults?: OpenFaults): Promise<OpenedWorkspace>;
	members(): Promise<Member[]>;
	/** The bots the owner deleted, by the names their work still shows. */
	deletedBots(): Promise<Member[]>;
	/** What deleting `bot` would meet, or null when no such specialist is on the team. */
	deletion(bot: string): Promise<Deletion | null>;
	/**
	 * Deletes specialist `bot` for the owner: ends its membership at once, then clears its data,
	 * again after a failure or a restart until all of it is gone. Deleted again, it changes nothing.
	 * Its work stops first: the task trees it has a part in are cancelled, and its turns and commands
	 * stop. Null when there is no such bot. Answers why not: Ditto never is, and with `shown`, the
	 * trees the owner was told of, not while it has a part in another.
	 */
	deleteBot(
		bot: string,
		shown?: string[],
	): Promise<{ deleted: Member } | { refused: string; work?: UnfinishedTask[] } | null>;
	reconcileBotList(): Promise<void>;
	/** The team as `bot` sees it, or null when it isn't a member. */
	team(bot: string): Promise<Team | null>;
	/**
	 * Creates the specialist `order` names, for the owner themself or for Ditto in a turn the owner
	 * started. The same order again answers the bot it made. Answers why not, to whoever asked.
	 */
	createBot(
		by: "owner" | { bot: string; turn: OrderingTurn },
		order: BotOrder,
	): Promise<{ created: Member } | { refused: string }>;
	/**
	 * Records `order` from `requester`'s `turn` as a task and sends it to its bot later, so the
	 * answer never waits for that bot to be free. The same order again answers the same task.
	 * Answers why not.
	 */
	assign(
		requester: string,
		order: AssignOrder,
		turn: OrderingTurn,
	): Promise<{ assigned: DelegatedTask } | { refused: string }>;
	/**
	 * Gives `task`, which `requester` handed on, back to its bot once it stalled, or sends its result
	 * to `requester` again once that went unchecked: at most `MAX_RETRIES` times. Answers why not.
	 */
	retryTask(
		requester: string,
		task: string,
	): Promise<{ retried: DelegatedTask } | { refused: string }>;
	/** `bot` began `turn` on the task it was assigned, or on a result it is to check. */
	taskStarted(bot: string, turn: string): Promise<void>;
	/**
	 * Proposes `result` for the task `bot` was given, with the files published for it, and wakes
	 * the bot that asked for the work. The one way a result enters, whoever noticed it. While work
	 * `bot` handed on is still out, the task waits for that instead. Proposed again, a task that is
	 * over, or one whose result already waits to be checked, changes nothing.
	 */
	proposeResult(bot: string, result: ProposedResult): Promise<void>;
	/** Records the owner's direct message `said` to `bot` on the team timeline, once by its ID. */
	recordMessage(bot: string, said: SaidToBot): Promise<void>;
	/** The team timeline, oldest first. Only the owner reads it, through the gateway. */
	timeline(): Promise<TimelineRecord[]>;
	/** The group threads, newest first. Only the owner reads them, through the gateway. */
	threads(): Promise<GroupThreadRecord[]>;
	/** Group thread `id` with everything said in it, or null when there is none. */
	thread(id: string): Promise<ThreadView | null>;
	/** The owner starts a group thread with bots `members`, once by `operation`. */
	startThread(order: {
		operation: string;
		members: string[];
		name?: string;
	}): Promise<{ started: GroupThreadRecord } | { refused: string }>;
	/** The owner says `text` in thread `id`, once by `operation`. Each of its bots is told. */
	sayInThread(
		id: string,
		said: { operation: string; text: string },
	): Promise<{ said: ThreadEntry } | ThreadRefused>;
	/** The owner adds `bot` to thread `id`, or removes it. A removed bot is told nothing more. */
	changeThread(
		id: string,
		change: { add: string } | { remove: string },
	): Promise<{ changed: ThreadView } | ThreadRefused>;
	/** `bot` replied in a thread with turn `reply.turn`: kept once, unless `bot` has left it. */
	replyInThread(bot: string, reply: ThreadReply): Promise<void>;
	/**
	 * Whether `bot` may start a turn from thread message `post` now: it started it already, or it has
	 * been in the thread since that message and no stop or removal took the message back. Asking
	 * changes nothing; `threadPostStarted` decides.
	 */
	threadPostLive(bot: string, post: string): Promise<boolean>;
	/**
	 * Whether `bot` starts its turn from thread message `post`: ask before storing the turn, and
	 * start it only on true. True holds the message for the turn, so no stop or removal takes it
	 * back after, and asking again answers true. False leaves the message as for one never
	 * delivered: unread, once the bot is added back, or dropped by the thread's stop.
	 */
	threadPostStarted(bot: string, post: string): Promise<boolean>;
	/**
	 * `bot` gave up thread message `post` without starting it: it is taken back now, for the bot to
	 * read with the next message it is sent. Changes nothing after `threadPostStarted` answered true.
	 */
	threadPostReleased(bot: string, post: string): Promise<void>;
	/**
	 * `bot`'s turn `turn` ended, on its task with nothing to propose, or on a result it read. A file
	 * it published for its task is proposed all the same; without one the task stalls, and the bot
	 * that asked for the work is told.
	 */
	endedWithoutResult(bot: string, turn: string): Promise<void>;
	/**
	 * Part of the file `name` that came with the result `bot` reads in its turn `turn`, from
	 * character `from`. Answers why not.
	 */
	readResultFile(
		bot: string,
		turn: string,
		name: string,
		from?: number,
	): Promise<ReadPart | { refused: string }>;
	/**
	 * Rules on the result `bot` reads in its turn: accepted, the task is completed; otherwise it
	 * goes back to the same specialist. Code refuses to accept one that lacks a required file, or a
	 * criterion backed by evidence that is in the work. The same turn's ruling again changes
	 * nothing. Answers why not.
	 */
	judge(
		bot: string,
		judgement: Judgement,
	): Promise<{ outcome: CheckOutcome } | { refused: string }>;
	/** The tasks `bot` handed on in the owner's turns, oldest first. */
	tasksOf(bot: string): TaskView[];
	/** Starts the computer on demand and records the hosts refused during this turn's page load. */
	openPage(bot: string, task: string, url: string): Promise<OpenedPage>;
	/**
	 * Takes one action on the screen `bot` holds in its turn `turn`, or takes a free one for it
	 * first, starting the computer on demand. The bot keeps it until `giveBackScreen`, or until
	 * another bot asks once it went five minutes without an action. A screen another bot used in
	 * between starts on a blank page and needs a read or navigation before input. With `lastAsk`,
	 * a bot that finds them all busy stops waiting.
	 */
	act(bot: string, turn: string, action: unknown, lastAsk?: boolean): Promise<ActedOnScreen>;
	/**
	 * Turn `turn` of `bot` ended or paused: the screen it held is free, its page left as it is, and
	 * it waits for none.
	 */
	giveBackScreen(bot: string, turn: string): Promise<void>;
	/**
	 * Takes gated `action` for member `bot`'s turn `turn` as ADR-0015 orders: the owner's rules,
	 * then an approval of that exact action, which it spends, then the reviewer's `verdict`; what
	 * none of these lets run asks the owner once. No verdict asks too; `unreviewed` refuses with
	 * `needs-review` instead. Only a permitted command starts the computer. Until
	 * `bot` has read how a command went, asking again finds it or reports it `uncertain` and never
	 * sends it twice. `call` names this try for `sent`.
	 */
	gated(
		bot: string,
		turn: string,
		action: unknown,
		verdict?: Verdict | "unreviewed",
		call?: string,
	): Promise<GatedOutcome>;
	/**
	 * How the command that `gated` sent as `call` in `bot`'s `turn` went, for a bot that lost the
	 * answer, or null when it sent none. Never sends anything.
	 */
	sent(bot: string, turn: string, call: string): Promise<GatedOutcome | null>;
	/**
	 * The command of the task of `bot`'s `turn` that nobody can tell the outcome of and the owner
	 * has yet to settle, which the task then waits for; null when there is none. For a bot
	 * restarted mid-turn, which no longer knows what it sent.
	 */
	uncertainIn(bot: string, turn: string): Promise<Pick<TaskAction, "id" | "command"> | null>;
	/**
	 * Shell command `job` as member `bot` reads it, once it ends or `wait` seconds pass; null when
	 * `bot` didn't start it or the computer no longer keeps it.
	 */
	job(bot: string, job: string, wait?: number): Promise<ShellJob | null>;
	/**
	 * Publishes a file in the bot's folder to R2 (#91), restoring its files on demand. One that
	 * succeeds in turn `turn` on a task belongs to that task.
	 */
	publish(bot: string, turn: string, path: unknown): Promise<PublishOutcome>;
	/**
	 * The site requests member `bot`'s turns raised: every page load the filter refused in a
	 * task, whatever its answer.
	 */
	siteRequests(bot: string): Promise<BlockedSite[]>;
	/** The approval requests member `bot`'s actions raised, whatever their answer. */
	approvalsOf(bot: string): ActionApproval[];
	/** The shared profile every bot follows, oldest first, forgotten facts the owner can still undo too. */
	sharedProfile(): Fact[];
	/** What every bot follows now, for member `bot`: the newest wording of each shared fact in use. */
	sharedPreferences(bot: string): string[];
	/**
	 * Adds member `bot`'s fact `origin`, `fact` with its source and versions, to the shared
	 * profile, because the owner asked for it in `bot`'s turn `turnId`. The same fact passed on
	 * again answers the shared fact it became the first time. Answers why not.
	 */
	share(
		bot: string,
		fact: MovedFact,
		turnId: string,
		origin: string,
	): Promise<{ shared: string } | { refused: string }>;
	/**
	 * The owner's change to shared fact `id`, as `BotRpc.changeFact` makes one to a bot's own.
	 * Null too while the fact is on its way back to its bot.
	 */
	changeSharedFact(id: string, change: FactEdit): { change: FactChange; facts: Fact[] } | null;
	/**
	 * Reverses the owner's change `id` to the shared profile while it is the latest, and its fact
	 * isn't on its way back to its bot.
	 */
	undoSharedChange(id: string): Fact[] | null;
	/**
	 * The owner's Undo on a share: gives shared fact `id` back to the bot that passed it on, as
	 * that bot's own, and takes it out of the profile. Answers the profile as it is then and the
	 * bot's own fact it went back to, or why the bot couldn't take it. Null when the profile has
	 * no such fact in use.
	 */
	unshare(id: string): Promise<{ facts: Fact[]; returned: string } | { refused: string } | null>;
}
