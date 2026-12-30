import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as z from "zod/mini";

import { BOT_ERASED, type Fact, type FactChange } from "../bot-rpc.ts";
import { personalWorkspace, workspaceBot } from "../db/workspace-schema.ts";
import type { AssignOrder, OrderingTurn, TeamSchedules } from "../workspace-rpc.ts";
import { auth } from "./auth.server.ts";
import { botRoute, factEdit, malformed, noSuchBot } from "./bot-gateway.server.ts";
import { memberSchema } from "./bots.ts";
import type { LostAck } from "./test-stage.ts";
import { threadRoute } from "./thread-gateway.server.ts";
import { workThreadRoute } from "./work-thread-gateway.server.ts";
import {
	deletePublishedFile,
	noSuchFile,
	publishedFiles,
	serveFile,
} from "./workspace-files.server.ts";
import { requestedFileKey } from "./workspace-files.ts";

const MOST_REMEMBERED_OWNERS = 1_000;
const confirmedWorkspaceOf = new Map<string, string>();

function remember(accountId: string, workspaceId: string) {
	if (confirmedWorkspaceOf.size >= MOST_REMEMBERED_OWNERS) confirmedWorkspaceOf.clear();
	confirmedWorkspaceOf.set(accountId, workspaceId);
}

export async function personalWorkspaceId(accountId: string): Promise<string> {
	const confirmed = confirmedWorkspaceOf.get(accountId);
	if (confirmed) return confirmed;
	const db = drizzle(env.DB);
	const [, [mapping]] = await db.batch([
		db
			.insert(personalWorkspace)
			.values({ userId: accountId, workspaceId: `ws-${crypto.randomUUID()}` })
			.onConflictDoNothing(),
		db
			.select({ workspaceId: personalWorkspace.workspaceId })
			.from(personalWorkspace)
			.where(eq(personalWorkspace.userId, accountId)),
	]);
	if (!mapping) throw new Error("The personal workspace mapping vanished");
	remember(accountId, mapping.workspaceId);
	return mapping.workspaceId;
}

async function ownsWorkspace(accountId: string, workspaceId: string): Promise<boolean> {
	if (confirmedWorkspaceOf.get(accountId) === workspaceId) return true;
	const [confirmed] = await drizzle(env.DB)
		.select({ workspaceId: personalWorkspace.workspaceId })
		.from(personalWorkspace)
		.where(
			and(eq(personalWorkspace.userId, accountId), eq(personalWorkspace.workspaceId, workspaceId)),
		);
	if (!confirmed) return false;
	remember(accountId, confirmed.workspaceId);
	return true;
}

export interface Admitted {
	accountId: string;
	workspaceId: string;
	workspace: ReturnType<typeof env.WORKSPACE.getByName>;
}

const notFound = () => Response.json({ error: "No such workspace" }, { status: 404 });

export async function admit(
	headers: Headers,
	workspaceId: string | null,
): Promise<Admitted | Response> {
	const admitted = await admitRefreshing(headers, workspaceId);
	return admitted instanceof Response ? admitted : admitted.admitted;
}

async function admitRefreshing(
	headers: Headers,
	workspaceId: string | null,
): Promise<{ admitted: Admitted; refreshed: Headers } | Response> {
	const upgrading = headers.get("upgrade")?.toLowerCase() === "websocket";
	if (upgrading && headers.get("origin") !== new URL(env.BETTER_AUTH_URL).origin) {
		return Response.json({ error: "Cross-origin upgrade refused" }, { status: 403 });
	}
	const { response: session, headers: refreshed } = await auth.api.getSession({
		headers,
		returnHeaders: true,
	});
	if (!session) return Response.json({ error: "Sign in first" }, { status: 401 });
	const accountId = session.user.id;

	if (workspaceId !== null && !(await ownsWorkspace(accountId, workspaceId))) return notFound();
	const owned = workspaceId ?? (await personalWorkspaceId(accountId));
	return {
		admitted: { accountId, workspaceId: owned, workspace: env.WORKSPACE.getByName(owned) },
		refreshed,
	};
}

const countSchema = z.object({ count: z.number() });

const lateOrderSchema = z.union([
	z.object({ stop: z.string() }),
	z.object({ evict: z.literal(true) }),
]);

const callSchema = z.object({ call: z.string(), args: z.array(z.unknown()) });

const testMetadata = z.record(z.string(), z.string());

