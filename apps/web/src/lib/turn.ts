import * as z from "zod/mini";

import type { Found, History, Pending, Turn, TurnEvent, TurnStatus } from "#/bot-rpc.ts";

import { pairSchema, refusalSchema } from "./model-access-api.ts";
import type { Pair } from "./model-access.ts";

const botPath = (workspaceId: string, botId: string) =>
	`/api/workspaces/${workspaceId}/bots/${botId}`;

const ENDED = ["completed", "stopped", "failed", "interrupted"] as const;

const eventSchema: z.ZodMiniType<TurnEvent> = z.discriminatedUnion("type", [
	z.object({ type: z.literal("start"), turnId: z.string(), pair: pairSchema }),
	z.object({ type: z.literal("delta"), text: z.string() }),
	z.object({ type: z.literal("end"), status: z.enum(ENDED) }),
]);
const knownEvent = z.object({ type: z.enum(["start", "delta", "end"]) });

const queuedSchema = z.object({ queued: z.string() });

const turnSchema: z.ZodMiniType<Turn> = z.object({
	id: z.string(),
	pair: pairSchema,
	message: z.string(),
	reply: z.string(),
	status: z.enum(["running", ...ENDED]),
	interruption: z.optional(z.enum(["Throttled", "Unavailable", "ReconnectNeeded"])),
	startedAt: z.string(),
	endedAt: z.optional(z.string()),
});

const pendingSchema: z.ZodMiniType<Pending> = z.object({
	turns: z.array(turnSchema),
	unfinished: z.nullable(z.string()),
	queue: z.array(z.object({ id: z.string(), message: z.string(), queuedAt: z.string() })),
});

const historySchema: z.ZodMiniType<History> = z.object({
	turns: z.array(turnSchema),
	earlier: z.nullable(z.number()),
});

const foundSchema: z.ZodMiniType<Found> = z.object({
	messages: z.array(
		z.object({
			id: z.string(),
			turnId: z.string(),
			speaker: z.enum(["owner", "bot"]),
			text: z.string(),
			at: z.string(),
			position: z.number(),
		}),
	),
});

/**
 * Sends `message` to the bot and calls `onDelta` with each piece of the reply as it streams
 * in. Settles with how the turn ended: "refused" when it never started, "queued" when it
 * waits behind an interrupted turn. `onStart` gets the turn's ID, which a queued message's
 * turn takes too.
 */
export async function sendTurn(
	workspaceId: string,
	botId: string,
	message: string,
	onDelta: (text: string) => void,
	onStart?: (turnId: string) => void,
): Promise<Exclude<TurnStatus, "running"> | "refused" | "queued"> {
	const response = await fetch(`${botPath(workspaceId, botId)}/turns`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ message }),
	}).catch(() => null);
	if (response?.status === 202) {
		// The bot took the message, so it is queued even when its ID can't be read.
		const sent = queuedSchema.safeParse(await response.json().catch(() => null));
		if (sent.success) onStart?.(sent.data.queued);
		return "queued";
	}
	if (!response?.ok || !response.body) return "refused";

	const lines = response.body.pipeThrough(new TextDecoderStream()).getReader();
	let buffered = "";
	try {
		for (;;) {
			const { done, value } = await lines.read();
			if (done) return "failed";
			buffered += value;
			const events = buffered.split("\n\n");
			buffered = events.pop() ?? "";
			for (const raw of events) {
				if (!raw.startsWith("data: ")) continue;
				const sent: unknown = JSON.parse(raw.slice("data: ".length));
				const event = eventSchema.safeParse(sent).data;
				if (!event) {
					// A type this page doesn't know is skipped; a known one it can't read ends the turn.
					if (knownEvent.safeParse(sent).success) return "failed";
					continue;
				}
				if (event.type === "start") onStart?.(event.turnId);
				if (event.type === "delta") onDelta(event.text);
				if (event.type === "end") return event.status;
			}
		}
	} catch {
		return "failed";
	}
}

/** Asks the bot to stop its running turn; the turn's stream then ends as "stopped". */
export async function stopTurn(workspaceId: string, botId: string): Promise<void> {
	await fetch(`${botPath(workspaceId, botId)}/stop`, { method: "POST" }).catch(() => null);
}

/** Moves the interrupted turn onto `pair` and resumes it there. Resolves to why not, or undefined. */
export async function resumeTurn(
	workspaceId: string,
	botId: string,
	turnId: string,
	pair: Pair,
): Promise<string | undefined> {
	const response = await fetch(`${botPath(workspaceId, botId)}/turns/${turnId}/resume`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ pair }),
	}).catch(() => null);
	if (response?.ok) return undefined;
	const refused = refusalSchema.safeParse(await response?.json().catch(() => null));
	return refused.data?.error ?? "Ditto couldn’t be reached";
}

/**
 * The page of the bot's conversation before position `before`, or its newest page, reaching
 * back at least to position `reach`. Null when unreachable, or when the answer isn't one.
 */
export async function historyTurns(
	workspaceId: string,
	botId: string,
	before?: number,
	reach?: number,
): Promise<History | null> {
	const params = new URLSearchParams();
	if (before !== undefined) params.set("before", String(before));
	if (reach !== undefined) params.set("reach", String(reach));
	const query = params.size ? `?${params}` : "";
	const response = await fetch(`${botPath(workspaceId, botId)}/history${query}`, {
		cache: "no-store",
	}).catch(() => null);
	if (!response?.ok) return null;
	return historySchema.safeParse(await response.json().catch(() => null)).data ?? null;
}

/**
 * The messages of the bot's conversation that hold `query`, newest first. Null when
 * unreachable, or when the answer isn't one; aborting `signal` gives up on it.
 */
export async function searchHistory(
	workspaceId: string,
	botId: string,
	query: string,
	signal?: AbortSignal,
): Promise<Found | null> {
	const response = await fetch(
		`${botPath(workspaceId, botId)}/search?q=${encodeURIComponent(query)}`,
		{ cache: "no-store", signal },
	).catch(() => null);
	if (!response?.ok) return null;
	return foundSchema.safeParse(await response.json().catch(() => null)).data ?? null;
}

/**
 * The turns named by `ids`, with the bot's unfinished turn and queue. Null when unreachable,
 * or when the answer isn't one.
 */
export async function pendingTurns(
	workspaceId: string,
	botId: string,
	ids: string[],
): Promise<Pending | null> {
	const query = ids.length ? `?ids=${ids.join(",")}` : "";
	const response = await fetch(`${botPath(workspaceId, botId)}/turns${query}`, {
		cache: "no-store",
	}).catch(() => null);
	if (!response?.ok) return null;
	return pendingSchema.safeParse(await response.json().catch(() => null)).data ?? null;
}
