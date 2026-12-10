// The Workspace object's RPC surface, kept free of Worker imports so the browser-side
// program can type its binding without loading the class.

import type { Fact, FactChange, FactEdit, MovedFact } from "./bot-rpc.ts";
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

/** Why private sessions (restored logins, a signed-in computer) are unavailable. */
export type PrivateSessionsRefusal =
	/** No instance runs. */
	| "stopped"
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

export interface PrivateSessionsRefused {
	available: false;
	reason: PrivateSessionsRefusal;
	detail: string;
}

/**
 * Available while every site is allowed: the fence holds, but ADR-0004's restriction doesn't, so
 * any page the computer opens can act on the owner's signed-in accounts (ADR-0014).
 */
export interface PrivateSessionsWithEverySite {
	available: true;
	reason: "every-site";
	detail: string;
}

export type PrivateSessions =
	| { available: true }
	| PrivateSessionsWithEverySite
	| PrivateSessionsRefused;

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
	problem: { reason: PrivateSessionsRefusal; detail: string } | null;
}

/**
 * Who holds the shared computer's screen (#86, ADR-0007). Each take-over and hand-back starts a
 * new control generation, and an action or input sent under an earlier one never reaches the
 * display. `ready` once the owner's take-over has drained the bots' screen work, and before then
 * the owner has no input.
 */
export interface ScreenHold {
	generation: number;
	holder: "bot" | "owner";
	ready: boolean;
}

/**
 * Where the owner's input stands during their take-over (#87). Each take-over opens one input
 * socket: `unopened` until it does, `open` while it is, then `disconnected` once it closed, or
 * `restarted` once the computer under it did. Either way that tab has lost its input, and only a
 * reclaim, a new take-over from any of the owner's devices, gives them input again.
 */
export const OWNER_INPUTS = ["unopened", "open", "disconnected", "restarted"] as const;
export type OwnerInput = (typeof OWNER_INPUTS)[number];

/** Who holds the screen, and for the owner, where their input stands. */
export type ScreenStatus =
	| (ScreenHold & { holder: "bot" })
	| (ScreenHold & { holder: "owner"; input: OwnerInput });

export type ComputerStatus =
	| {
			computer: "stopped";
			privateSessions: PrivateSessions;
			screen: ScreenStatus;
			/** On its way back, as when its lifetime ended during the owner's take-over. */
			starting?: true;
			siteSessions: SiteSessions | null;
			files: FilesBackup | null;
	  }
	| {
			computer: "running";
			screen: ScreenStatus;
			/** The policy last sent to the instance, at its start or with a later change. */
			policy: ComputerPolicy | null;
			/** When the instance is destroyed regardless, as scheduled at start. */
			deadline: string | null;
			/** Null until the start's check is recorded. */
			isolation: IsolationCheck | null;
			privateSessions: PrivateSessions;
			siteSessions: SiteSessions | null;
			files: FilesBackup | null;
			/**
			 * Whether this instance got the backup back. Once `failed`, after a second try, it never
			 * backs up, so its changes are lost when it stops. Null until the start restores them.
			 */
			filesRestore: FilesRestore | null;
	  };

/**
 * The owner's site sessions the Workspace object keeps across instances (#89): the sites their
 * browser's cookies sign in to, and when they were last saved.
 */
export interface SiteSessions {
	savedAt: string;
	sites: string[];
}

/**
 * The last backup of the computer's working files in R2 (#90), which the next start restores:
 * what a lost computer can lose is everything changed since `savedAt`.
 */
