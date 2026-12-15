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
 * Drops every scripted reply and fault no request took, which would otherwise answer the next
 * test's bots. Resolves to how many replies there were.
 */
export async function forgetScriptedReplies(): Promise<number> {
	const response = await control("replies", { method: "DELETE" });
	if (!response.ok) throw new Error(`Dropping scripted replies failed: ${response.status}`);
	const answer: unknown = await response.json();
	const left = typeof answer === "object" && answer !== null && "left" in answer ? answer.left : 0;
	return Number(left);
}

/** How long the model must go unasked before a test's work counts as done with it. */
const MODEL_QUIET_MS = 1_500;
/** The longest a test waits for that, so work that never settles can't hold up the next test. */
const MODEL_SETTLE_MS = 20_000;

/**
 * Between tests: finishes every held reply, waits until the model stops being asked, and drops
 * every scripted reply, so nothing a test left behind answers the next. A released reply lets its
 * turn go on, and what that leads to, such as a result its requester then checks, asks the model
 * again: what it asks meanwhile is released too. Each step runs even when another fails.
 */
export async function forgetModelWork(): Promise<void> {
	const activity = async () => {
		const response = await control("activity").catch(() => null);
		return response?.ok ? ((await response.json()) as { requests: number }).requests : null;
	};
	let failed: number | undefined;
	let seen = await activity();
	let quietSince = Date.now();
	const started = Date.now();
	while (Date.now() - quietSince < MODEL_QUIET_MS && Date.now() - started < MODEL_SETTLE_MS) {
		const released = await control("release-all", { method: "POST" }).catch(() => null);
		if (!released?.ok) failed = released?.status ?? 0;
		await new Promise((resolve) => setTimeout(resolve, 250));
		const now = await activity();
		if (now !== seen) {
			seen = now;
			quietSince = Date.now();
		}
	}
	await forgetScriptedReplies();
	if (failed !== undefined) throw new Error(`Releasing held replies failed: ${failed}`);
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
