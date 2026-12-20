// The Bot object's RPC surface, kept free of Worker imports like `workspace-rpc.ts`.

import type { Rpc } from "@cloudflare/workers-types";

import type { Fault } from "./credentials-rpc.ts";
import type { Pair } from "./lib/model-access.ts";
import type { BotTestRpc } from "./lib/test-stage.ts";
import type {
	ActionApproval,
	AnsweredAction,
	Assignment,
	BlockedSite,
	Member,
	ReadSiteList,
	ReturnedResult,
	TaskView,
	ThreadDelivery,
	ThreadRef,
	TurnStanding,
} from "./workspace-rpc.ts";

/**
 * `interrupted`: the connection failed mid-turn, and the turn waits to resume on its pair.
 * `paused`: the shared computer was blocked from a site, and the turn waits for the owner's
 * answer to its site request.
 */
export type TurnStatus = "running" | "completed" | "stopped" | "failed" | "interrupted" | "paused";

/** An approval request a turn's action raised (ADR-0015), and where in the reply it was made. */
export interface TurnApproval {
	id: string;
	at: number;
}

/** An owner's message steered into a running turn, and where in the reply the bot read it. */
export interface TurnSteer {
	id: string;
	message: string;
	at: number;
}

/** A file a turn published: its name, its size in bytes, and the owner's link to it. */
export interface TurnPublication {
	name: string;
	bytes: number;
	link: string;
}

/**
 * A site request a turn raised: the host the filter blocked, the page the bot was loading, which
 * an answer loads again, and where in the reply the request was made.
 */
export interface TurnSiteRequest {
	host: string;
	url: string;
	at: number;
}

/** A turn as the Bot records it: one message in, one reply out, on the pair it started with. */
export interface Turn {
	id: string;
	pair: Pair;
	/** What it answers: the owner's message, the brief of `assignment`, or the text of `result`. */
	message: string;
	/** The task it works on, when another bot started it. Its `message` is then that bot's. */
	assignment?: Omit<Assignment, "id" | "brief">;
	/** The result it reads, when work this bot handed on came back. Its `message` is that bot's. */
	result?: Omit<ReturnedResult, "id" | "text" | "within">;
	/**
	 * The group thread it answers, when a message there started it: who said `message`, by the
	 * Workspace's record. Its reply goes to the thread.
	 */
	thread?: ThreadRef &
		Pick<ThreadDelivery, "from" | "earlier" | "owner" | "catchUpFor" | "caughtUp">;
	/** What it proposed as the result of its task, in place of its whole reply. */
	proposed?: string;
	reply: string;
	status: TurnStatus;
	/** Why an interrupted turn stopped. Kept once it resumes, so its card can settle. */
	interruption?: Fault["state"];
	/** The site requests it raised, in order. The Workspace keeps each one's state. */
	siteRequests?: TurnSiteRequest[];
	/** Only these hosts caused the current pause. Older cards remain visible and undoable. */
	waitsForSites?: string[];
	/**
	 * Paused on this approval request (ADR-0015), or on this uncertain action of its task: it
	 * carries on once the owner answers it.
	 */
	waitsForApproval?: string;
	/** The approval requests it raised, in order. The Workspace keeps each one's state. */
	approvals?: TurnApproval[];
	/** The owner's messages it read mid-reply, in the order it read them (#112). */
	steered?: TurnSteer[];
	/** The files it published (#91), in order: only those whose upload succeeded. */
	publications?: TurnPublication[];
	/**
	 * The first thing it took in that isn't the owner's word. What it saves from then on keeps
	 * that source, and it can share nothing, even once it carries on after a pause.
	 */
	read?: Untrusted;
	/** How much of the reply Ditto's log holds already: a turn that paused logged it so far. */
	logged?: number;
	startedAt: string;
	endedAt?: string;
	/** What the sending page called its message before it had an ID, so a page that missed its start still finds it. */
	key?: string;
	/** The preferences this turn passed to Ditto for the shared profile, as the owner asked in it, in order. */
	shares?: TurnShare[];
	/** The one preference a turn passed on, as turns kept it before they kept `shares`. */
	shared?: TurnShare;
	/**
	 * The shared preferences the reply followed, each in its profile wording: the model said so
	 * through a tool during the turn, naming one the turn was given.
	 */
	followed?: Followed[];
}