async function testHook(request: Request, admitted: Admitted, hook: string): Promise<Response> {
	const { method } = request;
	if (hook === "evict" && method === "POST") {
		await admitted.workspace.evict().catch(() => undefined);
		return new Response(null, { status: 204 });
	}
	if (hook === "tell-fails" && method === "PUT") {
		const sent = countSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		await admitted.workspace.failTellingBots(sent.data.count);
		return new Response(null, { status: 204 });
	}
	if (hook === "listing-fails" && method === "PUT") {
		const sent = countSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		await admitted.workspace.failListing(sent.data.count);
		return new Response(null, { status: 204 });
	}
	if (hook === "lose-acks" && method === "PUT") {
		const sent: unknown = await request.json().catch(() => null);
		await admitted.workspace.loseAcks((sent as { of: LostAck[] }).of);
		return new Response(null, { status: 204 });
	}
	if (hook === "lose-acks" && method === "GET") {
		return Response.json({ of: await admitted.workspace.loseAcks() });
	}
	if (hook === "watch" && method === "PUT") {
		const sent: unknown = await request.json().catch(() => null);
		await admitted.workspace.watchEvery((sent as { quietMs: number }).quietMs);
		return new Response(null, { status: 204 });
	}
	if (hook === "members" && method === "GET") {
		return Response.json(await admitted.workspace.members());
	}
	if (hook === "members" && method === "POST") {
		const sent = memberSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		const added = await admitted.workspace.addSpecialist(sent.data);
		return new Response(null, { status: added ? 204 : 409 });
	}
	if ((hook === "orders/assign" || hook === "orders/create-bot") && method === "POST") {
		const sent: unknown = await request.json().catch(() => null);
		const { requester, order, turn } = sent as {
			requester: string;
			order: AssignOrder & { name: string };
			turn: OrderingTurn;
		};
		const { workspace } = admitted;
		return Response.json(
			hook === "orders/assign"
				? await workspace.assign(requester, order, turn)
				: await workspace.createBot({ bot: requester, turn }, order),
		);
	}
	const late = /^late\/([a-z0-9-]+)$/.exec(hook)?.[1];
	if (late && method === "GET") {
		try {
			return Response.json(await env.BOT.getByName(late).stored());
		} catch (error) {
			return Response.json({ error: error instanceof Error ? error.message : "" });
		}
	}
	if (late && method === "POST") {
		const sent = lateOrderSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		const bot = env.BOT.getByName(late);
		await ("stop" in sent.data ? bot.stop(sent.data.stop) : bot.evict()).catch(() => undefined);
		return new Response(null, { status: 204 });
	}
	if (hook === "call" && method === "POST") {
		const sent = callSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		const { call, args } = sent.data;
		const method: unknown = Reflect.get(admitted.workspace, call);
		if (typeof method !== "function") return malformed();
		const answer: unknown = await Reflect.apply(method, admitted.workspace, args);
		return Response.json({ answer: answer ?? null });
	}
	if (hook === "orders/retry" && method === "POST") {
		const sent = retrySchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		const { requester, task } = sent.data;
		return Response.json(await admitted.workspace.retryTask(requester, task));
	}
	if (hook === "bot-list" && (method === "POST" || method === "DELETE")) {
		const db = drizzle(env.DB);
		const { workspaceId } = admitted;
		if (method === "DELETE") {
			await db.delete(workspaceBot).where(eq(workspaceBot.workspaceId, workspaceId));
		} else {
			const bot = memberSchema.safeParse(await request.json().catch(() => null));
			if (!bot.success) return malformed();
			const { id: botId, name } = bot.data;
			await db.insert(workspaceBot).values({ workspaceId, botId, name });
		}
		return new Response(null, { status: 204 });
	}
	if (hook.startsWith("files/") && method === "PUT") {
		const key = requestedFileKey(admitted.workspaceId, hook.slice("files/".length));
		if (key === null) return Response.json({ error: "Unsafe file key" }, { status: 400 });
		const kept = request.headers.get("x-test-metadata");
		await env.FILES.put(key, await request.arrayBuffer(), {
			httpMetadata: { contentType: request.headers.get("content-type") ?? undefined },
			...(kept ? { customMetadata: testMetadata.parse(JSON.parse(decodeURIComponent(kept))) } : {}),
		});
		return new Response(null, { status: 204 });
	}
	return Response.json({ error: "No such test hook" }, { status: 404 });
}

async function openRoute(request: Request): Promise<Response> {
	const { headers } = request;
	const result = await admitRefreshing(headers, null);
	if (result instanceof Response) return result;
	const { admitted, refreshed } = result;
	if (env.TEST_HOOKS === "on" && headers.get("x-test-interrupt") === "after-mapping") {
		const interrupted = Response.json({ interrupted: admitted.workspaceId }, { status: 503 });
		return withCookies(interrupted, refreshed);
	}
	const failProjection = env.TEST_HOOKS === "on" && headers.get("x-test-fault") === "projection";
	const opened = await admitted.workspace.open(admitted.workspaceId, admitted.accountId, {
		failProjection,
	});
	const answer =
		"refused" in opened
			? Response.json({ error: opened.refused }, { status: 403 })
			: Response.json(opened);
	return withCookies(answer, refreshed);
}

