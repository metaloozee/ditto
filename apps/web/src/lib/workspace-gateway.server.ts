import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as z from "zod/mini";

import type { Fact, FactChange } from "../bot-rpc.ts";
import { personalWorkspace, workspaceBot } from "../db/workspace-schema.ts";
import type { AssignOrder, Member, OrderingTurn } from "../workspace-rpc.ts";
import { auth } from "./auth.server.ts";
import { botRoute, factEdit, malformed, noSuchBot } from "./bot-gateway.server.ts";
import type { LostAck } from "./test-stage.ts";
import { threadRoute } from "./thread-gateway.server.ts";
import {
	deletePublishedFile,
	noSuchFile,
	publishedFiles,
	serveFile,
} from "./workspace-files.server.ts";
import { requestedFileKey } from "./workspace-files.ts";

/**
 * The ID of the account's personal workspace, recorded in D1 on first use. Racing first
 * calls insert different IDs; the account's primary key keeps one, so every call agrees.
 */
export async function personalWorkspaceId(accountId: string): Promise<string> {
	const db = drizzle(env.DB);
	await db
		.insert(personalWorkspace)
		.values({ userId: accountId, workspaceId: `ws-${crypto.randomUUID()}` })
		.onConflictDoNothing();
	const [mapping] = await db
		.select({ workspaceId: personalWorkspace.workspaceId })
		.from(personalWorkspace)
		.where(eq(personalWorkspace.userId, accountId));
	if (!mapping) throw new Error("The personal workspace mapping vanished");
	return mapping.workspaceId;
}

/** A request the gateway let through, with every identity resolved on the server. */
export interface Admitted {
	accountId: string;
	workspaceId: string;
	workspace: ReturnType<typeof env.WORKSPACE.getByName>;
}

// Another account's workspace and an unknown one answer alike, so IDs can't be probed.
const notFound = () => Response.json({ error: "No such workspace" }, { status: 404 });

/**
 * The only way to a Workspace object. Resolves the Ditto account from the session, refuses
 * an upgrade from another origin, checks in D1 that the account owns `workspaceId` (`null`
 * for its personal workspace, provisioned on first use) and derives the object from that
 * row. Answers a refusal before any object is reached.
 */
export async function admit(
	headers: Headers,
	workspaceId: string | null,
): Promise<Admitted | Response> {
	const admitted = await admitRefreshing(headers, workspaceId);
	return admitted instanceof Response ? admitted : admitted.admitted;
}

/** `admit`, also returning the session refresh's cookies for a caller outside TanStack Start. */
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

	let owned: string | undefined;
	if (workspaceId === null) {
		owned = await personalWorkspaceId(accountId);
	} else {
		const [row] = await drizzle(env.DB)
			.select({ workspaceId: personalWorkspace.workspaceId })
			.from(personalWorkspace)
			.where(
				and(
					eq(personalWorkspace.userId, accountId),
					eq(personalWorkspace.workspaceId, workspaceId),
				),
			);
		owned = row?.workspaceId;
	}
	if (owned === undefined) return notFound();
	return {
		admitted: { accountId, workspaceId: owned, workspace: env.WORKSPACE.getByName(owned) },
		refreshed,
	};
}

/** Test stage only: how many more tries of something fail. */
const countSchema = z.object({ count: z.number() });

const callSchema = z.object({ call: z.string(), args: z.array(z.unknown()) });

/** Test stage only: what is kept with a seeded file, as a publication keeps it. */
const testMetadata = z.record(z.string(), z.string());

