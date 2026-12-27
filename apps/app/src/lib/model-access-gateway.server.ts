import { redirect } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { eq, sum } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as z from "zod/mini";

import type { CredentialsRpc, IdleBots, IdleBotsView } from "../credentials-rpc.ts";
import { includedSpending } from "../db/included-schema.ts";
import { personalWorkspace, workspaceBot } from "../db/workspace-schema.ts";
import { auth } from "./auth.server.ts";
import { accessSchema, editSchema, newConnectionSchema } from "./model-connections-schema.ts";
import { isLimitScope } from "./spending.ts";
import { withCookies } from "./workspace-gateway.server.ts";

const MODELS = /^\/api\/models(\/.*)?$/;
const CONNECTION = /^\/([a-z0-9-]+)$/;
const CONNECTION_MODELS = /^\/([a-z0-9-]+)\/listing$/;
const CONNECTION_CHECK = /^\/([a-z0-9-]+)\/check$/;

const offeredForTest = z.union([z.boolean(), z.array(z.string())]);
const credentialsFaults = z.object({
	alarms: z.optional(z.number()),
	answers: z.optional(z.number()),
	records: z.optional(z.number()),
});

const noConnection = () => Response.json({ error: "No such connection" }, { status: 404 });
const badRequest = () => Response.json({ error: "Malformed request" }, { status: 400 });

async function body(request: Request): Promise<Record<string, unknown> | null> {
	const parsed: unknown = await request.json().catch(() => null);
	return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
}

export async function idleBotsView({ on, last }: IdleBots): Promise<IdleBotsView> {
	if (!last) return { on };
	const [named] = await drizzle(env.DB)
		.select({ name: workspaceBot.name })
		.from(workspaceBot)
		.where(eq(workspaceBot.botId, last.botId))
		.limit(1);
	const { botId: _, ...tidy } = last;
	return { on, last: { bot: named?.name ?? "A bot", ...tidy } };
}

async function idleSoon(accountId: string): Promise<void> {
	const db = drizzle(env.DB);
	const bots = await db
		.select({ botId: workspaceBot.botId })
		.from(workspaceBot)
		.innerJoin(personalWorkspace, eq(personalWorkspace.workspaceId, workspaceBot.workspaceId))
		.where(eq(personalWorkspace.userId, accountId));
	const woken = await Promise.allSettled(
		bots.map(({ botId }) => env.BOT.getByName(botId).idleSoon(accountId)),
	);
	for (const each of woken) {
		if (each.status === "rejected") console.error("An idle bot wasn't woken:", each.reason);
	}
}

