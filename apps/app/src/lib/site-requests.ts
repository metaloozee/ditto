import * as z from "zod/mini";

import {
	type AnsweredVia,
	type BlockedSite,
	type ReadSiteList,
	type SiteAnswer,
	siteAnsweredViaSchema,
} from "#/workspace-rpc.ts";

import { fetchParsed } from "./fetch-parsed.ts";
import { refusalSchema } from "./model-access-api.ts";

const answerSchema: z.ZodMiniType<SiteAnswer> = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("site") }),
	z.object({ kind: z.literal("set"), set: z.string() }),
	z.object({ kind: z.literal("list"), hosts: z.array(z.string()) }),
	z.object({ kind: z.literal("all") }),
	z.object({ kind: z.literal("not-now") }),
]);

export const siteRequestSchema: z.ZodMiniType<BlockedSite> = z.object({
	task: z.string(),
	bot: z.string(),
	host: z.string(),
	url: z.optional(z.string()),
	kind: z.enum(["navigation", "subresource"]),
	status: z.enum(["pending", "allowed", "declined"]),
	answer: z.optional(answerSchema),
	added: z.optional(
		z.object({ hosts: z.array(z.string()), sets: z.array(z.string()), everySite: z.boolean() }),
	),
	settledBy: z.optional(z.object({ task: z.string(), host: z.string(), bot: z.string() })),
	answeredAt: z.optional(z.string()),
	answeredVia: z.optional(siteAnsweredViaSchema),
	firstAt: z.string(),
	lastAt: z.string(),
});

const refusedSchema = z.object({ error: z.string(), request: z.optional(siteRequestSchema) });

export type Changed = { request: BlockedSite } | { refused: string; request?: BlockedSite };

const readSchema: z.ZodMiniType<ReadSiteList> = z.object({
	hosts: z.array(z.string()),
	unread: z.array(z.string()),
});

type RequestId = Pick<BlockedSite, "task" | "host" | "bot">;

export const requestKey = ({ task, host, bot }: RequestId) => `${bot}:${task}:${host}`;

const requestPath = (workspaceId: string, { task, host, bot }: RequestId, action = "") =>
	`/api/workspaces/${workspaceId}/site-requests/${task}/${host}${action}?${new URLSearchParams({ bot })}`;

export async function readPrivateCodeAtRisk(workspaceId: string, askedBy: string) {
	const read = await fetchParsed(
		`/api/workspaces/${workspaceId}/private-code`,
		{ cache: "no-store" },
		z.object({ repositories: z.array(z.string()) }),
	);
	return read && { ...read, askedBy };
}

async function refused(response: Response | null) {
	const answer = refusalSchema.safeParse(await response?.json().catch(() => null));
	return answer.data?.error ?? "Ditto couldn’t be reached";
}

export async function changeSiteRequest(
	workspaceId: string,
	request: BlockedSite,
	change: SiteAnswer | "undo",
	via: AnsweredVia,
): Promise<Changed> {
	const undo = change === "undo";
	const response = await fetch(requestPath(workspaceId, request, undo ? "/undo" : ""), {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(
			undo ? { answeredAt: request.answeredAt } : { ...change, via, url: request.url },
		),
	}).catch(() => null);
	if (!response?.ok) {
		const answer = refusedSchema.safeParse(await response?.json().catch(() => null)).data;
		const refused = answer?.error ?? "Ditto couldn’t be reached";
		return answer?.request ? { refused, request: answer.request } : { refused };
	}
	const changed = siteRequestSchema.safeParse(await response.json().catch(() => null)).data;
	return { request: changed ?? request };
}

export async function readPastedList(
	workspaceId: string,
	request: BlockedSite,
	text: string,
): Promise<ReadSiteList | string> {
	const response = await fetch(requestPath(workspaceId, request, "/read-list"), {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ text }),
	}).catch(() => null);
	if (!response?.ok) return refused(response);
	return (
		readSchema.safeParse(await response.json().catch(() => null)).data ??
		"Ditto’s reading was unreadable"
	);
}
