// The owner's side of a site request (ADR-0014): what the workspace keeps about each one, and
// answering, undoing and having the bot read a pasted list, all through the Worker.
import * as z from "zod/mini";

import {
	type AnsweredVia,
	answeredViaSchema,
	type BlockedSite,
	type ReadSiteList,
	type SiteAnswer,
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
	kind: z.enum(["navigation", "subresource"]),
	status: z.enum(["pending", "allowed", "declined"]),
	answer: z.optional(answerSchema),
	added: z.optional(
		z.object({ hosts: z.array(z.string()), sets: z.array(z.string()), everySite: z.boolean() }),
	),
	settledBy: z.optional(z.object({ task: z.string(), host: z.string(), bot: z.string() })),
	answeredAt: z.optional(z.string()),
	answeredVia: z.optional(answeredViaSchema),
	firstAt: z.string(),
	lastAt: z.string(),
});

const refusedSchema = z.object({ error: z.string(), request: z.optional(siteRequestSchema) });

/** The request as the owner's change left it, or why it wasn't made, with the answer that was. */
export type Changed = { request: BlockedSite } | { refused: string; request?: BlockedSite };

const listSchema = z.object({ requests: z.array(siteRequestSchema) });
const readSchema: z.ZodMiniType<ReadSiteList> = z.object({
	hosts: z.array(z.string()),
	unread: z.array(z.string()),
});

type RequestId = Pick<BlockedSite, "task" | "host" | "bot">;

/**
 * One request's key, as a page and the Workspace both name it: its bot, task and host. One thread
 * message starts a turn with the same ID on each bot it reaches.
 */
export const requestKey = ({ task, host, bot }: RequestId) => `${bot}:${task}:${host}`;

const requestPath = (workspaceId: string, { task, host, bot }: RequestId, action = "") =>
	`/api/workspaces/${workspaceId}/site-requests/${task}/${host}${action}?${new URLSearchParams({ bot })}`;

/** Why a request was refused, in the Worker's words. */
async function refused(response: Response | null) {
	const answer = refusalSchema.safeParse(await response?.json().catch(() => null));
	return answer.data?.error ?? "Ditto couldn’t be reached";
}

/** The site requests bot `botId`'s turns raised, or null when they couldn't be read. */
export async function getSiteRequests(
	workspaceId: string,
	botId: string,
): Promise<BlockedSite[] | null> {
	const url = `/api/workspaces/${workspaceId}/bots/${botId}/site-requests`;
	return (await fetchParsed(url, { cache: "no-store" }, listSchema))?.requests ?? null;
}

/**
 * Answers `request` from `via`, or undoes its answer: the request as it now stands, or why not,
 * with the answer that came first when another did.
 */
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
		body: JSON.stringify(undo ? { answeredAt: request.answeredAt } : { ...change, via }),
	}).catch(() => null);
	if (!response?.ok) {
		const answer = refusedSchema.safeParse(await response?.json().catch(() => null)).data;
		const refused = answer?.error ?? "Ditto couldn’t be reached";
		return answer?.request ? { refused, request: answer.request } : { refused };
	}
	const changed = siteRequestSchema.safeParse(await response.json().catch(() => null)).data;
	return { request: changed ?? request };
}

/** The bot's reading of the owner's pasted `text` as sites, or why it couldn't read it. */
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