export function withCookies(answer: Response, refreshed: Headers): Response {
	const cookies = refreshed.getSetCookie();
	if (answer.status === 101 || cookies.length === 0) return answer;
	const kept = new Response(answer.body, answer);
	for (const cookie of cookies) kept.headers.append("set-cookie", cookie);
	return kept;
}

const namedObjectSchema = z.object({ object: z.string() });

async function answersAs(stub: { fetch(request: Request): Promise<Response> }, className: string) {
	const response = await stub.fetch(new Request("http://object/"));
	const answer = namedObjectSchema.safeParse(await response.json().catch(() => null));
	return answer.data?.object === className;
}

async function bindings(admitted: Admitted) {
	const probes = {
		DB: async () => (await env.DB.prepare("select 1 as one").first("one")) === 1,
		WORKSPACE: () => answersAs(admitted.workspace, "Workspace"),
		BOT: () => answersAs(env.BOT.getByName(admitted.workspaceId), "Bot"),
		CREDENTIALS: () => answersAs(env.CREDENTIALS.getByName(admitted.accountId), "Credentials"),
		FILES: async () => {
			await env.FILES.head(`${admitted.workspaceId}/`);
			return true;
		},
	};
	const results = await Promise.all(
		Object.entries(probes).map(async ([name, probe]) => {
			const resolved = await probe().catch(() => false);
			return [name, resolved ? "resolved" : "missing"] as const;
		}),
	);
	return Object.fromEntries(results);
}

const retrySchema = z.object({ requester: z.string(), task: z.string() });

const botOrderSchema = z.object({
	operation: z.string().check(z.minLength(1), z.maxLength(100)),
	name: z.string(),
	role: z.optional(z.string()),
});

const PROFILE_FACT = /^\/profile\/([a-z0-9-]+)(\/restore)?$/;
const DELETE_BOT = /^\/bots\/([a-z0-9-]+)(\/deletion)?$/;
const SEEN_TURN = /^\/bots\/([a-z0-9-]+)\/turns\/([a-z0-9-]+)\/seen$/;
const READ_CONVERSATION = /^\/bots\/([a-z0-9-]+)\/read$/;
const readSchema = z.object({ position: z.int().check(z.positive()) });
const shownSchema = z.object({ shown: z.array(z.templateLiteral(["task-", z.uuid()])) });
const UNSHARE = /^\/profile\/([a-z0-9-]+)\/unshare$/;

async function profileRoute(
	request: Request,
	admitted: Admitted,
	rest: string,
): Promise<Response | undefined> {
	const { method } = request;
	if (rest === "/profile" && method === "GET") {
		const facts: Fact[] = await admitted.workspace.sharedProfile();
		return Response.json({ facts }, { headers: { "cache-control": "no-store" } });
	}
	if (rest === "/profile/undo" && method === "POST") {
		const sent: unknown = await request.json().catch(() => null);
		const id = typeof sent === "object" && sent !== null && "change" in sent ? sent.change : null;
		if (typeof id !== "string") return malformed();
		const facts: Fact[] | null = await admitted.workspace.undoSharedChange(id);
		return facts
			? Response.json({ facts })
			: Response.json({ error: "That change can no longer be undone" }, { status: 409 });
	}
	const unsharing = UNSHARE.exec(rest);
	if (unsharing && method === "POST") {
		const unshared: { facts: Fact[]; returned: string } | { refused: string } | null =
			await admitted.workspace.unshare(unsharing[1] ?? "");
		if (!unshared) return Response.json({ error: "No such shared fact" }, { status: 404 });
		return "refused" in unshared
			? Response.json({ error: unshared.refused }, { status: 409 })
			: Response.json(unshared);
	}
	const fact = PROFILE_FACT.exec(rest);
	if (!fact) return undefined;
	const edit = await factEdit(request, method, fact[2]);
	if (edit === undefined) return Response.json({ error: "No such route" }, { status: 404 });
	if (edit === null) return malformed();
	const changed: { change: FactChange; facts: Fact[] } | null =
		await admitted.workspace.changeSharedFact(fact[1] ?? "", edit);
	return changed
		? Response.json(changed)
		: Response.json({ error: "No such fact" }, { status: 404 });
}

