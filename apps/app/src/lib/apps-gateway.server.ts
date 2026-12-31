import { env } from "cloudflare:workers";
import * as z from "zod/mini";

import type {
	AppConnectRefusal,
	CredentialsRpc,
	NameRefusal,
	PrivateCodeStartRefusal,
} from "../credentials-rpc.ts";
import { answeredViaSchema } from "../workspace-rpc.ts";
import { type ConnectReturn, whyUnrevokedSchema } from "./apps.ts";
import { auth } from "./auth.server.ts";
import { personalWorkspaceId, withCookies } from "./workspace-gateway.server.ts";

const APPS = /^\/api\/apps(\/.*)?$/;
const CONNECT = /^\/([a-z0-9_-]{1,100})\/connect$/;
const RECONNECT = /^\/reconnects\/(reconnect-[a-f0-9-]{1,64})$/;
const reconnectSchema = z.object({ via: answeredViaSchema });
const RECONNECT_CONNECTION = /^\/connections\/([a-z0-9-]{1,64})\/reconnect$/;
const UNREVOKED = /^\/unrevoked\/([a-z0-9-]{1,64})$/;
const seenSchema = z.object({ why: whyUnrevokedSchema });
const CONNECTION = /^\/connections\/([a-z0-9-]{1,64})$/;
const NAMED_CONNECTION = /^\/connections\/([a-z0-9-]{1,64})\/name$/;
const nameSchema = z.object({ name: z.string().check(z.trim(), z.maxLength(255)) });
const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,64}$/;

const REFUSED: Record<AppConnectRefusal | NameRefusal, { status: number; error: string }> = {
	off: { status: 403, error: "Apps aren’t set up here." },
	unavailable: { status: 502, error: "Composio isn’t responding. Try again in a moment." },
	"not-asked": {
		status: 409,
		error: "This request was already answered, or the bot doesn’t have the app anymore.",
	},
	"not-connected": { status: 404, error: "This account isn’t connected anymore." },
	"name-taken": {
		status: 409,
		error: "That name didn’t save. Another account may already use it, so try a different one.",
	},
	"not-offered": { status: 404, error: "This app can’t be connected here." },
};

const PRIVATE_CODE_REFUSED: Record<PrivateCodeStartRefusal, { status: number; error: string }> = {
	off: { status: 403, error: "Private code isn’t set up on this Ditto." },
	"not-one-account": {
		status: 409,
		error: "Keep one GitHub account connected, then add private code.",
	},
	unavailable: { status: 502, error: "GitHub isn’t responding. Try again in a moment." },
};

const fresh = (data: unknown) => Response.json(data, { headers: { "cache-control": "no-store" } });

const goTo = (path: string) =>
	new Response(null, { status: 303, headers: { location: path, "cache-control": "no-store" } });

function backToWhereItBegan({ app, outcome, connection, askedBy }: ConnectReturn): Response {
	if (askedBy) {
		const { bot, via, workThread } = askedBy;
		const isAskedInThread = workThread !== undefined && via === "conversation";
		const search = new URLSearchParams({
			askedBy: bot,
			via,
			outcome,
			...(isAskedInThread && { workThread }),
		});
		return goTo(`/?${search}`);
	}
	const search = new URLSearchParams({
		view: "apps",
		...(app && { app }),
		outcome,
		...(connection && { connection }),
	});
	return goTo(`/?${search}`);
}

interface SignedIn {
	accountId: string;
	sessionId: string;
}

async function finish(url: URL, signedIn: SignedIn | null): Promise<Response> {
	const attemptId = url.searchParams.get("attempt") ?? "";
	const owner = url.searchParams.get("owner") ?? "";
	if (!signedIn || owner !== signedIn.accountId) {
		if (ACCOUNT_ID.test(owner)) {
			await env.CREDENTIALS.getByName(owner).abandonConnectingApp(attemptId);
		}
		return signedIn ? backToWhereItBegan({ outcome: "spent" }) : goTo("/sign-in");
	}
	const finished: Awaited<ReturnType<CredentialsRpc["finishConnectingApp"]>> =
		await env.CREDENTIALS.getByName(owner).finishConnectingApp(signedIn.sessionId, {
			attemptId,
			accountId: url.searchParams.get("connected_account_id") ?? undefined,
			failed: url.searchParams.get("status") === "failed",
		});
	return backToWhereItBegan(finished);
}

async function finishPrivateCode(url: URL, signedIn: SignedIn | null): Promise<Response> {
	if (!signedIn) return goTo("/sign-in");
	const { searchParams } = url;
	const finished: Awaited<ReturnType<CredentialsRpc["finishPrivateCode"]>> =
		await env.CREDENTIALS.getByName(signedIn.accountId).finishPrivateCode(signedIn.sessionId, {
			state: searchParams.get("state") ?? undefined,
			code: searchParams.get("code") ?? undefined,
			isDenied: searchParams.has("error"),
			awaitsOrganization: searchParams.get("setup_action") === "request",
		});
	if ("goTo" in finished) return goTo(finished.goTo);
	const privateCode = "problem" in finished ? finished.problem : "added";
	return goTo(`/?${new URLSearchParams({ view: "apps", app: "github", privateCode })}`);
}

async function disconnect(accountId: string, connection: string): Promise<Response> {
	const workspaceId = await personalWorkspaceId(accountId);
	try {
		const ended: Awaited<ReturnType<CredentialsRpc["disconnectApp"]>> =
			await env.CREDENTIALS.getByName(accountId).disconnectApp(connection, workspaceId);
		if (ended) return fresh(ended);
		return Response.json({ error: "This account isn’t connected anymore." }, { status: 404 });
	} catch (error) {
		console.error("Disconnecting an app was interrupted:", error);
		const said = "Disconnecting was interrupted. Try again to see how it went.";
		return Response.json({ error: said }, { status: 503 });
	}
}

