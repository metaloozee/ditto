// The Desk's live feed: every bot's approval requests, site requests and the tasks with an
// uncertain action, sent whole to each open Desk socket on every change, so a page that joins or
// rejoins needs nothing else to be right.
import type { Turn } from "./bot-rpc.ts";
import type { AuthEnv } from "./lib/auth.ts";
import type {
	ActionApproval,
	BlockedSite,
	DeskApproval,
	DeskSite,
	Member,
	TaskView,
} from "./workspace-rpc.ts";

const TAG = "desk";

/** What a turn works for, as its conversation names it. */
const subjectOf = (turn: Turn) => (turn.result ?? turn.assignment)?.title ?? turn.message;

/** What the Desk lists, read from the Workspace whenever a frame is made. */
export interface DeskSources {
	deletedBots: () => Promise<Member[]>;
	approvals: () => ActionApproval[];
	/** Every bot's site requests. */
	sites: () => BlockedSite[];
	/** Ditto's tasks that sent a command nobody could confirm, with their subtasks. */
	tasks: () => TaskView[];
	/** The title of delegated task `task`. */
	taskTitle: (task: string) => string | undefined;
	/** The title of the delegated task `bot` works on in turn `turn`. */
	turnTitle: (bot: string, turn: string) => string | undefined;
}

export class DeskFeed {
	readonly #ctx: DurableObjectState<{}>;
	readonly #bots: AuthEnv["BOT"];
	readonly #sources: DeskSources;
	/** What each direct turn worked for, by bot and turn, once read from its bot. */
	readonly #subjects = new Map<string, string>();
	/** Frames go out one at a time, so the last one sent is the latest. */
	#sending: Promise<void> = Promise.resolve();

	constructor(ctx: DurableObjectState<{}>, bots: AuthEnv["BOT"], sources: DeskSources) {
		this.#ctx = ctx;
		this.#bots = bots;
		this.#sources = sources;
	}

	/**
	 * Accepts a page's Desk socket and sends it where things stand. Its first frame waits its turn
	 * behind any already going out, and every change from now on reaches it too.
	 */
	join(): Response {
		const { 0: client, 1: server } = new WebSocketPair();
		this.#ctx.acceptWebSocket(server, [TAG]);
		this.#send(() => [server], "all");
		return new Response(null, { status: 101, webSocket: client });
	}

	/** Every workspace page follows the Desk, even when viewing a different bot. */
	changed(deleted?: Member): void {
		if (this.#ctx.getWebSockets(TAG).length === 0) return;
		this.#send(() => this.#ctx.getWebSockets(TAG), deleted ? [deleted] : undefined);
	}

	/** Sends the latest frame to `to`'s sockets once every frame before it has gone out. */
	#send(to: () => WebSocket[], deleted?: "all" | Member[]): void {
		this.#sending = this.#sending
			.then(async () => {
				const frame = await this.#frame(
					deleted === "all" ? await this.#sources.deletedBots() : deleted,
				);
				for (const socket of to()) {
					try {
						socket.send(frame);
					} catch {
						// A page that left: its close needs nothing more.
					}
				}
			})
			// One frame that fails never holds back the next.
			.catch(console.error);
		this.#ctx.waitUntil(this.#sending);
	}

	async #frame(deleted?: Member[]): Promise<string> {
		const { approvals, sites, tasks, taskTitle, turnTitle } = this.#sources;
		const asked = approvals();
		const blocked = sites();
		await this.#readSubjects([
			...asked.flatMap(({ bot, task, turn = task }) =>
				taskTitle(task) === undefined ? [{ bot, turn }] : [],
			),
			...blocked.flatMap(({ bot, task: turn }) =>
				turnTitle(bot, turn) === undefined ? [{ bot, turn }] : [],
			),
		]);
		const requests = asked.map((approval): DeskApproval => ({
			approval,
			title:
				taskTitle(approval.task) ??
				this.#subjects.get(`${approval.bot}:${approval.turn ?? approval.task}`) ??
				approval.action.command,
		}));
		const siteRequests = blocked.map((site): DeskSite => ({
			site,
			title:
				turnTitle(site.bot, site.task) ??
				this.#subjects.get(`${site.bot}:${site.task}`) ??
				site.host,
		}));
		return JSON.stringify({ type: "desk", requests, sites: siteRequests, tasks: tasks(), deleted });
	}

	/** Reads, from each bot, what these direct turns that asked were for, unless already read. */
	async #readSubjects(asked: { bot: string; turn: string }[]): Promise<void> {
		const unread = new Map<string, string[]>();
		for (const { bot, turn } of asked) {
			const known = unread.get(bot) ?? [];
			if (this.#subjects.has(`${bot}:${turn}`) || known.includes(turn)) continue;
			unread.set(bot, [...known, turn]);
		}
		await Promise.all(
			[...unread].map(async ([bot, turns]) => {
				try {
					const { turns: read } = await this.#bots.getByName(bot).pending(turns);
					for (const turn of read) this.#subjects.set(`${bot}:${turn.id}`, subjectOf(turn));
				} catch (error) {
					console.error("The Desk couldn't read what a request was for:", error);
				}
			}),
		);
	}
}
