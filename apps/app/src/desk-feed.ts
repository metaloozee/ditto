import { subjectOf } from "./bot-rpc.ts";
import { actionText } from "./lib/actions.ts";
import type { AuthEnv } from "./lib/auth.ts";
import type {
	ActionApproval,
	BlockedSite,
	BotActivity,
	DeskAction,
	DeskApproval,
	DeskReconnect,
	DeskSchedule,
	DeskSite,
	Member,
	ReconnectRequest,
	TaskView,
} from "./workspace-rpc.ts";

const TAG = "desk";

export const approvalAsShown = (approval: ActionApproval, bot: string): ActionApproval =>
	bot === approval.bot ? approval : { ...approval, bot, folder: approval.bot };

export function siteAsShown(site: BlockedSite, botBehind: (worker: string) => string): BlockedSite {
	const { settledBy } = site;
	return {
		...site,
		bot: botBehind(site.bot),
		...(settledBy && { settledBy: { ...settledBy, bot: botBehind(settledBy.bot) } }),
	};
}

export interface DeskSources {
	deletedBots: () => Promise<Member[]>;
	approvals: () => ActionApproval[];
	sites: () => BlockedSite[];
	reconnects: () => ReconnectRequest[];
	tasks: () => TaskView[];
	actionsOutsideTasks: () => Omit<DeskAction, "title">[];
	taskTitle: (task: string) => string | undefined;
	turnTitle: (bot: string, turn: string) => string | undefined;
	botBehind: (worker: string) => string;
	workThread: (worker: string) => string | undefined;
	schedules: () => DeskSchedule[];
	activity: () => Record<string, BotActivity>;
	unread: () => string[];
	recheckActivity: () => Promise<boolean>;
}

export class DeskFeed {
	readonly #ctx: DurableObjectState<{}>;
	readonly #bots: AuthEnv["BOT"];
	readonly #sources: DeskSources;
	readonly #subjects = new Map<string, string>();
	#sending: Promise<void> = Promise.resolve();

	constructor(ctx: DurableObjectState<{}>, bots: AuthEnv["BOT"], sources: DeskSources) {
		this.#ctx = ctx;
		this.#bots = bots;
		this.#sources = sources;
	}

	join(): Response {
		const { 0: client, 1: server } = new WebSocketPair();
		this.#ctx.acceptWebSocket(server, [TAG]);
		this.#send(() => [server], "all");
		this.#ctx.waitUntil(
			this.#sources.recheckActivity().then((moved) => {
				if (moved) this.changed();
			}, console.error),
		);
		return new Response(null, { status: 101, webSocket: client });
	}

	changed(deleted?: Member): void {
		if (this.#ctx.getWebSockets(TAG).length === 0) return;
		this.#send(() => this.#ctx.getWebSockets(TAG), deleted ? [deleted] : undefined);
	}

	#send(to: () => WebSocket[], deleted?: "all" | Member[]): void {
		this.#sending = this.#sending
			.then(async () => {
				const frame = await this.#frame(
					deleted === "all" ? await this.#sources.deletedBots() : deleted,
				);
				for (const socket of to()) {
					try {
						socket.send(frame);
					} catch {}
				}
			})
			.catch(console.error);
		this.#ctx.waitUntil(this.#sending);
	}

	async #frame(deleted?: Member[]): Promise<string> {
		const {
			approvals,
			sites,
			reconnects,
			tasks,
			actionsOutsideTasks,
			taskTitle,
			turnTitle,
			botBehind,
			workThread,
		} = this.#sources;
		const threadOf = (worker: string) => {
			const id = workThread(worker);
			return id === undefined ? {} : { workThread: id };
		};
		const asked = approvals();
		const blocked = sites();
		const lost = actionsOutsideTasks();
		const toReconnect = reconnects();
		await this.#readSubjects([
			...asked.flatMap(({ bot, task, turn = task }) =>
				taskTitle(task) === undefined ? [{ bot, turn }] : [],
			),
			...blocked.flatMap(({ bot, task: turn }) =>
				turnTitle(bot, turn) === undefined ? [{ bot, turn }] : [],
			),
			...lost.flatMap(({ bot, action }) =>
				taskTitle(action.task) === undefined ? [{ bot, turn: action.task }] : [],
			),
			...toReconnect.filter(({ bot, turn }) => turnTitle(bot, turn) === undefined),
		]);
		const requests = asked.map((approval): DeskApproval => ({
			approval: approvalAsShown(approval, botBehind(approval.bot)),
			...threadOf(approval.bot),
			title:
				taskTitle(approval.task) ??
				this.#subjects.get(`${approval.bot}:${approval.turn ?? approval.task}`) ??
				actionText(approval.action),
		}));
		const siteRequests = blocked.map((site): DeskSite => ({
			site: siteAsShown(site, botBehind),
			...threadOf(site.bot),
			title:
				turnTitle(site.bot, site.task) ??
				this.#subjects.get(`${site.bot}:${site.task}`) ??
				site.host,
		}));
		const actions = lost.map(({ bot, action, isOver }): DeskAction => ({
			bot: botBehind(bot),
			...threadOf(bot),
			action,
			isOver,
			title:
				taskTitle(action.task) ?? this.#subjects.get(`${bot}:${action.task}`) ?? actionText(action),
		}));
		return JSON.stringify({
			type: "desk",
			requests,
			sites: siteRequests,
			tasks: tasks(),
			actions,
			reconnects: toReconnect.map((request): DeskReconnect => ({
				request: { ...request, bot: botBehind(request.bot) },
				...threadOf(request.bot),
				title:
					turnTitle(request.bot, request.turn) ??
					this.#subjects.get(`${request.bot}:${request.turn}`) ??
					request.app.name,
			})),
			schedules: this.#sources.schedules(),
			activity: this.#sources.activity(),
			unread: this.#sources.unread(),
			deleted,
		});
	}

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
