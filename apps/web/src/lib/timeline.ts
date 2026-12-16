// The owner's side of the team timeline: reading it through the Worker, and laying it out in days.
import * as z from "zod/mini";

import { sentAt } from "#/components/conversation-history.tsx";
import type { Sender, TimelineDay, TimelineEntry } from "#/components/team.tsx";
import type { TeamBot } from "#/components/workspace.tsx";
import type { Member, TimelineRecord } from "#/workspace-rpc.ts";

import { fetchParsed } from "./fetch-parsed.ts";
import { stopSchema, threadStop } from "./threads.ts";

const memberSchema = z.object({ id: z.string(), name: z.string() });
const senderSchema = z.union([z.literal("owner"), memberSchema]);

const recordSchema: z.ZodMiniType<TimelineRecord> = z.union([
	z.object({
		id: z.string(),
		at: z.string(),
		kind: z.literal("message"),
		from: senderSchema,
		to: senderSchema,
		place: z.object({ kind: z.literal("direct"), bot: memberSchema }),
		text: z.string(),
	}),
	z.object({
		id: z.string(),
		at: z.string(),
		kind: z.literal("assigned"),
		from: memberSchema,
		to: memberSchema,
		task: z.string(),
		subtask: z.boolean(),
	}),
	z.object({
		id: z.string(),
		at: z.string(),
		kind: z.literal("result"),
		from: memberSchema,
		to: memberSchema,
		task: z.string(),
		files: z.array(z.string()),
		verdict: z.optional(z.object({ kind: z.enum(["verified", "returned"]), note: z.string() })),
	}),
	z.object({
		id: z.string(),
		at: z.string(),
		kind: z.literal("thread-message"),
		from: senderSchema,
		to: z.array(senderSchema),
		thread: z.object({
			id: z.string(),
			name: z.optional(z.string()),
			members: z.array(memberSchema),
		}),
		text: z.string(),
	}),
	z.object({
		id: z.string(),
		at: z.string(),
		kind: z.literal("thread-stopped"),
		thread: z.object({
			id: z.string(),
			name: z.optional(z.string()),
			members: z.array(memberSchema),
		}),
		stop: stopSchema,
	}),
]);

const timelineSchema = z.object({ entries: z.array(recordSchema) });

/** The workspace's team timeline, oldest first, or null when it couldn't be read. */
export async function readTimeline(workspaceId: string): Promise<TimelineRecord[] | null> {
	const read = await fetchParsed(`/api/workspaces/${workspaceId}/timeline`, {}, timelineSchema);
	return read?.entries ?? null;
}

/**
 * `records` as the timeline shows them, a section per day, with each bot as `botOf` gives it.
 * Times are the reader's own.
 */
export function timelineDays(
	records: readonly TimelineRecord[],
	botOf: (member: Member) => TeamBot,
	now = new Date(),
): TimelineDay[] {
	const days: { label: string; entries: TimelineEntry[] }[] = [];
	const sender = (from: "owner" | Member): Sender => (from === "owner" ? from : botOf(from));
	for (const record of records) {
		const { day, time: at } = sentAt(record.at, now);
		let entry: TimelineEntry;
		if (record.kind === "message") {
			entry = {
				...record,
				at,
				from: sender(record.from),
				to: [sender(record.to)],
				place: { kind: "direct", bot: botOf(record.place.bot) },
			};
		} else if (record.kind === "thread-message") {
			const { thread, ...said } = record;
			entry = {
				...said,
				kind: "message",
				at,
				from: sender(record.from),
				to: record.to.map(sender),
				place: {
					kind: "thread",
					thread: { ...thread, members: thread.members.map(botOf) },
				},
			};
		} else if (record.kind === "thread-stopped") {
			const { thread, stop } = record;
			entry = {
				kind: "stopped",
				id: record.id,
				at,
				thread: { ...thread, members: thread.members.map(botOf) },
				stop: threadStop(stop, botOf, now),
			};
		} else entry = { ...record, at, from: botOf(record.from), to: botOf(record.to) };
		const last = days.at(-1);
		if (last?.label === day) last.entries.push(entry);
		else days.push({ label: day, entries: [entry] });
	}
	return days;
}
