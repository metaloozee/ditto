import * as z from "zod/mini";

import type { Fact, FactChange, FactEdit, FactSource, MemoryMatch } from "#/bot-rpc.ts";

import { fetchParsed } from "./fetch-parsed.ts";

export const botMemoryPath = (workspaceId: string, botId: string) =>
	`/api/workspaces/${workspaceId}/bots/${botId}/memory`;

export const sharedProfilePath = (workspaceId: string) => `/api/workspaces/${workspaceId}/profile`;

const read = { turnId: z.optional(z.string()), at: z.string() };

const sourceSchema: z.ZodMiniType<FactSource> = z.union([
	z.object({
		kind: z.literal("message"),
		turnId: z.string(),
		at: z.string(),
		scheduled: z.optional(z.literal(true)),
	}),
	z.object({ kind: z.literal("computer"), ...read }),
	z.object({ kind: z.literal("site"), host: z.string(), ...read }),
	z.object({ kind: z.literal("email"), from: z.string(), ...read }),
	z.object({ kind: z.literal("app"), app: z.string(), ...read }),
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

export async function readMemory(path: string): Promise<Fact[] | null> {
	return (await fetchParsed(path, { cache: "no-store" }, factsSchema))?.facts ?? null;
}

export async function changeFact(
	path: string,
	factId: string,
	edit: FactEdit,
): Promise<{ change: FactChange; facts: Fact[] } | null> {
	const fact = `${path}/${factId}`;
	const json = { headers: { "content-type": "application/json" } };
	const [url, init]: [string, RequestInit] =
		"edit" in edit
			? [fact, { ...json, method: "PUT", body: JSON.stringify({ text: edit.edit }) }]
			: "restore" in edit
				? [
						`${fact}/restore`,
						{ ...json, method: "POST", body: JSON.stringify({ version: edit.restore }) },
					]
				: "confirm" in edit
					? [`${fact}/confirm`, { method: "POST" }]
					: [fact, { method: "DELETE" }];
	return fetchParsed(url, init, changedSchema);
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

export async function searchMemory(
	path: string,
	query: string,
	signal?: AbortSignal,
): Promise<MemoryMatch[] | null> {
	const url = `${path}/search?q=${encodeURIComponent(query)}`;
	return (await fetchParsed(url, { cache: "no-store", signal }, matchesSchema))?.matches ?? null;
}

const unsharedSchema = z.object({ facts: z.array(factSchema), returned: z.string() });

export async function unshareFact(
	workspaceId: string,
	factId: string,
): Promise<{ facts: Fact[]; returned: string } | null> {
	const url = `${sharedProfilePath(workspaceId)}/${factId}/unshare`;
	return fetchParsed(url, { method: "POST" }, unsharedSchema);
}

const sharedSchema = z.object({ shared: z.string() });

export async function shareFact(
	workspaceId: string,
	botId: string,
	factId: string,
	turnId: string,
): Promise<string | null> {
	const shared = await fetchParsed(
		`${botMemoryPath(workspaceId, botId)}/${factId}/share`,
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ turnId }),
		},
		sharedSchema,
	);
	return shared?.shared ?? null;
}

export async function undoFactChange(path: string, changeId: string): Promise<Fact[] | null> {
	const undone = await fetchParsed(
		`${path}/undo`,
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ change: changeId }),
		},
		factsSchema,
	);
	return undone?.facts ?? null;
}
