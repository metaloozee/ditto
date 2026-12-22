import * as z from "zod/mini";

import type { ApprovedSites } from "#/workspace-rpc.ts";

import { fetchParsed } from "./fetch-parsed.ts";

const at = (workspaceId: string, path: string) => `/api/workspaces/${workspaceId}${path}`;

const sitesSchema: z.ZodMiniType<ApprovedSites> = z.object({
	hosts: z.array(z.string()),
	sets: z.array(z.string()),
	everySite: z.boolean(),
	computer: z.enum(["stopped", "starting", "confirmed", "unconfirmed"]),
});

export const approvedSites = (workspaceId: string): Promise<ApprovedSites | null> =>
	fetchParsed(at(workspaceId, "/sites"), { cache: "no-store" }, sitesSchema);

export async function allowSite(workspaceId: string, host: string): Promise<string | undefined> {
	const response = await fetch(at(workspaceId, `/hosts/${host}`), { method: "PUT" }).catch(
		() => null,
	);
	if (response?.ok) return undefined;
	if (response?.status === 409) {
		return "You have as many sites as Ditto keeps. Remove one first.";
	}
	return "The site wasn’t added. Try again.";
}

const refusalOf = async (sent: Promise<Response>) =>
	(await sent.catch(() => null))?.ok ? undefined : "Check the list, then try again.";

export const removeSite = (workspaceId: string, host: string) =>
	refusalOf(fetch(at(workspaceId, `/hosts/${host}`), { method: "DELETE" }));

export const removeSiteSet = (workspaceId: string, id: string) =>
	refusalOf(fetch(at(workspaceId, `/site-sets/${id}`), { method: "DELETE" }));

export const leaveEverySite = (workspaceId: string) =>
	refusalOf(
		fetch(at(workspaceId, "/every-site"), {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ everySite: false }),
		}),
	);
