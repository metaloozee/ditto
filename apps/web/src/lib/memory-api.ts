// The browser's side of a memory, a bot's own or the workspace's shared profile: reading it, and
// the owner's changes to it.
import * as z from "zod/mini";

import type { Fact, FactChange, FactEdit, FactSource, MemoryMatch } from "#/bot-rpc.ts";

/** Where bot `botId`'s own memory is read and changed. */
export const botMemoryPath = (workspaceId: string, botId: string) =>
	`/api/workspaces/${workspaceId}/bots/${botId}/memory`;

/** Where the workspace's shared profile is read and changed. */
export const sharedProfilePath = (workspaceId: string) => `/api/workspaces/${workspaceId}/profile`;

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
	scope: z.enum(["bot", "team"]),
	source: sourceSchema,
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
				: "confirm" in edit
					? fetch(`${fact}/confirm`, { method: "POST" })
					: fetch(fact, { method: "DELETE" })
	).catch(() => null);
	if (!response?.ok) return null;
	return changedSchema.safeParse(await response.json().catch(() => null)).data ?? null;
}

const matchSchema: z.ZodMiniType<MemoryMatch> = z.union([
	z.object({
		kind: z.literal("fact"),
		id: z.string(),
		text: z.string(),
		source: sourceSchema,
		unverified: z.boolean(),
	}),
	z.object({
		kind: z.literal("file"),
		name: z.string(),
		text: z.string(),
		updatedAt: z.string(),
		source: sourceSchema,
		unverified: z.boolean(),
	}),
]);

const matchesSchema = z.object({ matches: z.array(matchSchema) });

/**
 * The facts in use and memory files of the memory at `path` that hold `query`. Null when
 * unreachable, or when the answer isn't one; aborting `signal` gives up on it.
 */
export async function searchMemory(
	path: string,
	query: string,
	signal?: AbortSignal,
): Promise<MemoryMatch[] | null> {
	const response = await fetch(`${path}/search?q=${encodeURIComponent(query)}`, {
		cache: "no-store",
		signal,
	}).catch(() => null);
	if (!response?.ok) return null;
	return matchesSchema.safeParse(await response.json().catch(() => null)).data?.matches ?? null;
}

const unsharedSchema = z.object({ facts: z.array(factSchema), returned: z.string() });

/**
 * Undoes the share of fact `factId`: the bot that passed it on keeps it again, and the shared
 * profile no longer holds it. Answers the profile now and the bot's own fact it went back to,
 * or null when it didn't go through.
 */
export async function unshareFact(
	workspaceId: string,
	factId: string,
): Promise<{ facts: Fact[]; returned: string } | null> {
	const response = await fetch(`${sharedProfilePath(workspaceId)}/${factId}/unshare`, {
		method: "POST",
	}).catch(() => null);
	if (!response?.ok) return null;
	return unsharedSchema.safeParse(await response.json().catch(() => null)).data ?? null;
}

const sharedSchema = z.object({ shared: z.string() });

/**
 * Shares bot `botId`'s fact `factId` again, from the card of turn `turnId`. Answers its fact in
 * the shared profile, or null when it didn't go through.
 */
export async function shareFact(
	workspaceId: string,
	botId: string,
	factId: string,
	turnId: string,
): Promise<string | null> {
	const response = await fetch(`${botMemoryPath(workspaceId, botId)}/${factId}/share`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ turnId }),
	}).catch(() => null);
	if (!response?.ok) return null;
	return sharedSchema.safeParse(await response.json().catch(() => null)).data?.shared ?? null;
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
