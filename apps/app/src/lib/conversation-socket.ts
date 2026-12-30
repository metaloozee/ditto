import * as z from "zod/mini";

import type { ConversationEvent } from "#/bot-rpc.ts";
import type { ReplyLink } from "#/components/conversation-history.tsx";

import { approvalSchema } from "./approvals.ts";
import { memberSchema } from "./bots.ts";
import { reconnectSchema } from "./reconnects.ts";
import { siteRequestSchema } from "./site-requests.ts";
import { taskViewSchema } from "./tasks.ts";
import { queuedSchema, type Talk, talkPath, turnSchema } from "./turn.ts";
import { workThreadViewSchema } from "./work-threads.ts";

const eventSchema: z.ZodMiniType<ConversationEvent> = z.discriminatedUnion("type", [
	z.object({
		type: z.literal("sync"),
		turns: z.array(turnSchema),
		unfinished: z.nullable(z.string()),
		queue: z.array(queuedSchema),
		members: z.optional(z.array(memberSchema)),
		deleted: z.optional(z.array(memberSchema)),
		siteRequests: z.optional(z.array(siteRequestSchema)),
		approvals: z.optional(z.array(approvalSchema)),
		reconnects: z.optional(z.array(reconnectSchema)),
		tasks: z.optional(z.array(taskViewSchema)),
		workThreads: z.optional(z.array(workThreadViewSchema)),
		unsent: z.optional(z.array(queuedSchema)),
		botWroteAt: z.optional(z.number()),
	}),
	z.object({
		type: z.literal("turn"),
		turn: turnSchema,
		key: z.optional(z.string()),
		botWroteAt: z.optional(z.number()),
	}),
	z.object({ type: z.literal("delta"), turnId: z.string(), at: z.number(), text: z.string() }),
	z.object({ type: z.literal("queued"), queued: queuedSchema, key: z.optional(z.string()) }),
	z.object({ type: z.literal("unsent"), unsent: z.array(queuedSchema) }),
	z.object({ type: z.literal("unsentTaken"), ids: z.array(z.string()) }),
	z.object({ type: z.literal("site"), request: siteRequestSchema }),
	z.object({ type: z.literal("approval"), approval: approvalSchema }),
	z.object({ type: z.literal("reconnect"), request: reconnectSchema }),
	z.object({ type: z.literal("task"), task: taskViewSchema }),
	z.object({ type: z.literal("workThreads"), workThreads: z.array(workThreadViewSchema) }),
	z.object({ type: z.literal("member"), bot: memberSchema }),
]);

export function readFrame(data: unknown): ConversationEvent | null {
	if (typeof data !== "string") return null;
	try {
		const sent: unknown = JSON.parse(data);
		return eventSchema.safeParse(sent).data ?? null;
	} catch {
		return null;
	}
}

const RETRY_MS = 500;
const RETRY_MAX_MS = 5000;
const OFFLINE_AFTER_MS = 6000;
const JOIN_TIMEOUT_MS = 10_000;

export function followConversation(
	workspaceId: string,
	talk: Talk,
	{
		following,
		after,
		onEvent,
		onLink,
	}: {
		following: () => string[];
		after: () => string | undefined;
		onEvent: (event: ConversationEvent) => void;
		onLink: (link: ReplyLink) => void;
	},
): { retry: () => void; close: () => void } {
	let socket: WebSocket | null = null;
	let closed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let joining: ReturnType<typeof setTimeout> | undefined;
	let offline: ReturnType<typeof setTimeout> | undefined;
	let delay = RETRY_MS;
	let downSince: number | null = null;

	const downFromNow = () => {
		clearTimeout(offline);
		downSince = Date.now();
		offline = setTimeout(() => {
			if (!closed && downSince !== null) onLink("offline");
		}, OFFLINE_AFTER_MS);
	};

	const down = (dropped: WebSocket) => {
		if (closed || socket !== dropped) return;
		socket = null;
		clearTimeout(joining);
		if (downSince === null) downFromNow();
		const since = downSince ?? Date.now();
		onLink(Date.now() - since >= OFFLINE_AFTER_MS ? "offline" : "reconnecting");
		timer = setTimeout(join, delay);
		delay = Math.min(delay * 2, RETRY_MAX_MS);
	};

	const join = () => {
		clearTimeout(timer);
		const url = new URL(`${talkPath(workspaceId, talk)}/socket`, location.href);
		url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
		const ids = following();
		if (ids.length) url.searchParams.set("ids", ids.join(","));
		const newest = after();
		if (newest) url.searchParams.set("after", newest);
		const current = new WebSocket(url);
		socket = current;
		clearTimeout(joining);
		joining = setTimeout(() => {
			down(current);
			current.close();
		}, JOIN_TIMEOUT_MS);
		current.addEventListener("message", ({ data }) => {
			const event = readFrame(data);
			if (!event) return;
			if (event.type === "sync") {
				clearTimeout(joining);
				clearTimeout(offline);
				downSince = null;
				delay = RETRY_MS;
				onLink("live");
			}
			onEvent(event);
		});
		current.addEventListener("close", () => down(current));
	};

	const retry = () => {
		if (closed || downSince === null) return;
		const trying = socket;
		socket = null;
		trying?.close();
		downFromNow();
		delay = RETRY_MS;
		onLink("reconnecting");
		join();
	};
	window.addEventListener("online", retry);
	join();
	return {
		retry,
		close: () => {
			closed = true;
			clearTimeout(timer);
			clearTimeout(joining);
			clearTimeout(offline);
			window.removeEventListener("online", retry);
			socket?.close();
		},
	};
}
