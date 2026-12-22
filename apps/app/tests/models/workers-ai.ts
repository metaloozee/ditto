import type { BrowserContext } from "playwright";
import { expect, inject } from "vite-plus/test";

import type { ModelReply, Said } from "../auth/fake-model.ts";
import type { WorkersAiFault, WorkersAiRequest } from "../auth/fake-workers-ai.ts";

const control = (path: string, init?: RequestInit) =>
	fetch(`${inject("upstreamUrl")}/__workers-ai/${path}`, init);

export async function offerIncluded(context: BrowserContext, offered: boolean) {
	const response = await context.request.put("/api/models/__test/included", { data: { offered } });
	expect(response.status()).toBe(204);
}

export const INCLUDED_PAIR = { connectionId: "included", model: "DeepSeek V4.1 Flash" };

export async function useIncluded(context: BrowserContext) {
	await offerIncluded(context, true);
	const chosen = await context.request.put("/api/models/default", { data: INCLUDED_PAIR });
	expect(chosen.status()).toBe(204);
}

export async function failNextWorkersAiRequest(fault: WorkersAiFault): Promise<void> {
	const response = await control("fail-next", { method: "POST", body: JSON.stringify(fault) });
	if (!response.ok) throw new Error(`Queuing a Workers AI fault failed: ${response.status}`);
}

export async function replyToNextWorkersAiTurn(reply: ModelReply): Promise<void> {
	const response = await control("reply-next", { method: "POST", body: JSON.stringify(reply) });
	if (!response.ok) throw new Error(`Queuing a Workers AI reply failed: ${response.status}`);
}

export const replyToNextTurnOf = (bot: string, reply: ModelReply, account?: string) =>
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
	const all = (await (await control("requests")).json()) as WorkersAiRequest[];
	return account === undefined
		? all
		: all.filter((request) => {
				const metadata = request.metadata as { dittoAccount?: unknown } | null;
				return metadata?.dittoAccount === account;
			});
};

export async function workersAiRequests(account?: string) {
	return (await recorded(account)).map(({ model, metadata, authorization, tools }) => ({
		model,
		metadata,
		authorization,
		tools,
	}));
}

export async function workersAiConversations(account: string): Promise<Said[][]> {
	return (await recorded(account)).map(({ said }) => said);
}
