import type { BrowserContext } from "playwright";
import { expect } from "vite-plus/test";

import type { BlockedSite, ComputerStatus } from "../../src/workspace-rpc.ts";
import { fenced } from "../workspace/fence.ts";

export type Block = {
	host: string;
	kind: "navigation" | "subresource";
	screen?: number | "load" | "shell";
	job?: "another";
};

export const at = (workspaceId: string, path: string) => `/api/workspaces/${workspaceId}${path}`;

export async function computer(
	context: BrowserContext,
	workspaceId: string,
	blocks: Block[],
	onDisk?: Record<string, string>,
	losesReply?: "recorded" | "unrecorded" | "held",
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

export async function reachDeadline(context: BrowserContext, workspaceId: string) {
	const reached = await context.request.post(at(workspaceId, "/__test/computer/expire-lifetime"));
	expect(reached.status(), await reached.text()).toBe(204);
}

export async function computerStatus(context: BrowserContext, workspaceId: string) {
	const response = await context.request.get(at(workspaceId, "/computer"));
	expect(response.status()).toBe(200);
	return (await response.json()) as ComputerStatus;
}

export async function blockedSites(context: BrowserContext, workspaceId: string) {
	const response = await context.request.get(at(workspaceId, "/blocked-sites"));
	expect(response.status()).toBe(200);
	return ((await response.json()) as { sites: BlockedSite[] }).sites;
}

export async function addressAsked(
	context: BrowserContext,
	workspaceId: string,
	asked: Pick<BlockedSite, "task" | "host"> & { bot?: string },
) {
	const found = (await blockedSites(context, workspaceId)).find(
		(each) =>
			each.task === asked.task &&
			each.host === asked.host &&
			(asked.bot === undefined || each.bot === asked.bot),
	);
	return found?.url;
}
