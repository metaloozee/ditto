import * as z from "zod/mini";

import type { ConversationEvent } from "#/bot-rpc.ts";
import type { ReplyLink } from "#/components/conversation-history.tsx";

import { siteRequestSchema } from "./site-requests.ts";
import { queuedSchema, turnSchema } from "./turn.ts";

const eventSchema: z.ZodMiniType<ConversationEvent> = z.discriminatedUnion("type", [
	z.object({
		type: z.literal("sync"),
		turns: z.array(turnSchema),
		unfinished: z.nullable(z.string()),
		queue: z.array(queuedSchema),
	}),
	z.object({ type: z.literal("turn"), turn: turnSchema, key: z.optional(z.string()) }),
	z.object({ type: z.literal("delta"), turnId: z.string(), at: z.number(), text: z.string() }),
	z.object({ type: z.literal("queued"), queued: queuedSchema, key: z.optional(z.string()) }),
	z.object({ type: z.literal("site"), request: siteRequestSchema }),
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

/**
 * Holds the page's socket to the bot's conversation and joins again whenever it drops, with
 * the IDs `following` names each time and the newest exchange the page shows (`after`), so the
 * bot sends back everything written meanwhile.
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
	let delay = RETRY_MS;
	let downSince: number | null = null;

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
		current.addEventListener("message", ({ data }) => {
			const event = readFrame(data);
			if (!event) return;
			// Only once the bot said where things stand is the page's view whole again.
			if (event.type === "sync") {
				downSince = null;
				delay = RETRY_MS;
				onLink("live");
			}
			onEvent(event);
		});
		current.addEventListener("close", () => {
			if (closed || socket !== current) return;
			socket = null;
			downSince ??= Date.now();
			onLink(Date.now() - downSince >= OFFLINE_AFTER_MS ? "offline" : "reconnecting");
			timer = setTimeout(join, delay);
			delay = Math.min(delay * 2, RETRY_MAX_MS);
		});
	};

	const retry = () => {
		if (closed || downSince === null) return;
		// A try still under way is dropped for a fresh one.
		const trying = socket;
		socket = null;
		trying?.close();
		downSince = Date.now();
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
			window.removeEventListener("online", retry);
			socket?.close();
		},
	};
}