async function route(request: Request, accountId: string, rest: string): Promise<Response> {
	const { method } = request;
	const credentials = env.CREDENTIALS.getByName(accountId);
	if (rest === "/" && method === "GET") return Response.json(await credentials.view());
	if (rest === "/idle" && method === "GET") {
		return Response.json(await idleBotsView(await credentials.idleBots()), {
			headers: { "cache-control": "no-store" },
		});
	}
	if (rest === "/idle" && method === "PUT") {
		const sent = await body(request);
		if (typeof sent?.on !== "boolean") return badRequest();
		await credentials.letIdleBotsTidy(sent.on);
		if (sent.on) await idleSoon(accountId);
		return new Response(null, { status: 204 });
	}
	if (rest === "/" && method === "POST") {
		const { data: asked } = newConnectionSchema.safeParse(await body(request));
		if (!asked) return badRequest();
		const result: Awaited<ReturnType<CredentialsRpc["connectProvider"]>> =
			await credentials.connectProvider(asked);
		return Response.json(result, { status: "failure" in result ? 422 : 201 });
	}
	if (rest === "/listing" && method === "POST") {
		const { data: access } = accessSchema.safeParse(await body(request));
		if (!access) return badRequest();
		const answer: Awaited<ReturnType<CredentialsRpc["checkKey"]>> =
			await credentials.checkKey(access);
		return Response.json(answer, { status: "failure" in answer ? 422 : 200 });
	}
	if (rest === "/default" && method === "PUT") {
		const sent = await body(request);
		if (typeof sent?.connectionId !== "string" || typeof sent.model !== "string") {
			return badRequest();
		}
		const chosen = await credentials.chooseDefault({
			connectionId: sent.connectionId,
			model: sent.model,
		});
		return chosen
			? new Response(null, { status: 204 })
			: Response.json({ error: "No such connection or model" }, { status: 404 });
	}
	const listing = CONNECTION_MODELS.exec(rest)?.[1];
	if (listing && method === "GET") {
		const listed: Awaited<ReturnType<CredentialsRpc["listModels"]>> =
			await credentials.listModels(listing);
		return listed ? Response.json({ listed }) : noConnection();
	}
	const connectionId = CONNECTION.exec(rest)?.[1];
	if (connectionId && method === "PUT") {
		const { data: edit } = editSchema.safeParse(await body(request));
		if (!edit) return badRequest();
		const result: Awaited<ReturnType<CredentialsRpc["edit"]>> = await credentials.edit(
			connectionId,
			edit,
		);
		if (!result) return noConnection();
		return "failure" in result
			? Response.json(result, { status: 422 })
			: new Response(null, { status: 204 });
	}
	if (connectionId && method === "DELETE") {
		return (await credentials.disconnect(connectionId))
			? new Response(null, { status: 204 })
			: noConnection();
	}
	const checked = CONNECTION_CHECK.exec(rest)?.[1];
	if (checked && method === "POST") {
		const state: Awaited<ReturnType<CredentialsRpc["check"]>> = await credentials.check(checked);
		return state ? Response.json({ state }) : noConnection();
	}
	if (env.TEST_HOOKS === "on" && rest === "/__test/stored" && method === "GET") {
		return Response.json(await credentials.stored());
	}
	if (env.TEST_HOOKS === "on" && rest === "/__test/stored" && method === "PUT") {
		const sent = await body(request);
		if (!sent) return badRequest();
		await credentials.writeStored(sent);
		return new Response(null, { status: 204 });
	}
	if (env.TEST_HOOKS === "on" && rest === "/__test/included" && method === "PUT") {
		const sent = await body(request);
		const { data: offered } = offeredForTest.safeParse(sent?.offered);
		if (offered === undefined) return badRequest();
		await credentials.offerIncluded(offered);
		return new Response(null, { status: 204 });
	}
	if (env.TEST_HOOKS === "on" && rest === "/__test/limit" && method === "PUT") {
		const { limit = null, scope } = (await body(request)) ?? {};
		if (typeof limit !== "number" && limit !== null) return badRequest();
		if (!isLimitScope(scope)) return badRequest();
		await credentials.limitIncluded(scope, limit);
		return new Response(null, { status: 204 });
	}
	if (env.TEST_HOOKS === "on" && rest === "/__test/deployment-spending" && method === "GET") {
		const month = new Date().toISOString().slice(0, 7);
		const [spending] = await drizzle(env.DB)
			.select({ owed: sum(includedSpending.owed) })
			.from(includedSpending)
			.where(eq(includedSpending.month, month));
		return Response.json({ owed: Number(spending?.owed ?? 0) });
	}
	if (env.TEST_HOOKS === "on" && rest === "/__test/fail-next" && method === "PUT") {
		const { data: faults } = credentialsFaults.safeParse(await body(request));
		if (!faults) return badRequest();
		await credentials.failNext(faults);
		return new Response(null, { status: 204 });
	}
	return Response.json({ error: "No such route" }, { status: 404 });
}

export async function modelAccessGateway(request: Request): Promise<Response | undefined> {
	const matched = MODELS.exec(new URL(request.url).pathname);
	if (!matched) return undefined;
	const { response: session, headers: refreshed } = await auth.api.getSession({
		headers: request.headers,
		returnHeaders: true,
	});
	if (!session) return Response.json({ error: "Sign in first" }, { status: 401 });
	return withCookies(await route(request, session.user.id, matched[1] ?? "/"), refreshed);
}

export async function signedInCredentials(headers: Headers) {
	const session = await auth.api.getSession({ headers });
	if (!session) throw redirect({ to: "/sign-in" });
	return env.CREDENTIALS.getByName(session.user.id);
}
