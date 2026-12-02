// The owner's side of a site request (ADR-0014): what the workspace keeps about each one, and
// answering, undoing and having the bot read a pasted list, all through the Worker.
import * as z from "zod/mini";

import type { BlockedSite, ReadSiteList, SiteAnswer } from "#/workspace-rpc.ts";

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
	firstAt: z.string(),
	lastAt: z.string(),
});

const listSchema = z.object({ requests: z.array(siteRequestSchema) });
const readSchema: z.ZodMiniType<ReadSiteList> = z.object({
	hosts: z.array(z.string()),
	unread: z.array(z.string()),
});

/** One request's key, as a page and the Workspace both name it: its task and its host. */
export const requestKey = ({ task, host }: Pick<BlockedSite, "task" | "host">) => `${task}:${host}`;

const requestPath = (workspaceId: string, { task, host }: Pick<BlockedSite, "task" | "host">) =>
	`/api/workspaces/${workspaceId}/site-requests/${task}/${host}`;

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
	const response = await fetch(`/api/workspaces/${workspaceId}/bots/${botId}/site-requests`, {
		cache: "no-store",
	}).catch(() => null);
	if (!response?.ok) return null;
	return listSchema.safeParse(await response.json().catch(() => null)).data?.requests ?? null;
}

/** Answers `request`, or undoes its answer: the request as it now stands, or why not. */
export async function changeSiteRequest(
	workspaceId: string,
	request: BlockedSite,
	change: SiteAnswer | "undo",
): Promise<BlockedSite | string> {
	const undo = change === "undo";
	const response = await fetch(`${requestPath(workspaceId, request)}${undo ? "/undo" : ""}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(undo ? {} : change),
	}).catch(() => null);
	if (!response?.ok) return refused(response);
	return siteRequestSchema.safeParse(await response.json().catch(() => null)).data ?? request;
}

/** The bot's reading of the owner's pasted `text` as sites, or why it couldn't read it. */
export async function readPastedList(
	workspaceId: string,
	request: BlockedSite,
	text: string,
): Promise<ReadSiteList | string> {
	const response = await fetch(`${requestPath(workspaceId, request)}/read-list`, {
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
