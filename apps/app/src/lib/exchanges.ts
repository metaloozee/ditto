import type {
	ConversationEvent,
	Followed,
	History,
	Pending,
	Queued,
	Turn,
	TurnShare,
	TurnStatus,
} from "#/bot-rpc.ts";
import { awaitsCommand, sharesOf } from "#/bot-rpc.ts";

export interface Exchange {
	key: string;
	id?: string;
	sent?: string;
	message: string;
	assignment?: Turn["assignment"];
	result?: Turn["result"];
	joined?: string[];
	instructed?: Turn["instructed"];
	thread?: Turn["thread"];
	schedule?: Turn["schedule"];
	reportsOnSchedule?: Turn["reportsOnSchedule"];
	reply: string;
	status: TurnStatus | "refused" | "queued";
	isAwaitingCommand?: boolean;
	at: string;
	pair?: Turn["pair"];
	interruption?: Turn["interruption"];
	shares: TurnShare[];
	followed?: Followed[];
	siteRequests?: Turn["siteRequests"];
	approvals?: Turn["approvals"];
	uncertain?: Turn["uncertain"];
	reconnects?: Turn["reconnects"];
	steered?: Turn["steered"];
	steering?: boolean;
	publications?: Turn["publications"];
	refusedPushes?: Turn["refusedPushes"];
	pullRequests?: Turn["pullRequests"];
	apps?: Turn["apps"];
	missingApp?: Turn["missingApp"];
	work?: Turn["work"];
	aside?: Turn["aside"];
	problem?: string;
}

export const waits = (exchange: Exchange) =>
	exchange.status === "interrupted" || exchange.status === "queued";

export const isWorking = (exchange: Exchange) =>
	exchange.status === "running" || exchange.isAwaitingCommand === true;

export const unsettled = (exchange: Exchange) =>
	exchange.status === "running" || exchange.status === "paused" || waits(exchange);

export const fromTurn = (turn: Turn): Exchange => ({
	key: turn.id,
	id: turn.id,
	sent: turn.key,
	message: turn.message,
	assignment: turn.assignment,
	result: turn.result,
	joined: turn.joined?.map(({ id }) => id),
	instructed: turn.instructed,
	thread: turn.thread,
	schedule: turn.schedule,
	reportsOnSchedule: turn.reportsOnSchedule,
	reply: turn.reply,
	status: turn.status,
	isAwaitingCommand: turn.status === "paused" && awaitsCommand(turn),
	at: turn.startedAt,
	pair: turn.pair,
	interruption: turn.interruption,
	shares: sharesOf(turn),
	followed: turn.followed,
	siteRequests: turn.siteRequests,
	approvals: turn.approvals,
	uncertain: turn.uncertain,
	reconnects: turn.reconnects,
	steered: turn.steered,
	publications: turn.publications,
	refusedPushes: turn.refusedPushes,
	pullRequests: turn.pullRequests,
	apps: turn.apps,
	missingApp: turn.missingApp,
	work: turn.work,
	aside: turn.aside,
	problem: turn.problem,
});

export const subjectOf = ({ result, assignment, message }: Exchange) =>
	(result ?? assignment)?.title ?? message;

const fromQueued = (queued: Queued): Exchange => ({
	key: queued.id,
	id: queued.id,
	sent: queued.key,
	message: queued.message,
	reply: "",
	status: "queued",
	at: queued.queuedAt,
	shares: [],
	steering: Boolean(queued.steering),
});

const isShown = (shown: Exchange, stored: Exchange) =>
	(stored.id !== undefined && shown.id === stored.id) ||
	(stored.sent !== undefined && shown.key === stored.sent);

export const prepend = (loaded: Exchange[], shown: Exchange[]) => [
	...loaded.filter((each) => !shown.some((other) => other.id === each.id)),
	...shown,
];

export function arrived(history: History, pending: Pending): Exchange[] {
	const unfinished = pending.turns.find((turn) => turn.id === pending.unfinished);
	const turns =
		unfinished && !history.turns.some((turn) => turn.id === unfinished.id)
			? [...history.turns, unfinished]
			: history.turns;
	return [...turns.map(fromTurn), ...pending.queue.map(fromQueued)];
}

function place(exchanges: Exchange[], exchange: Exchange, key?: string): Exchange[] {
	const index = exchanges.findIndex(
		(each) => isShown(each, exchange) || (key !== undefined && each.key === key),
	);
	if (index === -1) return [...exchanges, exchange];
	return exchanges.map((each, at) => (at === index ? { ...exchange, key: each.key } : each));
}

export function apply(exchanges: Exchange[], event: ConversationEvent): Exchange[] {
	switch (event.type) {
		case "turn": {
			const read = new Set(event.turn.steered?.map(({ id }) => id));
			const queued = exchanges.filter(
				(exchange) => !(exchange.status === "queued" && exchange.id && read.has(exchange.id)),
			);
			return place(queued, fromTurn(event.turn), event.key);
		}
		case "queued":
			return place(exchanges, fromQueued(event.queued), event.key);
		case "unsent":
			return exchanges.filter(
				(exchange) => !event.unsent.some((queued) => queued.id === exchange.id),
			);
		case "sync": {
			const stored = [...event.turns.map(fromTurn), ...event.queue.map(fromQueued)];
			const shown = exchanges.flatMap((exchange) => {
				const found = stored.find((each) => isShown(exchange, each));
				if (!found && exchange.status === "queued" && exchange.id) return [];
				return [found ? { ...found, key: exchange.key } : exchange];
			});
			const added = stored
				.filter((each) => !exchanges.some((exchange) => isShown(exchange, each)))
				.sort((a, b) => a.at.localeCompare(b.at));
			return [...shown, ...added];
		}
		case "unsentTaken":
			return exchanges.filter(
				({ id, status }) => status !== "queued" || !id || !event.ids.includes(id),
			);
		case "delta":
		case "site":
		case "approval":
		case "reconnect":
		case "task":
		case "workThreads":
		case "member":
			return exchanges;
	}
}
