import * as z from "zod/mini";

import type { BotOrder, Deletion, Member, UnfinishedWork } from "#/workspace-rpc.ts";

import { refusalSchema } from "./model-access-api.ts";

export const memberSchema: z.ZodMiniType<Member> = z.object({
	id: z.string(),
	name: z.string(),
	role: z.optional(z.string()),
});

const unfinishedSchema: z.ZodMiniType<UnfinishedWork> = z.object({
	why: z.array(z.string()),
	in: memberSchema,
});
const deletionSchema: z.ZodMiniType<Deletion> = z.object({
	files: z.number(),
	unfinished: z.optional(unfinishedSchema),
});
const refusedDeletion = z.object({ unfinished: unfinishedSchema });

/** What deleting bot `id` would do, or null when no answer came back. */
export async function readDeletion(workspaceId: string, id: string): Promise<Deletion | null> {
	const response = await fetch(`/api/workspaces/${workspaceId}/bots/${id}/deletion`).catch(
		() => null,
	);
	if (!response?.ok) return null;
	return deletionSchema.safeParse(await response.json().catch(() => null)).data ?? null;
}

/** Deletes bot `id`, which another page may have done: its work in the way, or null if it failed. */
export async function deleteBot(
	workspaceId: string,
	id: string,
): Promise<"deleted" | UnfinishedWork | null> {
	const response = await fetch(`/api/workspaces/${workspaceId}/bots/${id}`, {
		method: "DELETE",
	}).catch(() => null);
	if (response?.ok) return "deleted";
	if (response?.status !== 409) return null;
	const answer: unknown = await response.json().catch(() => null);
	return refusedDeletion.safeParse(answer).data?.unfinished ?? null;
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
