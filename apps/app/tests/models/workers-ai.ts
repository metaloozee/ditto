import type { BrowserContext } from "playwright";
import { expect, inject } from "vite-plus/test";

import type { ModelAccessView } from "../../src/credentials-rpc.ts";
import type { OfferedForTest } from "../../src/lib/test-stage.ts";
import type { Said } from "../auth/fake-model.ts";
import type { WorkersAiFault, WorkersAiReply, WorkersAiRequest } from "../auth/fake-workers-ai.ts";
import { view } from "./owner.ts";

const control = (path: string, init?: RequestInit) =>
	fetch(`${inject("upstreamUrl")}/__workers-ai/${path}`, init);

export async function offerIncluded(context: BrowserContext, offered: OfferedForTest) {
	const response = await context.request.put("/api/models/__test/included", { data: { offered } });
	expect(response.status()).toBe(204);
}

async function limit(
	context: BrowserContext,
	scope: "account" | "deployment",
	microDollars: number | null,
) {
	const response = await context.request.put("/api/models/__test/limit", {
		data: { scope, limit: microDollars },
	});
	expect(response.status()).toBe(204);
}

export const limitIncluded = (context: BrowserContext, microDollars: number | null) =>
	limit(context, "account", microDollars);

export const limitDeployment = (context: BrowserContext, microDollars: number | null) =>
	limit(context, "deployment", microDollars);

export async function deploymentSpending(context: BrowserContext) {
	const response = await context.request.get("/api/models/__test/deployment-spending");
	return ((await response.json()) as { owed: number }).owed;
}

export async function includedMonth(context: BrowserContext) {
	const { included } = (await view(context)) as ModelAccessView;
	if (!included) throw new Error("This account has no included models");
	return included;
}

export async function expectEveryRequestCounted(context: BrowserContext, accountId: string) {
	const MICRO_DOLLARS_A_REQUEST = 20;
	const requests = (await recorded(accountId)).length;
	expect(requests).toBeGreaterThan(0);
	await expect
		.poll(async () => (await includedMonth(context)).used)
		.toBe(requests * MICRO_DOLLARS_A_REQUEST);
}

export const INCLUDED_PAIR = {
	connectionId: "included",
	model: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
	name: "DeepSeek V4.1 Flash",
};

export async function useIncluded(context: BrowserContext) {
	await offerIncluded(context, true);
	const chosen = await context.request.put("/api/models/default", { data: INCLUDED_PAIR });
	expect(chosen.status()).toBe(204);
}

export async function failNextWorkersAiRequest(fault: WorkersAiFault): Promise<void> {
	const response = await control("fail-next", { method: "POST", body: JSON.stringify(fault) });
	if (!response.ok) throw new Error(`Queuing a Workers AI fault failed: ${response.status}`);
}

export async function replyToNextWorkersAiTurn(reply: WorkersAiReply): Promise<void> {
	const response = await control("reply-next", { method: "POST", body: JSON.stringify(reply) });
	if (!response.ok) throw new Error(`Queuing a Workers AI reply failed: ${response.status}`);
}

export const replyToNextTurnOf = (bot: string, reply: WorkersAiReply, account?: string) =>
	replyToNextWorkersAiTurn({ ...reply, bot, ...(account === undefined ? {} : { account }) });

export async function scopeWorkersAiAccount(account: string): Promise<void> {
	const response = await control("scope", { method: "POST", body: JSON.stringify({ account }) });
	if (!response.ok) throw new Error(`Scoping a Workers AI account failed: ${response.status}`);
}

export async function retireWorkersAiAccount(account: string): Promise<void> {
	const response = await control("retire", { method: "POST", body: JSON.stringify({ account }) });
	if (!response.ok) throw new Error(`Retiring a Workers AI account failed: ${response.status}`);
}

export async function releaseWorkersAiTurn(account: string): Promise<void> {
	const response = await control("release", { method: "POST", body: JSON.stringify({ account }) });
	if (!response.ok) throw new Error(`Releasing a Workers AI turn failed: ${response.status}`);
}

const recorded = async (account?: string) => {
	const query = account === undefined ? "" : `?account=${encodeURIComponent(account)}`;
	const response = await control(`requests${query}`);
	return (await response.json()) as WorkersAiRequest[];
};

export async function workersAiRequests(account?: string) {
	return (await recorded(account)).map(({ model, metadata, authorization, session, tools }) => ({
		model,
		metadata,
		authorization,
		session,
		tools,
	}));
}

export async function workersAiConversations(account: string): Promise<Said[][]> {
	return (await recorded(account)).map(({ said }) => said);
}
