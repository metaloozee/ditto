import * as z from "zod/mini";

import type {
	Found,
	History,
	Queued,
	Turn,
	TurnAppUse,
	TurnEvent,
	TurnPublication,
} from "#/bot-rpc.ts";

import { shownAppSchema } from "./apps.ts";
import { memberSchema } from "./bots.ts";
import { fetchParsed } from "./fetch-parsed.ts";
import { pairSchema, refusalSchema } from "./model-access-api.ts";
import type { Pair } from "./model-access.ts";
import { pullRequestSchema } from "./pushes.ts";

const botPath = (workspaceId: string, botId: string) =>
	`/api/workspaces/${workspaceId}/bots/${botId}`;

export type Talk = string | { workThread: string };

export const talkPath = (workspaceId: string, talk: Talk) =>
	typeof talk === "string"
		? botPath(workspaceId, talk)
		: `/api/workspaces/${workspaceId}/work-threads/${talk.workThread}`;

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
	instructions: z.optional(z.array(z.object({ id: z.string(), text: z.string(), at: z.string() }))),
});

const resultSchema = z.object({
	task: z.string(),
	title: z.string(),
	from: z.object({ id: z.string(), name: z.string() }),
	files: z.array(publicationSchema),
	authority: z.object({ bot: z.string(), turn: z.string(), message: z.string() }),
	stalled: z.optional(z.enum(["open", "over", "stopped"])),
	workThread: z.optional(z.literal(true)),
});

const joinedSchema = z.extend(resultSchema, { id: z.string(), text: z.string() });

const steersSchema = z.array(z.object({ id: z.string(), message: z.string(), at: z.number() }));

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

const appUseSchema: z.ZodMiniType<TurnAppUse> = z.object({
	connection: z.string(),
	app: shownAppSchema,
	who: z.optional(z.string()),
	kind: z.optional(z.enum(["read", "change"])),
	phase: z.enum(["working", "done", "failed", "earlier"]),
	steps: z.array(z.string()),
	at: z.string(),
	problem: z.optional(z.string()),
});

const scheduleSchema = z.object({
	id: z.string(),
	due: z.string(),
	zone: z.string(),
	what: z.string(),
	asked: z.string(),
	rule: z.optional(z.string()),
	saysItPaused: z.optional(z.literal(true)),
});

export const turnSchema: z.ZodMiniType<Turn> = z.object({
	id: z.string(),
	pair: pairSchema,
	message: z.string(),
	assignment: z.optional(assignmentSchema),
	result: z.optional(resultSchema),
	joined: z.optional(z.array(joinedSchema)),
	instructed: z.optional(steersSchema),
	thread: z.optional(threadSchema),
	schedule: z.optional(scheduleSchema),
	reportsOnSchedule: z.optional(scheduleSchema),
	reply: z.string(),
	status: z.enum(["running", ...ENDED]),
	interruption: z.optional(z.enum(["OutOfCredit", "Throttled", "Unavailable", "ReconnectNeeded"])),
	siteRequests: z.optional(
		z.array(z.object({ host: z.string(), url: z.string(), at: z.number() })),
	),
	waitsForAnswers: z.optional(z.array(z.string())),
	waitsForCommands: z.optional(z.array(z.string())),
	approvals: z.optional(z.array(z.object({ id: z.string(), at: z.number() }))),
	uncertain: z.optional(z.array(z.object({ id: z.string(), at: z.number() }))),
	reconnects: z.optional(z.array(z.object({ id: z.string(), at: z.number() }))),
	steered: z.optional(steersSchema),
	publications: z.optional(z.array(publicationSchema)),
	refusedPushes: z.optional(
		z.array(
			z.object({
				workflowFiles: z.array(z.string()),
				patch: publicationSchema,
				at: z.number(),
			}),
		),
	),
	pullRequests: z.optional(z.array(pullRequestSchema)),
	startedAt: z.string(),
	endedAt: z.optional(z.string()),
	key: z.optional(z.string()),
	shares: z.optional(z.array(shareSchema)),
	shared: z.optional(shareSchema),
	followed: z.optional(z.array(z.object({ text: z.string(), how: z.string() }))),
	apps: z.optional(z.array(appUseSchema)),
	missingApp: z.optional(z.object({ app: shownAppSchema, accounts: z.number() })),
	work: z.optional(z.enum(["thinking", "apps", "web", "computer", "memory"])),
	aside: z.optional(z.number()),
	problem: z.optional(z.string()),
});

const historySchema: z.ZodMiniType<History> = z.object({
	turns: z.array(turnSchema),
	earlier: z.nullable(z.number()),
	botWroteAt: z.optional(z.number()),
});

const foundSchema: z.ZodMiniType<Found> = z.object({
	messages: z.array(
		z.object({
			id: z.string(),
			turnId: z.string(),
			speaker: z.enum(["owner", "requester", "member", "schedule", "bot"]),
			text: z.string(),
			at: z.string(),
			position: z.number(),
		}),
	),
});

export const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export async function startTurn(
	workspaceId: string,
	talk: Talk,
	message: string,
	key: string,
	steer = false,
	takes: string[] = [],
): Promise<{ id?: string; queued: boolean } | null> {
	const response = await fetch(`${talkPath(workspaceId, talk)}/turns`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			message,
			key,
			zone: browserTimeZone(),
			...(steer ? { steer } : {}),
			...(takes.length ? { takes } : {}),
		}),
	}).catch(() => null);
	if (response?.status === 202) {
		const sent = queuedAnswer.safeParse(await response.json().catch(() => null));
		return { id: sent.data?.queued, queued: true };
	}
	if (!response?.ok || !response.body) return null;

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

export async function discardUnsent(
	workspaceId: string,
	talk: Talk,
	ids: string[],
): Promise<boolean> {
	const response = await fetch(`${talkPath(workspaceId, talk)}/unsent/discard`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ ids }),
	}).catch(() => null);
	return response?.ok ?? false;
}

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

export async function resumeTurn(
	workspaceId: string,
	talk: Talk,
	turnId: string,
	pair: Pair,
): Promise<string | undefined> {
	const response = await fetch(`${talkPath(workspaceId, talk)}/turns/${turnId}/resume`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ pair }),
	}).catch(() => null);
	if (response?.ok) return undefined;
	const refused = refusalSchema.safeParse(await response?.json().catch(() => null));
	return refused.data?.error ?? "Ditto couldn’t be reached";
}

export async function historyTurns(
	workspaceId: string,
	talk: Talk,
	before?: number,
	reach?: number,
): Promise<History | null> {
	const params = new URLSearchParams();
	if (before !== undefined) params.set("before", String(before));
	if (reach !== undefined) params.set("reach", String(reach));
	const query = params.size ? `?${params}` : "";
	return fetchParsed(
		`${talkPath(workspaceId, talk)}/history${query}`,
		{ cache: "no-store" },
		historySchema,
	);
}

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
