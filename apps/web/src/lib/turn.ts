import * as z from "zod/mini";

import type { Found, History, Queued, Turn, TurnEvent, TurnPublication } from "#/bot-rpc.ts";

import { memberSchema } from "./bots.ts";
import { fetchParsed } from "./fetch-parsed.ts";
import { pairSchema, refusalSchema } from "./model-access-api.ts";
import type { Pair } from "./model-access.ts";

const botPath = (workspaceId: string, botId: string) =>
	`/api/workspaces/${workspaceId}/bots/${botId}`;

const ENDED = ["completed", "stopped", "failed", "interrupted", "paused"] as const;

const eventSchema: z.ZodMiniType<TurnEvent> = z.discriminatedUnion("type", [
	z.object({ type: z.literal("start"), turnId: z.string(), pair: pairSchema }),
	z.object({ type: z.literal("delta"), text: z.string() }),
	z.object({ type: z.literal("end"), status: z.enum(ENDED) }),
]);

const queuedAnswer = z.object({ queued: z.string() });

export const queuedSchema: z.ZodMiniType<Queued> = z.object({
	id: z.string(),
	message: z.string(),
	queuedAt: z.string(),
	key: z.optional(z.string()),
	steering: z.optional(z.string()),
});

const unsentAnswer = z.object({ unsent: z.array(queuedSchema) });

const shareSchema = z.object({
	factId: z.string(),
	text: z.string(),
	from: z.optional(z.string()),
	returned: z.optional(z.string()),
});

export const publicationSchema: z.ZodMiniType<TurnPublication> = z.object({
	name: z.string(),
	bytes: z.number(),
	link: z.string(),
});

const assignmentSchema = z.object({
	task: z.string(),
	title: z.string(),
	from: z.object({ id: z.string(), name: z.string() }),
	depth: z.number(),
	authority: z.object({ bot: z.string(), turn: z.string(), message: z.string() }),
});

const resultSchema = z.object({
	task: z.string(),
	title: z.string(),
	from: z.object({ id: z.string(), name: z.string() }),
	files: z.array(publicationSchema),
	authority: z.object({ bot: z.string(), turn: z.string(), message: z.string() }),
	stalled: z.optional(z.enum(["open", "over"])),
});

const senderSchema = z.union([z.literal("owner"), memberSchema]);

const threadSchema = z.object({
	id: z.string(),
	name: z.optional(z.string()),
	members: z.array(memberSchema),
	from: senderSchema,
	earlier: z.array(
		z.object({ id: z.string(), from: senderSchema, text: z.string(), at: z.string() }),
	),
	owner: z.optional(z.string()),
});

export const turnSchema: z.ZodMiniType<Turn> = z.object({
	id: z.string(),
	pair: pairSchema,
	message: z.string(),
	assignment: z.optional(assignmentSchema),
	result: z.optional(resultSchema),
	thread: z.optional(threadSchema),
	reply: z.string(),
	status: z.enum(["running", ...ENDED]),
	interruption: z.optional(z.enum(["Throttled", "Unavailable", "ReconnectNeeded"])),
	siteRequests: z.optional(
		z.array(z.object({ host: z.string(), url: z.string(), at: z.number() })),
	),
	approvals: z.optional(z.array(z.object({ id: z.string(), at: z.number() }))),
	steered: z.optional(z.array(z.object({ id: z.string(), message: z.string(), at: z.number() }))),
	publications: z.optional(z.array(publicationSchema)),
	startedAt: z.string(),
	endedAt: z.optional(z.string()),
	key: z.optional(z.string()),
	shares: z.optional(z.array(shareSchema)),
	shared: z.optional(shareSchema),
	followed: z.optional(z.array(z.object({ text: z.string(), how: z.string() }))),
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
			speaker: z.enum(["owner", "requester", "member", "bot"]),
			text: z.string(),
			at: z.string(),
			position: z.number(),
		}),
	),
});

