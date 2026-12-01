// The browser's side of a bot's memory: reading it, and the owner's changes to it.
import * as z from "zod/mini";

import type { Fact, FactChange, FactEdit, FactSource } from "#/bot-rpc.ts";

const memoryPath = (workspaceId: string, botId: string) =>
	`/api/workspaces/${workspaceId}/bots/${botId}/memory`;

/** Where something untrusted came from: when, and the turn that read it, if one did. */
const read = { turnId: z.optional(z.string()), at: z.string() };

const sourceSchema: z.ZodMiniType<FactSource> = z.union([
	z.object({ kind: z.literal("message"), turnId: z.string(), at: z.string() }),
	z.object({ kind: z.literal("site"), host: z.string(), ...read }),
	z.object({ kind: z.literal("email"), from: z.string(), ...read }),
	z.object({ kind: z.literal("bot"), bot: z.string(), ...read }),
]);

const factSchema: z.ZodMiniType<Fact> = z.object({
	id: z.string(),
	scope: z.literal("bot"),
	source: sourceSchema,
	unverified: z.boolean(),
	forgotten: z.boolean(),
	versions: z.array(
		z.object({
			text: z.string(),
			how: z.enum(["saved", "edited", "restored", "tidied"]),
			at: z.string(),
		}),
	),
});

const factsSchema = z.object({ facts: z.array(factSchema) });

const changedSchema: z.ZodMiniType<{ change: FactChange; facts: Fact[] }> = z.object({
	change: z.object({
		id: z.string(),
		factId: z.string(),
		kind: z.enum(["edited", "restored", "confirmed", "forgotten"]),
	}),
	facts: z.array(factSchema),
});

/** What the bot remembers. Null when unreachable, or when the answer isn't that. */
export async function readMemory(workspaceId: string, botId: string): Promise<Fact[] | null> {
	const response = await fetch(memoryPath(workspaceId, botId), { cache: "no-store" }).catch(
		() => null,
	);
	if (!response?.ok) return null;
	return factsSchema.safeParse(await response.json().catch(() => null)).data?.facts ?? null;
}

/**
 * Makes the owner's change to fact `factId`. Answers the change and the facts as they are now,
 * or null when it didn't go through.
 */
export async function changeFact(
	workspaceId: string,
	botId: string,
	factId: string,
	edit: FactEdit,
): Promise<{ change: FactChange; facts: Fact[] } | null> {
	const path = `${memoryPath(workspaceId, botId)}/${factId}`;
	const json = { headers: { "content-type": "application/json" } };
	const response = await (
		"edit" in edit
			? fetch(path, { ...json, method: "PUT", body: JSON.stringify({ text: edit.edit }) })
			: "restore" in edit
				? fetch(`${path}/restore`, {
						...json,
						method: "POST",
						body: JSON.stringify({ version: edit.restore }),
					})
				: "confirm" in edit
					? fetch(`${path}/confirm`, { method: "POST" })
					: fetch(path, { method: "DELETE" })
	).catch(() => null);
	if (!response?.ok) return null;
	return changedSchema.safeParse(await response.json().catch(() => null)).data ?? null;
}

/** Reverses the owner's change `changeId`. Answers the facts as they are now, or null. */
export async function undoFactChange(
	workspaceId: string,
	botId: string,
	changeId: string,
): Promise<Fact[] | null> {
	const response = await fetch(`${memoryPath(workspaceId, botId)}/undo`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ change: changeId }),
	}).catch(() => null);
	if (!response?.ok) return null;
	return factsSchema.safeParse(await response.json().catch(() => null)).data?.facts ?? null;
}
