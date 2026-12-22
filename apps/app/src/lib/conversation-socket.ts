import * as z from "zod/mini";

import type { ConversationEvent } from "#/bot-rpc.ts";
import type { ReplyLink } from "#/components/conversation-history.tsx";

import { approvalSchema } from "./approvals.ts";
import { memberSchema } from "./bots.ts";
import { siteRequestSchema } from "./site-requests.ts";
import { taskViewSchema } from "./tasks.ts";
import { queuedSchema, turnSchema } from "./turn.ts";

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
		tasks: z.optional(z.array(taskViewSchema)),
		unsent: z.optional(z.array(queuedSchema)),
	}),
	z.object({ type: z.literal("turn"), turn: turnSchema, key: z.optional(z.string()) }),
	z.object({ type: z.literal("delta"), turnId: z.string(), at: z.number(), text: z.string() }),
	z.object({ type: z.literal("queued"), queued: queuedSchema, key: z.optional(z.string()) }),
	z.object({ type: z.literal("unsent"), unsent: z.array(queuedSchema) }),
	z.object({ type: z.literal("unsentTaken"), ids: z.array(z.string()) }),
	z.object({ type: z.literal("site"), request: siteRequestSchema }),
	z.object({ type: z.literal("approval"), approval: approvalSchema }),
	z.object({ type: z.literal("task"), task: taskViewSchema }),
	z.object({ type: z.literal("member"), bot: memberSchema }),
]);

/**
 * One frame of the socket, or null when this page can't read it. A type it doesn't know is
 * skipped the same way, so the bot can send new kinds of event to pages that predate them.
 */
export function readFrame(data: unknown): ConversationEvent | null {
	if (typeof data !== "string") return null;
	try {
		const sent: unknown = JSON.parse(data);
		return eventSchema.safeParse(sent).data ?? null;
	} catch {
		return null;
	}
}

/** The first wait before joining again; each failed try doubles it, up to `RETRY_MAX_MS`. */
const RETRY_MS = 500;
const RETRY_MAX_MS = 5000;
/** How long the socket may stay down before the page says it's offline. */
const OFFLINE_AFTER_MS = 6000;
/** How long a join may take to say where things stand before it is dropped for another. */
const JOIN_TIMEOUT_MS = 10_000;

/**
 * Holds the page's socket to the bot's conversation and joins again whenever it drops, with
 * the IDs `following` names each time and the newest exchange the page shows (`after`), so the
 * bot sends back everything written meanwhile. A join that doesn't say where things stand in
 * time is dropped for another, and the page says it's offline once it has been down long enough,
 * whether or not a join is still under way.
 * `onEvent` gets each frame the page knows; `onLink` says where the page's view stands. `retry`
 * joins again now, as Try now does.
 */
export function followConversation(
	workspaceId: string,
	botId: string,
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

	/** Counts the socket as down from now; its own timer says offline even while a join hangs. */
	const downFromNow = () => {
		clearTimeout(offline);
		downSince = Date.now();
		offline = setTimeout(() => {
			if (!closed && downSince !== null) onLink("offline");
		}, OFFLINE_AFTER_MS);
	};

	/** The socket `dropped` went down, or never came up: the page tries again after a wait. */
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
		const url = new URL(`/api/workspaces/${workspaceId}/bots/${botId}/socket`, location.href);
		url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
		const ids = following();
		if (ids.length) url.searchParams.set("ids", ids.join(","));
		const newest = after();
		if (newest) url.searchParams.set("after", newest);
		const current = new WebSocket(url);
		socket = current;
		clearTimeout(joining);
		joining = setTimeout(() => {
			// Dropped first, so its own close, whenever it comes, changes nothing.
			down(current);
			current.close();
		}, JOIN_TIMEOUT_MS);
		current.addEventListener("message", ({ data }) => {
			const event = readFrame(data);
			if (!event) return;
			// Only once the bot said where things stand is the page's view whole again.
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
		// A try still under way is dropped for a fresh one.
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
