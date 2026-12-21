// The shared computer as the model tests script it: the synthetic instance, whose filter
// refuses the hosts a test names until the owner allows them.
import type { BrowserContext } from "playwright";
import { expect } from "vite-plus/test";

import type { BlockedSite } from "../../src/workspace-rpc.ts";
import { fenced } from "../workspace/fence.ts";

/** A refusal the filter makes: from a bot's page load unless `screen` names another source. */
export type Block = {
	host: string;
	kind: "navigation" | "subresource";
	screen?: number | "load" | "shell";
	/** A shell refusal of another command than the one that names it. */
	job?: "another";
};

export const at = (workspaceId: string, path: string) => `/api/workspaces/${workspaceId}${path}`;

/**
 * Replaces the computer with a synthetic one whose filter refuses `blocks` on each page load,
 * or gives a running one these blocks instead. `onDisk` is what its bots' folders hold, by path.
 */
export async function computer(
	context: BrowserContext,
	workspaceId: string,
	blocks: Block[],
	onDisk?: Record<string, string>,
	/**
	 * Loses the answer to the next command, which runs: the runner kept its job, it didn't, or the
	 * answer is still awaited when the Workspace is evicted.
	 */
	losesReply?: "recorded" | "unrecorded" | "held",
	/** Its next command runs until it is stopped. */
	runsOn?: boolean,
) {
	const isolation = fenced(workspaceId);
	const scripted = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
		data: { isolation, blocks, onDisk, losesReply, runsOn },
	});
	expect(scripted.status(), await scripted.text()).toBe(204);
}

export async function start(context: BrowserContext, workspaceId: string) {
	const started = await context.request.post(at(workspaceId, "/computer/start"));
	expect(started.status(), await started.text()).toBe(200);
}

export async function stop(context: BrowserContext, workspaceId: string) {
	expect((await context.request.post(at(workspaceId, "/computer/stop"))).status()).toBe(200);
}

export async function blockedSites(context: BrowserContext, workspaceId: string) {
	const response = await context.request.get(at(workspaceId, "/blocked-sites"));
	expect(response.status()).toBe(200);
	return ((await response.json()) as { sites: BlockedSite[] }).sites;
}