export interface FilesBackup {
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
	| { refused: "stopped" | "not-a-page" | "not-a-member" }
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

/** How long a taken-over computer whose restart failed first waits before it is tried again. */
export const RESTART_RETRY_SECONDS = 15;

/** The longest a taken-over computer whose restarts keep failing waits between tries. */
const RESTART_RETRY_MAX_SECONDS = 5 * 60;

/** How long restarts of a taken-over computer may keep failing before it stays stopped. */
const RESTART_GIVE_UP_SECONDS = 30 * 60;

/**
 * Seconds until the next try at restarting a taken-over computer after `failures` tries in a row
 * failed, the first `failingFor` seconds ago: doubling from 15 s up to 5 min, or null once they
 * have failed for 30 min, when the computer stays stopped as after the owner's stop.
 */
export function nextRestartTry(failures: number, failingFor: number): number | null {
	if (failingFor >= RESTART_GIVE_UP_SECONDS) return null;
	const doubled = RESTART_RETRY_SECONDS * 2 ** Math.max(0, failures - 1);
	return Math.min(doubled, RESTART_RETRY_MAX_SECONDS);
}

/** The most characters one `type` sends, and the most steps one `scroll` takes. */
export const SCREEN_LIMITS = { typed: 500, scroll: 10 };

/** How a bot's action on its screen went: the page it shows after, or why it didn't run. */
export type ActedOnScreen =
	| {
			/**
			 * `taken-over` while the owner holds the screen, or when it changed hands after the
			 * action was sent; `read-first` when the bot hasn't read the screen since hand-back.
			 */
			refused: "stopped" | "not-a-member" | "not-an-action" | "taken-over" | "read-first";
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

/**
 * An action a bot takes on the shared computer only once it is reviewed (ADR-0015): the owner's
 * rules, then the reviewer, decide whether it runs or asks the owner to approve that exact action
 * (ADR-0009). Every bot with shell access shares the computer's signed-in sessions.
 */
export type GatedAction =
	| { kind: "shell"; command: string }
	/** Fills the owner's saved login for `origin` into the page on screen, only on that origin. */
	| { kind: "fill-login"; origin: string };

/**
 * The owner's approval of one execution of `action` in member `bot`'s turn `task`. `digest`
 * names that exact action, so a changed one is another request. `expired` once `expiresAt`
 * passed while it was approved and unused; a request waiting for the owner never expires.
 */
export interface ActionApproval {
	id: string;
	bot: string;
	task: string;
	action: GatedAction;
	digest: string;
	status: "pending" | "approved" | "declined" | "used" | "expired";
	askedAt: string;
	/** Once approved: when the approval lapses unused. A request waiting for an answer has none. */
	expiresAt?: string;
	answeredAt?: string;
	/** Approved with Always allow, which also kept a rule allowing the action. */
	always?: boolean;
	usedAt?: string;
}

/**
 * One of the owner's standing rules for gated actions (ADR-0015). `pattern` matches a whole shell
 * command, where `*` stands for any text and `\*` for a star; for a fill, an exact origin or `*`.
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
			ran: { status: number; answer: unknown };
			/** What let it run: the owner's approval, which it spent; a rule; or the reviewer. */
			by: "approval" | "rule" | "review";
			approval?: ActionApproval;
			rule?: ActionRule;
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
	| {
			/**
			 * `no-login` when the owner saved none for the origin, `not-approved-site` when the
			 * computer may not reach it, `wrong-page` when the screen shows another origin.
			 */
			refused:
				| "not-an-action"
				| "not-a-member"
				| "stopped"
				| "taken-over"
				| "no-login"
				| "not-approved-site"
				| "wrong-page";
			detail?: string;
	  }
	/** The computer refused it without taking it, so any approval it ran under stands. */
	| { refused: "computer-refused"; status: number; approval?: ActionApproval; detail?: string }
	/** A login goes into the computer only through the private-session gate. */
	| ({ refused: "private-sessions-unavailable" } & Omit<PrivateSessionsRefused, "available">);

/**
 * A bot's ask that the owner sign in to one site again (#89), one per task, as the Workspace
 * keeps it: `pending` until the owner hands the screen back (`done`) or answers Not now
 * (`declined`). Asked again in the same task, it is pending again.
 */
export interface SignInRequest {
	bot: string;
	task: string;
	origin: string;
	status: "pending" | "declined" | "done";
	askedAt: string;
}

/** Whether a bot's ask for a fresh sign-in waits for the owner, or why not. */
export type SignInAsked =
	| { waiting: true; request: SignInRequest }
	| { refused: "not-a-member" | "not-an-origin" | "stopped" }
	| ({ refused: "private-sessions-unavailable" } & Omit<PrivateSessionsRefused, "available">);

/**
 * How a bot's publication of a file from the shared computer went (#91). Only an upload R2
 * confirmed answers `published`, with the owner's link, which works while the computer is stopped.
 */
export type Published =
	| { published: { name: string; bytes: number; link: string; publishedAt: string } }
	| {
			/** `upload-failed` leaves no link: the bot may publish the file again. */
			refused:
				| "not-a-member"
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
}

/** Test stage only: faults the object honours when TEST_HOOKS is on. */
export interface OpenFaults {
	failProjection?: boolean;
}

export interface WorkspaceRpc extends WorkspaceTestRpc {
	open(workspaceId: string, accountId: string, faults?: OpenFaults): Promise<OpenedWorkspace>;
	members(): Promise<Member[]>;
	reconcileBotList(): Promise<void>;
	/**
	 * Loads `url`'s site on the running shared computer for member `bot`'s turn `task`, and
	 * records each host the filter refused meanwhile against that task. Never starts the computer.
	 */
	openPage(bot: string, task: string, url: string): Promise<OpenedPage>;
	/**
	 * Takes `action`, if it is one of the bounded few, for member `bot`'s turn `task` on the running
	 * shared computer's one screen (concurrent screens come later), which counts as use and so holds
	 * it. Never starts the computer. Refused while the owner holds the screen, and then `task` waits
	 * for the hand-back, which the bot is told of; after it, refused until the bot reads the screen.
	 */
	act(bot: string, task: string, action: unknown): Promise<ActedOnScreen>;
	/**
	 * Member `bot`'s turn `task` needs the owner to sign in to `origin` again (#89): it waits for
	 * the owner's next hand-back, which the bot is told of, as a take-over's refused action does.
	 */
	askToSignIn(bot: string, task: string, origin: unknown): Promise<SignInAsked>;
	/** The sign-in requests member `bot`'s turns raised, whatever their answer. */
	signInsOf(bot: string): SignInRequest[];
	/**
	 * Takes gated `action` for member `bot`'s turn `task` as ADR-0015 orders: the owner's rules,
	 * then an approval of that exact action, which it spends, then the reviewer's `verdict`; what
	 * none of these lets run asks the owner once. No verdict asks too; `unreviewed` refuses with
	 * `needs-review` instead, so the reviewer is asked only when its verdict counts. Never starts
	 * the computer.
	 * A refusal before the action reaches the computer, or the computer's own refusal of it,
	 * keeps the approval.
	 */
	gated(
		bot: string,
		task: string,
		action: unknown,
		verdict?: Verdict | "unreviewed",
	): Promise<GatedOutcome>;
	/**
	 * Shell command `job` as member `bot` reads it, once it ends or `wait` seconds pass; null when
	 * `bot` didn't start it or the computer no longer keeps it.
	 */
	job(bot: string, job: string, wait?: number): Promise<ShellJob | null>;
	/**
	 * Publishes the file at `path` in member `bot`'s folder on the running shared computer, for its
	 * turn `task`, to the workspace's private files in R2 (#91). Never starts the computer.
	 */
	publish(bot: string, task: string, path: unknown): Promise<Published>;
	/** Whether the owner holds the screen, so no bot may observe it, screenshots included. */
	screenHeld(): boolean;
	/**
	 * The site requests member `bot`'s turns raised: every page load the filter refused in a
	 * task, whatever its answer.
	 */
	siteRequests(bot: string): Promise<BlockedSite[]>;
	/** The approval requests member `bot`'s actions raised, whatever their answer. */
	approvalsOf(bot: string): ActionApproval[];
	/** The shared profile every bot follows, oldest first, forgotten facts the owner can still undo too. */
	sharedProfile(): Fact[];
	/** What every bot follows now: the newest wording of each shared fact in use. */
	sharedPreferences(): string[];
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
