import * as z from "zod/mini";

import type { BotOrder, Member } from "#/workspace-rpc.ts";

import { refusalSchema } from "./model-access-api.ts";

export const memberSchema: z.ZodMiniType<Member> = z.object({
	id: z.string(),
	name: z.string(),
	role: z.optional(z.string()),
});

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
