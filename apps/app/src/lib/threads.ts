// The owner's side of group threads: reading and changing them through the Worker, and laying a
// thread out as its conversation shows it.
import * as z from "zod/mini";

import { sentAt } from "#/components/conversation-history.tsx";
import type { Sender, ThreadItem, ThreadStop } from "#/components/team.tsx";
import { listNames, type TeamBot } from "#/components/workspace.tsx";
import type {
	GroupThreadRecord,
	Member,
	ThreadEntry,
	ThreadRef,
	ThreadStopRecord,
	ThreadView,
} from "#/workspace-rpc.ts";

import { fetchParsed } from "./fetch-parsed.ts";

export const memberSchema = z.object({ id: z.string(), name: z.string() });
export const senderSchema = z.union([z.literal("owner"), memberSchema]);
export const threadRefSchema: z.ZodMiniType<ThreadRef> = z.object({
	id: z.string(),
	name: z.optional(z.string()),
	members: z.array(memberSchema),
});

const stopped = <K extends string, T extends z.core.$ZodLooseShape>(kind: K, shape: T) =>
	z.object({ kind: z.literal(kind), bot: memberSchema, at: z.string(), ...shape });

export const stopSchema: z.ZodMiniType<ThreadStopRecord> = z.union([
	stopped("hops", { with: memberSchema, count: z.number() }),
	stopped("rate", { count: z.number() }),
	stopped("depth", { task: z.string(), max: z.number() }),
]);

const threadSchema: z.ZodMiniType<GroupThreadRecord> = z.object({
	id: z.string(),
	name: z.optional(z.string()),
	members: z.array(memberSchema),
	createdAt: z.string(),
	last: z.optional(z.object({ from: senderSchema, text: z.string() })),
	stop: z.optional(stopSchema),
});

const entry = <K extends string, T extends z.core.$ZodLooseShape>(kind: K, shape: T) =>
	z.object({ id: z.string(), seq: z.number(), at: z.string(), kind: z.literal(kind), ...shape });

const entrySchema: z.ZodMiniType<ThreadEntry> = z.union([
	entry("message", { from: senderSchema, text: z.string() }),
	entry("started", { members: z.array(memberSchema) }),
	entry("added", { bot: memberSchema }),
	entry("removed", { bot: memberSchema, deleted: z.optional(z.boolean()) }),
]);

const viewSchema: z.ZodMiniType<ThreadView> = z.object({
	id: z.string(),
	name: z.optional(z.string()),
	members: z.array(memberSchema),
	createdAt: z.string(),
	last: z.optional(z.object({ from: senderSchema, text: z.string() })),
	stop: z.optional(stopSchema),
	entries: z.array(entrySchema),
});

const refusalSchema = z.object({ error: z.string() });

const base = (workspaceId: string) => `/api/workspaces/${workspaceId}/threads`;

/** The workspace's group threads, newest first, or null when they couldn't be read. */
export async function listThreads(workspaceId: string): Promise<GroupThreadRecord[] | null> {
	const read = await fetchParsed(
		base(workspaceId),
		{},
		z.object({ threads: z.array(threadSchema) }),
	);
	return read?.threads ?? null;
}

/** Thread `id` with everything said in it, or null when it couldn't be read. */
export const readThread = (workspaceId: string, id: string) =>
	fetchParsed(`${base(workspaceId)}/${id}`, {}, viewSchema);

/** Sends `body` to `path`: what it answers, why it refused, or null when it didn't go through. */
async function change<T>(
	path: string,
	method: string,
	body: unknown,
	schema: z.ZodMiniType<T>,
): Promise<T | { refused: string } | null> {
	const response = await fetch(path, {
		method,
		...(body === undefined
			? {}
			: { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
	}).catch(() => null);
	const answer: unknown = await response?.json().catch(() => null);
	if (response?.ok) return schema.safeParse(answer).data ?? null;
	const refused = refusalSchema.safeParse(answer).data;
	return response?.status === 409 && refused ? { refused: refused.error } : null;
}

export const startThread = (
	workspaceId: string,
	order: { operation: string; members: string[]; name?: string },
) => change(base(workspaceId), "POST", order, threadSchema);

export const sayInThread = (
	workspaceId: string,
	id: string,
	said: { operation: string; text: string },
) => change(`${base(workspaceId)}/${id}/messages`, "POST", said, entrySchema);

export const addToThread = (workspaceId: string, id: string, bot: string) =>
	change(`${base(workspaceId)}/${id}/members`, "POST", { bot }, viewSchema);

export const removeFromThread = (workspaceId: string, id: string, bot: string) =>
	change(`${base(workspaceId)}/${id}/members/${bot}`, "DELETE", undefined, viewSchema);

/** What a thread's conversation shows of `entries`, each bot as `botOf` gives it, at the reader's time. */
export function threadItems(
	entries: readonly ThreadEntry[],
	botOf: (member: Member) => TeamBot,
	now = new Date(),
): ThreadItem[] {
	const sender = (from: "owner" | Member): Sender => (from === "owner" ? from : botOf(from));
	return entries.map((each) => {
		const at = sentAt(each.at, now).time;
		switch (each.kind) {
			case "message":
				return { id: each.id, kind: "message", from: sender(each.from), at, text: each.text };
			case "started":
				return {
					id: each.id,
					kind: "note",
					at,
					text: `You started this thread with ${listNames(each.members.map(({ name }) => name))}.`,
				};
			case "added":
				return {
					id: each.id,
					kind: "note",
					at,
					text: `You added ${each.bot.name}. ${each.bot.name} can read the whole thread.`,
				};
			case "removed":
				return {
					id: each.id,
					kind: "note",
					at,
					text: each.deleted
						? `You deleted ${each.bot.name}, so it left this thread. What it said stays.`
						: `You removed ${each.bot.name}. ${each.bot.name} won’t see new messages here.`,
				};
		}
	});
}

/** How a thread's stop shows, each bot as `botOf` gives it, at the reader's time. */
export function threadStop(
	stop: ThreadStopRecord,
	botOf: (member: Member) => TeamBot,
	now = new Date(),
): ThreadStop {
	const at = sentAt(stop.at, now).time;
	const bot = botOf(stop.bot);
	switch (stop.kind) {
		case "hops":
			return { kind: "hops", bot, at, with: botOf(stop.with), count: stop.count };
		case "rate":
			return { kind: "rate", bot, at, count: stop.count };
		case "depth":
			return { kind: "depth", bot, at, task: stop.task, max: stop.max };
	}
}
