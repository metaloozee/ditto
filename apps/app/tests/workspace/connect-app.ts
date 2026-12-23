import type { BrowserContext } from "playwright";
import { expect, inject } from "vite-plus/test";

import type { AppConsent, ComposioPlan } from "../auth/fake-composio.ts";

export const composio = (path: string, init?: RequestInit) =>
	fetch(`${inject("upstreamUrl")}/__composio/${path}`, init);

export async function plan(next: ComposioPlan) {
	const set = await composio("plan", { method: "PUT", body: JSON.stringify(next) });
	expect(set.status).toBe(204);
}

export const connections = async (context: BrowserContext) =>
	(await (await context.request.get("/api/apps")).json()) as {
		id: string;
		app: { id: string };
		who?: string;
	}[];

export async function startConnecting(context: BrowserContext, app = "github") {
	const started = await context.request.post(`/api/apps/${app}/connect`);
	expect(started.status(), await started.text()).toBe(200);
	return ((await started.json()) as { url: string }).url;
}

export async function consentAt(context: BrowserContext, link: string) {
	const consented = await context.request.get(link, { maxRedirects: 0 });
	expect(consented.status()).toBe(302);
	return consented.headers().location ?? "";
}

export async function comeBack(context: BrowserContext, callback: string) {
	const landed = await context.request.get(callback, { maxRedirects: 0 });
	expect(landed.status()).toBe(303);
	return new URL(landed.headers().location ?? "", inject("appUrl"));
}

export async function connect(context: BrowserContext, consent: AppConsent, app = "github") {
	await plan({ consent, ownGmailApp: true });
	return comeBack(context, await consentAt(context, await startConnecting(context, app)));
}

export async function connected(context: BrowserContext, who: string | AppConsent, app = "github") {
	await connect(context, typeof who === "string" ? { who } : who, app);
	const made = (await connections(context)).at(-1);
	if (!made) throw new Error(`${app} didn't connect`);
	return made.id;
}

export function appAccess(context: BrowserContext, workspaceId: string) {
	const path = `/api/workspaces/${workspaceId}/app-access`;
	const put = async (to: string, data: unknown) =>
		(await context.request.put(`${path}/${to}`, { data })).status();
	return {
		all: async () => {
			const read = await context.request.get(path);
			return read.ok() ? ((await read.json()) as { access: unknown[] }).access : read.status();
		},
		turn: (connection: string, bot: string, on: boolean) => put(`${connection}/${bot}`, { on }),
		choose: (connection: string, bot: string, repository: string, on = true) =>
			put(`${connection}/${bot}/repositories`, { repository, on }),
		check: async (
			bot: string,
			connection: string,
			args: Record<string, unknown> = { owner: "acme", repo: "web" },
			action = {
				slug: "GITHUB_LIST_REPOSITORY_ISSUES",
				parameters: { required: ["owner", "repo"], properties: { owner: {}, repo: {} } },
			},
		) => {
			const answer = await context.request.post(`/api/workspaces/${workspaceId}/__test/call`, {
				data: { call: "checkAppCall", args: [bot, connection, action, args] },
			});
			expect(answer.status(), await answer.text()).toBe(200);
			return ((await answer.json()) as { answer: unknown }).answer;
		},
	};
}

export async function disconnectApp(context: BrowserContext, connection: string) {
	const answer = await context.request.delete(`/api/apps/connections/${connection}`);
	return { status: answer.status(), body: (await answer.json()) as unknown };
}

export async function evictCredentials(context: BrowserContext) {
	expect((await context.request.post("/api/apps/__test/evict")).status()).toBe(204);
}

export async function makeCleanUpDue(context: BrowserContext) {
	expect((await context.request.post("/api/apps/__test/due")).status()).toBe(204);
}
