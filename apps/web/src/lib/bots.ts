import * as z from "zod/mini";

import type { BotOrder, Deletion, Member, UnfinishedTask } from "#/workspace-rpc.ts";

import { refusalSchema } from "./model-access-api.ts";

export const memberSchema: z.ZodMiniType<Member> = z.object({
	id: z.string(),
	name: z.string(),
	role: z.optional(z.string()),
});

/** A deleted bot can't send its own deletion in a conversation sync. */
export async function readDeletedBots(workspaceId: string): Promise<Member[]> {
	const response = await fetch(`/api/workspaces/${workspaceId}/deleted-bots`).catch(() => null);
	if (!response?.ok) return [];
	return z.array(memberSchema).safeParse(await response.json().catch(() => null)).data ?? [];
}

const workSchema: z.ZodMiniType<UnfinishedTask[]> = z.array(
	z.object({
		id: z.string(),
		title: z.string(),
		others: z.array(z.object({ bot: z.string(), title: z.string() })),
	}),
);
const deletionSchema: z.ZodMiniType<Deletion> = z.object({ files: z.number(), work: workSchema });
const refusedDeletion = z.object({ work: workSchema });

/** What deleting bot `id` would do, or null when no answer came back. */
export async function readDeletion(workspaceId: string, id: string): Promise<Deletion | null> {
	const response = await fetch(`/api/workspaces/${workspaceId}/bots/${id}/deletion`).catch(
		() => null,
	);
	if (!response?.ok) return null;
	return deletionSchema.safeParse(await response.json().catch(() => null)).data ?? null;
}

/**
 * Deletes bot `id`, which another page may have done, cancelling the task trees `shown`: the work
 * it has a part in now, when that is more, or null if it failed.
 */
export async function deleteBot(
	workspaceId: string,
	id: string,
	shown: readonly string[],
): Promise<"deleted" | UnfinishedTask[] | null> {
	const response = await fetch(`/api/workspaces/${workspaceId}/bots/${id}`, {
		method: "DELETE",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ shown }),
	}).catch(() => null);
	if (response?.ok) return "deleted";
	if (response?.status !== 409) return null;
	const answer: unknown = await response.json().catch(() => null);
	return refusedDeletion.safeParse(answer).data?.work ?? null;
}

/** Creates the bot the owner ordered: the bot, why not, or null when no answer came back. */
export async function createBot(
	workspaceId: string,
	order: BotOrder,
): Promise<Member | { refused: string } | null> {
	const response = await fetch(`/api/workspaces/${workspaceId}/bots`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(order),
	}).catch(() => null);
	const answer: unknown = await response?.json().catch(() => null);
	if (response?.ok) return memberSchema.safeParse(answer).data ?? null;
	const refused = refusalSchema.safeParse(answer).data;
	return response?.status === 409 && refused ? { refused: refused.error } : null;
}
