import type { BrowserContext } from "playwright";
import { expect, inject } from "vite-plus/test";

import type { ModelReply, Said } from "../auth/fake-model.ts";
import type { WorkersAiFault, WorkersAiRequest } from "../auth/fake-workers-ai.ts";

const control = (path: string, init?: RequestInit) =>
	fetch(`${inject("upstreamUrl")}/__workers-ai/${path}`, init);

/**
 * Whether this account is offered the included model. Stage configuration decides it; the test
 * stage leaves it off and lets each test account turn it on, so other tests keep their stage.
 */
export async function offerIncluded(context: BrowserContext, offered: boolean) {
	const response = await context.request.put("/api/models/__test/included", { data: { offered } });
	expect(response.status()).toBe(204);
}

export const INCLUDED_PAIR = { connectionId: "included", model: "DeepSeek V4.1 Flash" };

/** Offers this account the included model and makes it the default pair. */
export async function useIncluded(context: BrowserContext) {
	await offerIncluded(context, true);
	const chosen = await context.request.put("/api/models/default", { data: INCLUDED_PAIR });
	expect(chosen.status()).toBe(204);
}

/** Makes fake Workers AI answer the next request naming `fault.model` (or any) with `fault`. */
export async function failNextWorkersAiRequest(fault: WorkersAiFault): Promise<void> {
	const response = await control("fail-next", { method: "POST", body: JSON.stringify(fault) });
	if (!response.ok) throw new Error(`Queuing a Workers AI fault failed: ${response.status}`);
}

/**
 * Makes fake Workers AI stream `reply` to its next request. With none queued, a model offered a
 * tool calls the first one, then answers with what it returned.
 */
export async function replyToNextWorkersAiTurn(reply: ModelReply): Promise<void> {
	const response = await control("reply-next", { method: "POST", body: JSON.stringify(reply) });
	if (!response.ok) throw new Error(`Queuing a Workers AI reply failed: ${response.status}`);
}

/**
 * Makes fake Workers AI stream `reply` to the next request of the bot named `bot`, by its
 * instructions, whatever other bots ask meanwhile or its conversation quotes; only one billed to
 * `account` when it names one. Not for the reviewer, whose request carries no bot's instructions.
 */
export const replyToNextTurnOf = (bot: string, reply: ModelReply, account?: string) =>
	replyToNextWorkersAiTurn({ ...reply, bot, ...(account === undefined ? {} : { account }) });

/**
 * Drops every scripted reply no request took, which would otherwise answer the next test's bots.
 * Resolves to how many there were.
 */
export async function forgetScriptedReplies(): Promise<number> {
	const response = await control("replies", { method: "DELETE" });
	if (!response.ok) throw new Error(`Dropping scripted replies failed: ${response.status}`);
	const answer: unknown = await response.json();
	const left = typeof answer === "object" && answer !== null && "left" in answer ? answer.left : 0;
	return Number(left);
}

/**
 * Between tests: finishes every held reply and drops every scripted one, so nothing a test left
 * behind answers the next. Each step runs even when the other fails.
 */
export async function forgetModelWork(): Promise<void> {
	const released = await control("release-all", { method: "POST" }).catch(() => null);
	await forgetScriptedReplies();
	if (!released?.ok) throw new Error(`Releasing held replies failed: ${released?.status}`);
}

/**
 * Waits until fake Workers AI holds a reply to a request billed to `account`: the model has the
 * request, which a page can show is under way before it does.
 */
export async function whenWorkersAiHolds(account: string): Promise<void> {
	const held = async () => {
		const response = await control(`held?${new URLSearchParams({ account })}`);
		return ((await response.json()) as { held: number }).held;
	};
	await expect.poll(held, { timeout: 15_000 }).toBeGreaterThan(0);
}

/** Finishes every held reply to a request billed to `account`. */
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

/** Every request fake Workers AI received for `account`, or every one at all, less what it said. */
export async function workersAiRequests(account?: string) {
	return (await recorded(account)).map(({ model, metadata, authorization, tools }) => ({
		model,
		metadata,
		authorization,
		tools,
	}));
}

/** The conversation each request billed to `account` carried, in order, as who said what. */
export async function workersAiConversations(account: string): Promise<Said[][]> {
	return (await recorded(account)).map(({ said }) => said);
}