async function route(request: Request, admitted: Admitted, rest: string): Promise<Response> {
	const { method } = request;
	if (
		env.TEST_HOOKS === "on" &&
		rest.startsWith("/__test/") &&
		!rest.startsWith("/__test/computer/")
	) {
		return testHook(request, admitted, rest.slice("/__test/".length));
	}
	if (rest === "/bots" && method === "GET") {
		const bots = await drizzle(env.DB)
			.select({ id: workspaceBot.botId, name: workspaceBot.name })
			.from(workspaceBot)
			.where(eq(workspaceBot.workspaceId, admitted.workspaceId))
			.orderBy(workspaceBot.botId);
		return Response.json({ bots });
	}
	if (rest === "/bots" && method === "POST") {
		const sent = botOrderSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		const made = await admitted.workspace.createBot("owner", sent.data);
		return "refused" in made
			? Response.json({ error: made.refused }, { status: 409 })
			: Response.json(made.created, { status: 201 });
	}
	if (rest === "/deleted-bots" && method === "GET") {
		return Response.json(await admitted.workspace.deletedBots(), {
			headers: { "cache-control": "no-store" },
		});
	}
	const deleting = DELETE_BOT.exec(rest);
	if (deleting && method === (deleting[2] ? "GET" : "DELETE")) {
		const [, bot = "", preview] = deleting;
		if (preview) {
			const deletion = await admitted.workspace.deletion(bot);
			return deletion ? Response.json(deletion) : noSuchBot();
		}
		const sent = shownSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		const answer = await admitted.workspace.deleteBot(bot, sent.data.shown);
		if (!answer) return noSuchBot();
		return "refused" in answer
			? Response.json({ error: answer.refused, work: answer.work }, { status: 409 })
			: Response.json(answer);
	}
	if (rest === "/schedules" && method === "GET") {
		const all: TeamSchedules = await admitted.workspace.schedules();
		return Response.json(all, { headers: { "cache-control": "no-store" } });
	}
	const seen = SEEN_TURN.exec(rest);
	if (seen && method === "POST") {
		const [, bot = "", turn = ""] = seen;
		const isSeen = await admitted.workspace.turnSeen(bot, turn);
		return isSeen
			? new Response(null, { status: 204 })
			: Response.json({ error: "That turn isn’t the bot’s latest" }, { status: 409 });
	}
	const read = READ_CONVERSATION.exec(rest);
	if (read && method === "POST") {
		const sent = readSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		const isMember = await admitted.workspace.conversationRead(read[1] ?? "", sent.data.position);
		return isMember ? new Response(null, { status: 204 }) : noSuchBot();
	}
	if (rest === "/reconcile" && method === "POST") {
		await admitted.workspace.reconcileBotList();
		return new Response(null, { status: 204 });
	}
	if (rest.startsWith(FILES) && method === "GET") {
		return serveFile(admitted.workspaceId, rest.slice(FILES.length));
	}
	if (rest.startsWith(FILES) && method === "DELETE") {
		return deletePublishedFile(admitted.workspaceId, rest.slice(FILES.length));
	}
	if (rest === "/files" && method === "GET") {
		const files = await publishedFiles(admitted.workspaceId, async () => ({
			members: await admitted.workspace.members(),
			deleted: await admitted.workspace.deletedBots(),
		}));
		return Response.json({ files }, { headers: { "cache-control": "no-store" } });
	}
	if (rest === "/bindings" && method === "GET") return Response.json(await bindings(admitted));
	if (rest === "/timeline" || rest.startsWith("/timeline/")) {
		if (rest !== "/timeline" || method !== "GET") {
			return Response.json({ error: "The team timeline can't be changed" }, { status: 405 });
		}
		const known = new URL(request.url).searchParams.get("revision") ?? undefined;
		return Response.json(await admitted.workspace.timeline(known));
	}
	const toThread = await threadRoute(request, admitted, rest);
	if (toThread) return toThread;
	const toWorkThread = await workThreadRoute(request, admitted, rest);
	if (toWorkThread) return toWorkThread;
	const toProfile = await profileRoute(request, admitted, rest);
	if (toProfile) return toProfile;
	const toBot = await botRoute(request, admitted, rest).catch((error: unknown) => {
		if (error instanceof Error && error.message.includes(BOT_ERASED)) return noSuchBot();
		throw error;
	});
	if (toBot) return toBot;
	const url = new URL(request.url);
	const forwarded = new Request(new URL(rest + url.search, url.origin), request);
	forwarded.headers.set("x-ditto-workspace-id", admitted.workspaceId);
	return admitted.workspace.fetch(forwarded);
}

const OPEN = "/api/workspaces/open";
const ADDRESSED = /^\/api\/workspaces\/([a-z0-9-]+)(\/.*)?$/;
const FILES = "/files/";

export async function workspaceGateway(request: Request): Promise<Response | undefined> {
	const { pathname } = new URL(request.url);
	if (pathname === OPEN && request.method === "POST") return openRoute(request);
	const addressed = ADDRESSED.exec(pathname);
	if (!addressed) return undefined;
	const rest = addressed[2] ?? "/";
	const result = await admitRefreshing(request.headers, addressed[1] ?? "");
	if (result instanceof Response) {
		return result.status === 404 && rest.startsWith(FILES) ? noSuchFile() : result;
	}
	return withCookies(await route(request, result.admitted, rest), result.refreshed);
}