/**
 * A preference turn passed on: `text` as it went, kept as fact `factId` of the shared profile,
 * moved from the bot's own fact `from`. `returned` is the bot's own fact it went back to once the
 * owner undid the share.
 */
export interface TurnShare {
	factId: string;
	text: string;
	from?: string;
	returned?: string;
}

/** The preferences turn `turn` passed on, whether it kept them as `shares` or as `shared`. */
export const sharesOf = (turn: Pick<Turn, "shares" | "shared">): TurnShare[] =>
	turn.shares ?? (turn.shared ? [turn.shared] : []);

/** A shared preference a reply followed, and what the reply did about it, in a few words. */
export interface Followed {
	text: string;
	how: string;
}

/** An owner's message waiting behind a turn. Its turn takes the same ID. */
export interface Queued {
	id: string;
	message: string;
	queuedAt: string;
	/** What the sending page called it before it had an ID. */
	key?: string;
	/**
	 * The running turn it was steered into, which hasn't read it yet, or the turn still starting
	 * that it reaches once the turn does. It stays queued until that turn reads it, so a turn that
	 * ends or never starts first leaves it to run in order.
	 */
	steering?: string;
}

/** The turns a page asked after, with what still waits: the unfinished turn and the queue. */
export interface Pending {
	turns: Turn[];
	unfinished: string | null;
	queue: Queued[];
}

/**
 * A page of the bot's lifetime conversation: its turns, oldest first. `earlier` is where the
 * page before starts, or null once this page starts the conversation. Messages still queued
 * have no turn yet, so they are in `Pending`, not here.
 */
export interface History {
	turns: Turn[];
	earlier: number | null;
}

/** One message in Ditto's log of a conversation, under an ID that never changes. */
export interface LoggedMessage {
	id: string;
	turnId: string;
	/**
	 * `requester` is another bot: one that assigned this one a task, or returned a result. `member`
	 * is another bot that wrote in a group thread with this one.
	 */
	speaker: "owner" | "requester" | "member" | "bot";
	text: string;
	at: string;
}

/** A message a search of the log found, with where its exchange starts. */
export interface FoundMessage extends LoggedMessage {
	/** The log position of the message that opens its exchange. */
	position: number;
}

/** What a search of the bot's conversation found, newest first. */
export interface Found {
	messages: FoundMessage[];
}

/** One message of the conversation as the model sees it, as its text. */
export interface TranscriptMessage {
	role: "user" | "assistant";
	text: string;
}

/** What a search looks for in `query`: quote marks around the whole of it only mark a phrase. */
export const searched = (query: string) => query.trim().replace(/^["“”](.+)["“”]$/u, "$1");

/** The most facts a bot uses at once: every one goes to the model with each request. */
export const FACT_LIMIT = 40;

/** The longest one fact may be, in characters. */
export const FACT_LENGTH = 400;

/** The most an owner's message to a bot may hold, so one request can't fill the turn record. */
export const MESSAGE_LENGTH = 32_000;

/** Content received from outside the owner's messages. */
export type Untrusted =
	| { kind: "computer" }
	| { kind: "site"; host: string }
	| { kind: "email"; from: string }
	| { kind: "bot"; bot: string };

/** Names the source when a bot recalls or reviews outside content. */
export function refOf(source: Untrusted | { kind: "message" }): string {
	switch (source.kind) {
		case "computer":
			return "the shared computer";
		case "site":
			return source.host;
		case "email":
			return source.from;
		case "bot":
			return source.bot;
		case "message":
			return "";
	}
}

/**
 * Where a fact or a memory file came from, at `at`: what the owner said in turn `turnId`, or
 * something untrusted, which names the turn that read it when one did.
 */
export type FactSource = (
	| { kind: "message"; turnId: string }
	| (Untrusted & { turnId?: string })
) & { at: string };

/** The longest one memory file may be, in characters. */
export const FILE_LENGTH = 8_000;

/** The longest a memory file's name may be, in characters. */
export const FILE_NAME_LENGTH = 100;

/** The most memory files one bot keeps. */
export const FILE_LIMIT = 200;

/**
 * Something a search of the bot's memory found: a fact, with its current text, or a memory
 * file, with the text around the match. Unverified: not the owner's word.
 */
