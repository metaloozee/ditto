// The Desk's live feed: every bot's approval requests, sent whole to each open Desk socket on
// every change, so a page that joins or rejoins needs nothing else to be right.
import type { Turn } from "./bot-rpc.ts";
import type { AuthEnv } from "./lib/auth.ts";
import type { ActionApproval, DeskApproval } from "./workspace-rpc.ts";

const TAG = "desk";

/** What a turn works for, as its conversation names it. */
const subjectOf = (turn: Turn) => (turn.result ?? turn.assignment)?.title ?? turn.message;

export class DeskFeed {
	readonly #ctx: DurableObjectState<{}>;
	readonly #bots: AuthEnv["BOT"];
	readonly #approvals: () => ActionApproval[];
	readonly #taskTitle: (task: string) => string | undefined;
	/** What each direct turn worked for, by bot and turn, once read from its bot. */
	readonly #subjects = new Map<string, string>();
	/** Frames go out one at a time, so the last one sent is the latest. */
	#sending: Promise<void> = Promise.resolve();

	constructor(
		ctx: DurableObjectState<{}>,
		bots: AuthEnv["BOT"],
		approvals: () => ActionApproval[],
		taskTitle: (task: string) => string | undefined,
	) {
		this.#ctx = ctx;
		this.#bots = bots;
		this.#approvals = approvals;
		this.#taskTitle = taskTitle;
	}

	/** Accepts a page's Desk socket and sends it where things stand. */
	async join(): Promise<Response> {
		const frame = await this.#frame();
		const { 0: client, 1: server } = new WebSocketPair();
		this.#ctx.acceptWebSocket(server, [TAG]);
		server.send(frame);
		return new Response(null, { status: 101, webSocket: client });
	}

	/** Tells every open Desk that a request changed. */
	changed(): void {
		if (this.#ctx.getWebSockets(TAG).length === 0) return;
		this.#sending = this.#sending.then(async () => {
			const frame = await this.#frame();
			for (const socket of this.#ctx.getWebSockets(TAG)) {
				try {
					socket.send(frame);
				} catch {
					// A page that left: its close needs nothing more.
				}
			}
		});
		this.#ctx.waitUntil(this.#sending.catch(console.error));
	}

	async #frame(): Promise<string> {
		const approvals = this.#approvals();
		await this.#readSubjects(approvals);
		const requests = approvals.map((approval): DeskApproval => ({
			approval,
			title:
				this.#taskTitle(approval.task) ??
				this.#subjects.get(`${approval.bot}:${approval.turn ?? approval.task}`) ??
				approval.action.command,
		}));
		return JSON.stringify({ type: "desk", requests });
	}

	/** Reads, from each bot, what its direct turns that asked were for, unless already read. */
	async #readSubjects(approvals: ActionApproval[]): Promise<void> {
		const unread = new Map<string, string[]>();
		for (const { bot, task, turn = task } of approvals) {
			if (this.#taskTitle(task) !== undefined || this.#subjects.has(`${bot}:${turn}`)) continue;
			unread.set(bot, [...(unread.get(bot) ?? []), turn]);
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