function leaving(started: { url: string } | { refused: AppConnectRefusal }): Response {
	if (!("refused" in started)) return fresh(started);
	const { status, error } = REFUSED[started.refused];
	return Response.json({ error }, { status });
}

async function route(
	body: Request,
	{ accountId, sessionId }: SignedIn,
	rest: string,
): Promise<Response> {
	const { method } = body;
	const credentials = env.CREDENTIALS.getByName(accountId);
	if (rest === "/" && method === "GET") return fresh(await credentials.connectedApps());
	if (rest === "/catalogue" && method === "GET") return fresh(await credentials.offeredApps());
	if (rest === "/unrevoked" && method === "GET") return fresh(await credentials.unrevokedApps());
	const unrevoked = UNREVOKED.exec(rest)?.[1];
	if (unrevoked && method === "POST") {
		const seen = seenSchema.safeParse(await body.json().catch(() => null)).data;
		if (!seen) return Response.json({ error: "Send { why }" }, { status: 400 });
		await credentials.sawUnrevokedApp(unrevoked, seen.why);
		return new Response(null, { status: 204 });
	}
	if (rest === "/github/private-code" && method === "GET") {
		return fresh(await credentials.privateCode());
	}
	if (rest === "/github/private-code" && method === "POST") {
		const started: Awaited<ReturnType<CredentialsRpc["startPrivateCode"]>> =
			await credentials.startPrivateCode(sessionId);
		if (!("refused" in started)) return fresh(started);
		const { status, error } = PRIVATE_CODE_REFUSED[started.refused];
		return Response.json({ error }, { status });
	}
	const app = CONNECT.exec(rest)?.[1];
	if (app && method === "POST") {
		const started: Awaited<ReturnType<CredentialsRpc["connectApp"]>> = await credentials.connectApp(
			sessionId,
			app,
		);
		return leaving(started);
	}
	const request = RECONNECT.exec(rest)?.[1];
	if (request && method === "POST") {
		const sent = reconnectSchema.safeParse(await body.json().catch(() => null)).data;
		if (!sent) {
			return Response.json({ error: "Send { via: desk | conversation }" }, { status: 400 });
		}
		const workspaceId = await personalWorkspaceId(accountId);
		const started: Awaited<ReturnType<CredentialsRpc["reconnectApp"]>> =
			await credentials.reconnectApp(sessionId, { workspaceId, request, via: sent.via });
		return leaving(started);
	}
	const lost = RECONNECT_CONNECTION.exec(rest)?.[1];
	if (lost && method === "POST") {
		const workspaceId = await personalWorkspaceId(accountId);
		const started: Awaited<ReturnType<CredentialsRpc["reconnectAppFromSettings"]>> =
			await credentials.reconnectAppFromSettings(sessionId, lost, workspaceId);
		return leaving(started);
	}
	const named = NAMED_CONNECTION.exec(rest)?.[1];
	if (named && method === "PUT") {
		const sent = nameSchema.safeParse(await body.json().catch(() => null)).data;
		if (!sent) {
			return Response.json({ error: "Use a name of at most 255 characters." }, { status: 400 });
		}
		const answer: Awaited<ReturnType<CredentialsRpc["nameApp"]>> = await credentials.nameApp(
			named,
			sent.name,
		);
		if ("named" in answer) return new Response(null, { status: 204 });
		const { status, error } = REFUSED[answer.refused];
		return Response.json({ error }, { status });
	}
	const connection = CONNECTION.exec(rest)?.[1];
	if (connection && method === "DELETE") return disconnect(accountId, connection);
	if (env.TEST_HOOKS === "on" && rest === "/__test/evict" && method === "POST") {
		await credentials.evict().catch(() => undefined);
		return new Response(null, { status: 204 });
	}
	if (env.TEST_HOOKS === "on" && rest === "/__test/due" && method === "POST") {
		await credentials.makeAppCleanUpDue();
		return new Response(null, { status: 204 });
	}
	if (env.TEST_HOOKS === "on" && rest === "/__test/key" && method === "DELETE") {
		await credentials.loseComposioKey();
		return new Response(null, { status: 204 });
	}
	if (env.TEST_HOOKS === "on" && rest === "/__test/github-app" && method === "DELETE") {
		await credentials.loseGitHubApp();
		return new Response(null, { status: 204 });
	}
	return Response.json({ error: "No such route" }, { status: 404 });
}

export async function appsGateway(request: Request): Promise<Response | undefined> {
	const url = new URL(request.url);
	const matched = APPS.exec(url.pathname);
	if (!matched) return undefined;
	const { response: session, headers: refreshed } = await auth.api.getSession({
		headers: request.headers,
		returnHeaders: true,
	});
	const signedIn = session && { accountId: session.user.id, sessionId: session.session.id };
	const rest = matched[1] ?? "/";
	if (rest === "/return" && request.method === "GET") {
		return withCookies(await finish(url, signedIn), refreshed);
	}
	if (rest === "/github/return" && request.method === "GET") {
		return withCookies(await finishPrivateCode(url, signedIn), refreshed);
	}
	if (!signedIn) return Response.json({ error: "Sign in first" }, { status: 401 });
	return withCookies(await route(request, signedIn, rest), refreshed);
}
