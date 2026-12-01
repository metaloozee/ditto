// The browser's side of a memory, a bot's own or the workspace's shared profile: reading it, and
// the owner's changes to it.
import * as z from "zod/mini";

import type { Fact, FactChange, FactEdit } from "#/bot-rpc.ts";

/** Where bot `botId`'s own memory is read and changed. */
export const botMemoryPath = (workspaceId: string, botId: string) =>
	`/api/workspaces/${workspaceId}/bots/${botId}/memory`;

/** Where the workspace's shared profile is read and changed. */
export const sharedProfilePath = (workspaceId: string) => `/api/workspaces/${workspaceId}/profile`;

const factSchema: z.ZodMiniType<Fact> = z.object({
	id: z.string(),
	scope: z.enum(["bot", "team"]),
	source: z.object({ kind: z.literal("message"), turnId: z.string(), at: z.string() }),
	shared: z.optional(
		z.object({
			by: z.object({ id: z.string(), name: z.string() }),
			turnId: z.string(),
			at: z.string(),
		}),
	),
	unverified: z.boolean(),
	forgotten: z.boolean(),
	versions: z.array(
		z.object({
			text: z.string(),
			how: z.enum(["saved", "edited", "restored"]),
			at: z.string(),
		}),
	),
});

const factsSchema = z.object({ facts: z.array(factSchema) });

const changedSchema: z.ZodMiniType<{ change: FactChange; facts: Fact[] }> = z.object({
	change: z.object({
		id: z.string(),
		factId: z.string(),
		kind: z.enum(["edited", "restored", "forgotten"]),
	}),
	facts: z.array(factSchema),
});

/** The memory at `path`. Null when unreachable, or when the answer isn't that. */
export async function readMemory(path: string): Promise<Fact[] | null> {
	const response = await fetch(path, { cache: "no-store" }).catch(() => null);
	if (!response?.ok) return null;
	return factsSchema.safeParse(await response.json().catch(() => null)).data?.facts ?? null;
}

/**
 * Makes the owner's change to fact `factId` of the memory at `path`. Answers the change and the
 * facts as they are now, or null when it didn't go through.
 */
export async function changeFact(
	path: string,
	factId: string,
	edit: FactEdit,
): Promise<{ change: FactChange; facts: Fact[] } | null> {
	const fact = `${path}/${factId}`;
	const json = { headers: { "content-type": "application/json" } };
	const response = await (
		"edit" in edit
			? fetch(fact, { ...json, method: "PUT", body: JSON.stringify({ text: edit.edit }) })
			: "restore" in edit
				? fetch(`${fact}/restore`, {
						...json,
						method: "POST",
						body: JSON.stringify({ version: edit.restore }),
					})
				: fetch(fact, { method: "DELETE" })
	).catch(() => null);
	if (!response?.ok) return null;
	return changedSchema.safeParse(await response.json().catch(() => null)).data ?? null;
}

/** Reverses the owner's change `changeId` to the memory at `path`. Answers the facts now, or null. */
export async function undoFactChange(path: string, changeId: string): Promise<Fact[] | null> {
	const response = await fetch(`${path}/undo`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ change: changeId }),
	}).catch(() => null);
	if (!response?.ok) return null;
	return factsSchema.safeParse(await response.json().catch(() => null)).data?.facts ?? null;
}