/**
 * Sends `message` to the bot, which open pages see under `key` until it has an ID. Settles once
 * the bot took it, with its turn's ID (a queued message's turn takes the same one), and whether
 * it waits behind another turn; null when it was never sent. With `steer`, a message that would
 * wait behind the running turn is steered into it. `takes` names the messages Stop gave back
 * that the field held: the bot lets them go once it took this one. The reply reaches the page
 * through the conversation socket, not this request.
 */
export async function startTurn(
	workspaceId: string,
	botId: string,
	message: string,
	key: string,
	steer = false,
	takes: string[] = [],
): Promise<{ id?: string; queued: boolean } | null> {
	const response = await fetch(`${botPath(workspaceId, botId)}/turns`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			message,
			key,
			...(steer ? { steer } : {}),
			...(takes.length ? { takes } : {}),
		}),
	}).catch(() => null);
	if (response?.status === 202) {
		// The bot took the message, so it is queued even when its ID can't be read.
		const sent = queuedAnswer.safeParse(await response.json().catch(() => null));
		return { id: sent.data?.queued, queued: true };
	}
	if (!response?.ok || !response.body) return null;

	// The turn's ID leads its stream; the rest is left to the socket.
	const lines = response.body.pipeThrough(new TextDecoderStream()).getReader();
	let buffered = "";
	try {
		for (;;) {
			const { done, value } = await lines.read();
			if (done) return { queued: false };
			buffered += value;
			const events = buffered.split("\n\n");
			buffered = events.pop() ?? "";
			for (const raw of events) {
				if (!raw.startsWith("data: ")) continue;
				const sent: unknown = JSON.parse(raw.slice("data: ".length));
				const event = eventSchema.safeParse(sent).data;
				if (event?.type === "start") return { id: event.turnId, queued: false };
			}
		}
	} catch {
		return { queued: false };
	} finally {
		void lines.cancel().catch(() => {});
	}
}

/**
 * Asks the bot to stop turn `turn` (its ID, or the page's key for it) if it still runs; its
 * stream then ends as "stopped". Settles with the messages Stop gave back, which the bot no
 * longer runs and keeps until the owner sends from the field they went back to. An answer that
 * doesn't arrive is asked for once more, for the same turn: a turn started since never stops.
 */
export async function stopTurn(
	workspaceId: string,
	botId: string,
	turn: string,
): Promise<Queued[]> {
	for (let tries = 0; tries < 2; tries += 1) {
		const response = await fetch(`${botPath(workspaceId, botId)}/stop`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ turn }),
		}).catch(() => null);
		if (!response?.ok) continue;
		const answer = unsentAnswer.safeParse(await response.json().catch(() => null));
		if (answer.success) return answer.data.unsent;
	}
	return [];
}

/** Tells the bot the owner discarded messages `ids` Stop gave back. Whether the bot heard. */
export async function discardUnsent(
	workspaceId: string,
	botId: string,
	ids: string[],
): Promise<boolean> {
	const response = await fetch(`${botPath(workspaceId, botId)}/unsent/discard`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ ids }),
	}).catch(() => null);
	return response?.ok ?? false;
}

/** Hands queued message `id` to the running turn, to read at its next step. Whether it took it. */
export async function steerQueued(
	workspaceId: string,
	botId: string,
	id: string,
): Promise<boolean> {
	const response = await fetch(`${botPath(workspaceId, botId)}/queue/${id}/steer`, {
		method: "POST",
	}).catch(() => null);
	return Boolean(response?.ok);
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
	return fetchParsed(
		`${botPath(workspaceId, botId)}/history${query}`,
		{ cache: "no-store" },
		historySchema,
	);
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
	return fetchParsed(
		`${botPath(workspaceId, botId)}/search?q=${encodeURIComponent(query)}`,
		{ cache: "no-store", signal },
		foundSchema,
	);
}