export type MemoryMatch = { source: FactSource; unverified: boolean } & (
	| { kind: "fact"; id: string; text: string }
	| { kind: "file"; name: string; text: string; updatedAt: string }
);

/** One version of a fact: who made it and how, and when. */
export interface FactVersion {
	text: string;
	/** `saved` by the bot; `edited` or `restored` by the owner; `tidied` by an idle tidy-up. */
	how: "saved" | "edited" | "restored" | "tidied";
	at: string;
}

/**
 * How a fact reached the shared profile: bot `by`, which the owner said it to, passed it to Ditto
 * when the owner asked for it to apply to every bot, in turn `turnId`.
 */
export interface FactShare {
	by: { id: string; name: string };
	turnId: string;
	at: string;
}

/**
 * Something a bot remembers, with every version it has had, oldest first: the last is what the
 * bot uses. `scope` is who it is for: `bot`, only the bot that keeps it; `team`, every bot of the
 * workspace, from its shared profile.
 */
export interface Fact {
	id: string;
	scope: "bot" | "team";
	/** Where it was first given, in the conversation of `shared.by` when it is shared. */
	source: FactSource;
	/** For the shared profile: who passed it on, on the owner's word. */
	shared?: FactShare;
	/** Not the owner's word, so the bot doesn't use it until the owner confirms it. */
	unverified: boolean;
	/** Forgotten by the owner, and kept only while the owner can still undo that. */
	forgotten: boolean;
	versions: FactVersion[];
}

/** A fact as it moves between a bot's memory and the shared profile: where it came from, and every version. */
export type MovedFact = Pick<Fact, "source" | "versions">;

/** A change the owner made to fact `factId`, which `id` names for Undo. */
export interface FactChange {
	id: string;
	factId: string;
	kind: "edited" | "restored" | "confirmed" | "forgotten";
}

/** One `data:` line of a turn's SSE stream. */
export type TurnEvent =
	| { type: "start"; turnId: string; pair: Pair }
	| { type: "delta"; text: string }
	| { type: "end"; status: Exclude<TurnStatus, "running"> };

/**
 * One frame of a bot's conversation socket, which every open page holds. On joining, a page
 * gets `sync`: the conversation's newest page, the turns it asked after, the unfinished turn,
 * the queue and the site requests the bot's turns raised. Then each change as it happens: a turn
 * as it now stands, more of a reply from position `at`, a message queued. `key` is what the
 * sending page called the message before it had an ID. A site request as the Workspace now keeps
 * it, once it is answered or undone on any device. A page skips a type it doesn't know, so other
 * kinds of event can join the stream.
 */
export type ConversationEvent =
	| ({
			type: "sync";
			/** The workspace's bots, so a page away when one was created still finds it. */
			members?: Member[];
			/** The bots the owner deleted, so a page drops them and can still name them. */
			deleted?: Member[];
			siteRequests?: BlockedSite[];
			approvals?: ActionApproval[];
			tasks?: TaskView[];
			/** What Stop gave back that the owner hasn't sent from the bot's field yet. */
			unsent?: Queued[];
	  } & Pending)
	| { type: "turn"; turn: Turn; key?: string }
	| { type: "delta"; turnId: string; at: number; text: string }
	| { type: "queued"; queued: Queued; key?: string }
	/** Stop took these queued messages back to the owner's field: none of them runs. */
	| { type: "unsent"; unsent: Queued[] }
	/** The owner sent or discarded these messages Stop gave back: no field should hold them now. */
	| { type: "unsentTaken"; ids: string[] }
	| { type: "site"; request: BlockedSite }
	/** One of the bot's approval requests was raised or answered (ADR-0015). */
	| { type: "approval"; approval: ActionApproval }
	/** A task the bot handed on changed, sent whole as the Workspace keeps it now. */
	| { type: "task"; task: TaskView }
	/** The bot created `bot`, which joins the team the page lists. */
	| { type: "member"; bot: Member };

/** Why a turn didn't start: no usable model for the account, or a pasted list being read. */
export type TurnRefusal = "no-model" | "busy";

/**
 * How a Resume on a new pair went: `resumed` once the turn is on its way, a repeat included;
 * `refused` when that pair can't take it now; `unknown` when the bot has no such turn.
 */