/** Test stage only: owner-only hooks that evict the object, read and damage its state, or seed its files. */
async function testHook(request: Request, admitted: Admitted, hook: string): Promise<Response> {
	const { method } = request;
	if (hook === "evict" && method === "POST") {
		// The abort rejects the call that caused it.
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
		// oxlint-disable-next-line ditto/decode-json -- Baseline: this read predates the rule.
		const added = await admitted.workspace.addSpecialist((await request.json()) as Member);
		return new Response(null, { status: added ? 204 : 409 });
	}
	if ((hook === "orders/assign" || hook === "orders/create-bot") && method === "POST") {
		// An order sent as any bot would send it, so a test can claim what the real one can't.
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
		// A call to a bot that passed its membership check before the bot was deleted.
		try {
			return Response.json(await env.BOT.getByName(late).stored());
		} catch (error) {
			return Response.json({ error: error instanceof Error ? error.message : "" });
		}
	}
	if (hook === "call" && method === "POST") {
		// Any call a bot's object could still make to its Workspace, sent as that bot would send it.
		const sent = callSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		const { call, args } = sent.data;
		const method: unknown = Reflect.get(admitted.workspace, call);
		if (typeof method !== "function") return malformed();
		const answer: unknown = await Reflect.apply(method, admitted.workspace, args);
		return Response.json({ answer: answer ?? null });
	}
	if (hook === "orders/retry" && method === "POST") {
		// A retry sent as any bot would send it.
		const sent = retrySchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		const { requester, task } = sent.data;
		return Response.json(await admitted.workspace.retryTask(requester, task));
	}
	if (hook === "bot-list" && (method === "POST" || method === "DELETE")) {
		// Writes the D1 bot list behind the object's back, as a failed or stray write would.
		const db = drizzle(env.DB);
		const { workspaceId } = admitted;
		if (method === "DELETE") {
			await db.delete(workspaceBot).where(eq(workspaceBot.workspaceId, workspaceId));
		} else {
			// oxlint-disable-next-line ditto/decode-json -- Baseline: this read predates the rule.
			const bot = (await request.json()) as Member;
			await db.insert(workspaceBot).values({ workspaceId, botId: bot.id, name: bot.name });
		}
		return new Response(null, { status: 204 });
	}
	if (hook.startsWith("files/") && method === "PUT") {
		// Seeds the owner's own file, as #20 and #21 will publish one.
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

/** Opens the personal workspace, with the test stage's interrupt and fault hooks. */
async function openRoute(request: Request): Promise<Response> {
	const { headers } = request;
	const result = await admitRefreshing(headers, null);
	if (result instanceof Response) return result;
	const { admitted, refreshed } = result;
	if (env.TEST_HOOKS === "on" && headers.get("x-test-interrupt") === "after-mapping") {
		// Stops after the D1 mapping, before the object is reached.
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

/** Carries the session refresh's cookies on an answer, except a WebSocket upgrade. */
export function withCookies(answer: Response, refreshed: Headers): Response {
	const cookies = refreshed.getSetCookie();
	if (answer.status === 101 || cookies.length === 0) return answer;
	const kept = new Response(answer.body, answer);
	for (const cookie of cookies) kept.headers.append("set-cookie", cookie);
	return kept;
}

/** Calls a Durable Object's `GET /` and checks it answers as the class it should be. */
async function answersAs(stub: { fetch(request: Request): Promise<Response> }, className: string) {
	const response = await stub.fetch(new Request("http://object/"));
	// oxlint-disable-next-line ditto/decode-json -- Baseline: this read predates the rule.
	const answer = (await response.json()) as { object?: unknown };
	return answer.object === className;
}

/**
 * Whether each named binding resolves in this deployment, touched as the owner's own requests
 * would touch it. Never starts the shared computer.
 */
async function bindings(admitted: Admitted) {
	const probes = {
		DB: async () => (await env.DB.prepare("select 1 as one").first("one")) === 1,
		WORKSPACE: () => answersAs(admitted.workspace, "Workspace"),
		BOT: () => answersAs(env.BOT.getByName(admitted.workspaceId), "Bot"),
		CREDENTIALS: () => answersAs(env.CREDENTIALS.getByName(admitted.accountId), "Credentials"),
		FILES: async () => {
			// A missing key answers null; only a missing or broken bucket throws.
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
/** A bot to delete, or what the owner is told before they do. */
const DELETE_BOT = /^\/bots\/([a-z0-9-]+)(\/deletion)?$/;
/** The task trees the owner was told deleting the bot cancels. */
const shownSchema = z.object({ shown: z.array(z.templateLiteral(["task-", z.uuid()])) });
const UNSHARE = /^\/profile\/([a-z0-9-]+)\/unshare$/;

/**
 * Answers the owner's side of the shared profile, as a bot's own memory is answered: the profile
 * (`GET /profile`), a fact's change under `/profile/<factId>`, and `POST /profile/undo`, plus
 * Undo on a share, which gives a fact back to the bot that passed it on
 * (`POST /profile/<factId>/unshare`). Nothing here adds to it: only a bot passing on the owner's
 * own words does. Leaves other paths alone.
 */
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

/** Answers an admitted request in the Worker, or forwards it to the workspace's object. */
async function route(request: Request, admitted: Admitted, rest: string): Promise<Response> {
	const { method } = request;
	// The object answers its own computer hooks, behind the same TEST_HOOKS switch.
	if (
		env.TEST_HOOKS === "on" &&
		rest.startsWith("/__test/") &&
		!rest.startsWith("/__test/computer/")
	) {
		return testHook(request, admitted, rest.slice("/__test/".length));
	}
	// Read from the D1 projection, so listing bots never wakes the object.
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
	// Read-only: nothing edits or deletes an entry through it.
	if (rest === "/timeline" || rest.startsWith("/timeline/")) {
		if (rest !== "/timeline" || method !== "GET") {
			return Response.json({ error: "The team timeline can't be changed" }, { status: 405 });
		}
		return Response.json({ entries: await admitted.workspace.timeline() });
	}
	const toThread = await threadRoute(request, admitted, rest);
	if (toThread) return toThread;
	const toProfile = await profileRoute(request, admitted, rest);
	if (toProfile) return toProfile;
	const toBot = await botRoute(request, admitted, rest);
	if (toBot) return toBot;
	const url = new URL(request.url);
	const forwarded = new Request(new URL(rest + url.search, url.origin), request);
	// Replaces anything the client sent, so only the server-resolved ID reaches the object.
	forwarded.headers.set("x-ditto-workspace-id", admitted.workspaceId);
	return admitted.workspace.fetch(forwarded);
}

const OPEN = "/api/workspaces/open";
const ADDRESSED = /^\/api\/workspaces\/([a-z0-9-]+)(\/.*)?$/;
const FILES = "/files/";

/**
 * Answers `POST /api/workspaces/open` and every request or WebSocket upgrade under
 * `/api/workspaces/<id>`, admitting each before it reaches anything of the workspace's.
 * Leaves other paths alone.
 */
export async function workspaceGateway(request: Request): Promise<Response | undefined> {
	const { pathname } = new URL(request.url);
	if (pathname === OPEN && request.method === "POST") return openRoute(request);
	const addressed = ADDRESSED.exec(pathname);
	if (!addressed) return undefined;
	const rest = addressed[2] ?? "/";
	const result = await admitRefreshing(request.headers, addressed[1] ?? "");
	if (result instanceof Response) {
		// Another account's file and a missing one answer alike, so keys can't be probed.
		return result.status === 404 && rest.startsWith(FILES) ? noSuchFile() : result;
	}
	return withCookies(await route(request, result.admitted, rest), result.refreshed);
}