export type ResumeAnswer = "resumed" | "refused" | "unknown";

/** What the object of a deleted bot answers every call with. */
export const BOT_ERASED = "This bot was deleted.";

/** Work a bot hasn't finished: a turn runs, messages wait, or a turn waits on someone else. */
export type BotWork = "replying" | "queued" | "answer" | "connection";

export interface BotRpc extends Rpc.DurableObjectBranded, BotTestRpc {
	/**
	 * Starts a turn on the bot's override, or else `accountId`'s default pair, and answers its
	 * SSE stream of `TurnEvent`s. Open pages see it on the conversation socket, under `key`.
	 * Refuses before any upstream call when the bot's pair names no usable connection, even
	 * behind waiting work. Otherwise queues the message while a turn runs or waits on its
	 * connection, or its connection has a fault. With `steer`, a message queued behind a running
	 * turn is steered into it as `steer()` does. `takes` names the messages Stop gave back that the
	 * owner's field held when they sent it: the bot lets them go in the same write that takes it.
	 */
	send(
		accountId: string,
		message: string,
		key?: string,
		steer?: boolean,
		takes?: string[],
	): Promise<
		{ stream: ReadableStream<Uint8Array> } | { queued: string } | { refused: TurnRefusal }
	>;
	/**
	 * Resumes the unfinished turn on its own pair, then runs the queue in order. Credentials
	 * calls it once the connection the bot waits on answers again.
	 */
	recover(accountId: string): Promise<void>;
	/**
	 * Moves the interrupted turn `turnId` onto `pair` and resumes it there with its reply so far,
	 * then runs the queue. Only the owner's explicit Resume calls it: nothing else moves a turn.
	 */
	resumeOn(accountId: string, turnId: string, pair: Pair): Promise<ResumeAnswer>;
	/** The turns named by `ids`, the unfinished turn and the queue. */
	pending(ids: string[]): Promise<Pending>;
	/**
	 * The page of the conversation before position `before`, or its newest page. With `reach`,
	 * the page goes back at least to position `reach`, such as a search match's.
	 */
	history(before: number | null, reach?: number): Promise<History>;
	/** The messages of the bot's own conversation, as first written, that hold `query`. */
	search(query: string): Promise<Found>;
	/**
	 * Hands queued message `id` to the running turn, which reads it at its next step, or to the
	 * turn still starting, once it does. It stays queued until then. False when no turn runs or
	 * starts, its turn is ending, or no such message waits.
	 */
	steer(id: string): Promise<boolean>;
	/**
	 * Stops turn `turnId` (its ID, or the sending page's key for it) when it is the one running,
	 * and aborts its upstream request. Every message still queued, steered ones the turn hasn't
	 * read included, leaves the queue, so the owner sends it again if they want it: nothing runs
	 * by itself after a Stop. Answers every message Stop gave back that the owner hasn't sent from
	 * the bot's field since, so a Stop asked again once its turn is over stops nothing and still
	 * answers them.
	 */
	stop(turnId: string): Promise<Queued[]>;
	/** The owner discarded messages `ids` Stop gave back: the bot lets them go, and no page keeps them. */
	discardUnsent(ids: string[]): Promise<void>;
	/** The pair this bot uses in place of the account default, or null when it inherits it. */
	override(): Promise<Pair | null>;
	/**
	 * Sets the bot's own pair from its next turn on, or null to inherit the default. False when
	 * the pair names no connection of `accountId`, or a model it doesn't offer.
	 */
	chooseOverride(accountId: string, pair: Pair | null): Promise<boolean>;
	/** Everything the bot remembers, oldest first, forgotten facts the owner can still undo too. */
	memory(): Fact[];
	/**
	 * The owner's change to fact `id`: new wording (`edit`, at most `FACT_LENGTH` characters),
	 * an older version back (`restore`), `confirm` an unverified one, or `forget`. Applies from
	 * the bot's next request. Editing an unverified fact confirms it with the owner's words. Null
	 * when the bot has no such fact in use, or no such version, or nothing to confirm, or the fact
	 * is on its way to the shared profile.
	 */
	changeFact(id: string, change: FactEdit): { change: FactChange; facts: Fact[] } | null;
	/**
	 * Reverses the owner's change `id` while it is still the latest, and its fact isn't on its way
	 * to the shared profile. Null when it can't.
	 */
	undoFactChange(id: string): Fact[] | null;
	/** The facts in use and the memory files that hold `query` as written, ignoring case. */
	searchMemory(query: string): MemoryMatch[];
	/**
	 * The Workspace's word that site request `request`, raised in one of this bot's turns,
	 * changed. Open pages see it. Once answered, the paused turn carries on, on `accountId`'s
	 * grant: after an allow it loads the page again first. Answers whether the turn is paused on it.
	 */
	siteRequestChanged(accountId: string, request: BlockedSite): Promise<boolean>;
	/** The owner answered `approval`, which one of the bot's tasks may be paused on. */
	approvalAnswered(accountId: string, approval: ActionApproval): Promise<void>;
	/** The owner said whether uncertain action `answered` may be tried once more. */
	uncertainAnswered(accountId: string, answered: AnsweredAction): Promise<void>;
	/** Why this bot can't take a task on `accountId`'s models now, or null when it can. */
	whyNoTasks(accountId: string): Promise<string | null>;
	/**
	 * Takes `assignment` into the bot's inbox, where it waits until the bot is free and the owner's
	 * own messages have run. Taken again, it changes nothing.
	 */
	assigned(accountId: string, assignment: Assignment): Promise<void>;
	/** Takes `result`, of a task this bot handed on, into its inbox as `assigned` does. */
	resultReturned(accountId: string, result: ReturnedResult): Promise<void>;
	/** Takes a group thread message into the inbox as `assigned` does. Taken again, it changes nothing. */
	threadMessage(accountId: string, delivery: ThreadDelivery): Promise<void>;
	/**
	 * The owner cancelled the tasks this bot had `turns` for: none of them begins, goes on or
	 * carries on again. That includes a turn checking a result of the task, which stops as its
	 * task does. A turn of the owner's own is never among them.
	 */
	withdraw(turns: string[]): Promise<void>;
	/** Each kind of work this bot hasn't finished. */
	unfinishedWork(): Promise<BotWork[]>;
	/**
	 * Deletes everything this bot keeps and closes its pages' sockets. Always rejects with
	 * `BOT_ERASED`, as every call does from then on: nothing is written to the emptied object.
	 */
	erase(): Promise<void>;
	/**
	 * Looks after `turnId`, which the Workspace gave this bot, and gets it going again when nothing
	 * moved for `quietMs`: an eviction cut it off, its model went silent, or the word that it ended
	 * was lost. It is always the same turn that carries on. With `giveUp` the turn is ended instead.
	 */
	lookAfter(
		accountId: string,
		turnId: string,
		look: { quietMs: number; giveUp: boolean },
	): Promise<TurnStanding>;
	/** A task this bot handed on changed. Open pages see it. */
	taskChanged(task: TaskView): void;
	/**
	 * Reads the owner's pasted `text` into exact sites with one call to the bot's model. Nothing
	 * is allowed by it: the owner confirms the sites first. Answers why it couldn't.
	 */
	readSiteList(accountId: string, text: string): Promise<ReadSiteList | { refused: string }>;
	/**
	 * The owner's Share again: passes fact `id`, the owner's own, to Ditto for the shared profile,
	 * on the card of turn `turnId` that shared it before. Asked again, from any page, it answers
	 * the same shared fact. Null when the bot has no such fact in use, or no such turn.
	 */
	shareFact(id: string, turnId: string): Promise<{ shared: string } | { refused: string } | null>;
	/**
	 * Keeps `fact`, shared fact `sharedId`, again as the bot's own, once the owner undid its share
	 * from turn `turnId`, and marks that turn's card. Only the workspace calls it, as it takes the
	 * fact out of the profile. Called again for the same shared fact, it answers the fact it kept
	 * the first time.
	 */
	takeBack(
		sharedId: string,
		fact: MovedFact,
		turnId: string,
	): Promise<{ kept: string } | { refused: string }>;
	/**
	 * The owner let idle bots tidy their memory on `accountId`'s connections: the bot's tidy-up is
	 * made due an hour from now, unless one is due already.
	 */
	idleSoon(accountId: string): Promise<void>;
}

/** What the owner does to one fact. */
export type FactEdit =
	| { edit: string }
	| { restore: number }
	| { confirm: true }
	| { forget: true };
