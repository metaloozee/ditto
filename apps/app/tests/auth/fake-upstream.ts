import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

import { fakeComposio } from "./fake-composio.ts";
import { answersChallenge, fakeGitHubApp } from "./fake-github-app.ts";
import {
	chatChunk,
	chatEvents,
	Held,
	type ModelReply,
	responsesEvents,
	type Said,
	saidIn,
	sseEvent,
	stream as streamReply,
} from "./fake-model.ts";
import { fakeWorkersAi } from "./fake-workers-ai.ts";

export type GitHubIdentity = {
	id: number;
	login: string;
	name: string | null;
	email: string | null;
	emails: { email: string; primary: boolean; verified: boolean }[];
};

export type SentEmail = { from: string; to: string[]; subject: string; text: string };

export type GitHubAuthorization = GitHubIdentity | { cancel: true };

export type GoogleIdentity = {
	sub: string;
	email: string;
	email_verified: boolean;
	name?: string;
	given_name?: string;
	family_name?: string;
};

export type GoogleAuthorization = GoogleIdentity | { cancel: true };

export type OpenCodeApi = "responses" | "chat-completions";

const OPENCODE = "/opencode.ai/inference/openai/v1";
const OPENAI = "/api.openai.com/v1";
const OPENROUTER = "/openrouter.ai/api/v1";
const OPENCODE_APIS: Record<string, OpenCodeApi> = {
	[`${OPENCODE}/responses`]: "responses",
	[`${OPENCODE}/chat/completions`]: "chat-completions",
	[`${OPENAI}/responses`]: "responses",
	[`${OPENAI}/chat/completions`]: "chat-completions",
	[`${OPENROUTER}/chat/completions`]: "chat-completions",
};
const OPENAI_LISTED = ["gpt-6.2-sol", "gpt-6-luna"];
const OPENROUTER_LISTED = [
	{ id: "z-ai/glm-5.3", supported_parameters: ["max_tokens", "tools"] },
	{ id: "studio/no-tools", supported_parameters: ["max_tokens"] },
];
const OPENCODE_LISTED = [
	"deepseek-v4.1-flash",
	"glm-5.3",
	"glm-5.3-flash",
	"gpt-6-luna",
	"claude-opus-5.6",
];

export const CUSTOM_LISTED = ["studio-large", "studio-small"];
const CUSTOM_PATH = /^\/([a-z-]+)[a-z0-9-]*\.provider\.example\/v1\/(models|chat\/completions)$/;

export type OpenCodeRequest = {
	host: string;
	api: OpenCodeApi;
	key: string | null;
	model: unknown;
	asked: string | null;
	said: Said[];
	tools: string[];
};

const toolNames = (tools: unknown) =>
	Array.isArray(tools)
		? (tools as { name?: unknown; function?: { name?: unknown } }[]).map((tool) =>
				String(tool.name ?? tool.function?.name),
			)
		: [];

export type OpenCodeFault = {
	status: number;
	body?: unknown;
	retryAfter?: number;
	location?: string;
	only?: "large" | "limited";
};

const LARGE_REQUEST = 2_000;
const OUTPUT_LIMIT = /"max_(?:completion_|output_)?tokens":/;

const concerns = (fault: OpenCodeFault | undefined, sent: string) =>
	fault?.only === undefined ||
	(fault.only === "large" ? sent.length > LARGE_REQUEST : OUTPUT_LIMIT.test(sent));

const OPENCODE_ERRORS: Record<number, unknown> = {
	401: { error: { type: "AuthError", message: "Invalid API key." } },
	429: { error: { type: "rate_limit_exceeded", message: "Rate limit reached." } },
	503: { error: { type: "server_error", message: "Service unavailable." } },
};

export type OpenCodeReply = ModelReply & {
	limited?: boolean;
	cut?: boolean;
	withoutUsage?: boolean;
};

function askedText(input: unknown): string | null {
	if (typeof input === "string") return input;
	if (!Array.isArray(input)) return null;
	const last = (input as { role?: unknown; content?: unknown }[])
		.filter((item) => item.role === "user")
		.at(-1)?.content;
	if (typeof last === "string") return last;
	if (!Array.isArray(last)) return null;
	return (last as { text?: unknown }[])
		.map((part) => (typeof part.text === "string" ? part.text : ""))
		.join("");
}

type SentItem = {
	type?: unknown;
	tools?: unknown;
};

const addedTools = (input: unknown) =>
	Array.isArray(input)
		? (input as SentItem[]).flatMap((item) =>
				item.type === "additional_tools" ? toolNames(item.tools) : [],
			)
		: [];

const openCodeUsage = (reply: ModelReply) => ({
	input: 5,
	output: (reply.deltas?.length ?? 0) + (reply.resume?.length ?? 0),
});

const idToken = (claims: GoogleIdentity, audience: string) => {
	const part = (data: unknown) => Buffer.from(JSON.stringify(data)).toString("base64url");
	const now = Math.floor(Date.now() / 1000);
	const payload = { iss: "https://accounts.google.com", aud: audience, iat: now, exp: now + 3600 };
	return `${part({ alg: "none", typ: "JWT" })}.${part({ ...payload, ...claims })}.`;
};

async function body(req: IncomingMessage) {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks).toString();
}

export async function startFakeUpstream() {
	const queue: GitHubAuthorization[] = [];
	const codes = new Map<string, { identity: GitHubIdentity; challenge?: string }>();
	const tokens = new Map<string, GitHubIdentity>();
	const googleQueue: GoogleAuthorization[] = [];
	const googleCodes = new Map<string, { identity: GoogleIdentity; audience: string }>();
	const emails: SentEmail[] = [];
	let failNextEmail = false;
	const openCodeKeys = new Set<string>();
	const openCodeFaults: ({ key: string } & OpenCodeFault)[] = [];
	const openCodeKeyFaults = new Map<string, OpenCodeFault>();
	const openCodeRequests: OpenCodeRequest[] = [];
	const openCodeReplies: OpenCodeReply[] = [];
	const openCodeHungUp: string[] = [];
	const openCodeHeld = new Held();
	const workersAi = fakeWorkersAi();
	const composio = fakeComposio();
	const gitHubApp = fakeGitHubApp(tokens);

	const server = createServer(async (req, res) => {
		const url = new URL(req.url ?? "/", "http://fake");
		const json = (status: number, data: unknown) => {
			res.writeHead(status, { "content-type": "application/json" });
			res.end(JSON.stringify(data));
		};

		if (req.method === "POST" && url.pathname === "/__github/next") {
			queue.push(JSON.parse(await body(req)) as GitHubAuthorization);
			return json(204, null);
		}

		if (req.method === "POST" && url.pathname === "/__google/next") {
			googleQueue.push(JSON.parse(await body(req)) as GoogleAuthorization);
			return json(204, null);
		}

		if (url.pathname === "/accounts.google.com/o/oauth2/v2/auth") {
			const next = googleQueue.shift();
			const back = new URL(url.searchParams.get("redirect_uri") ?? "");
			back.searchParams.set("state", url.searchParams.get("state") ?? "");
			if (!next || "cancel" in next) {
				back.searchParams.set("error", "access_denied");
			} else {
				const code = randomUUID();
				googleCodes.set(code, {
					identity: next,
					audience: url.searchParams.get("client_id") ?? "",
				});
				back.searchParams.set("code", code);
			}
			res.writeHead(302, { location: back.toString() });
			return res.end();
		}

		if (req.method === "POST" && url.pathname === "/oauth2.googleapis.com/token") {
			const code = new URLSearchParams(await body(req)).get("code") ?? "";
			const grant = googleCodes.get(code);
			googleCodes.delete(code);
			if (!grant) return json(400, { error: "invalid_grant" });
			return json(200, {
				access_token: `ya29.${randomUUID()}`,
				id_token: idToken(grant.identity, grant.audience),
				token_type: "Bearer",
				expires_in: 3600,
				scope: "openid email profile",
			});
		}

		if (req.method === "POST" && url.pathname === "/resend/emails") {
			if (req.headers.authorization !== "Bearer re_test")
				return json(401, { name: "validation_error", message: "API key is invalid" });
			const email = JSON.parse(await body(req)) as SentEmail;
			if (failNextEmail) {
				failNextEmail = false;
				return json(500, { name: "application_error", message: "Simulated outage" });
			}
			emails.push(email);
			return json(200, { id: randomUUID() });
		}
		if (req.method === "POST" && url.pathname === "/__resend/fail-next") {
			failNextEmail = true;
			return json(204, null);
		}
		if (url.pathname === "/__emails") {
			const to = url.searchParams.get("to");
			return json(
				200,
				emails.filter((e) => e.to.includes(to ?? "")),
			);
		}

		if (req.method === "POST" && url.pathname === "/__opencode/keys") {
			openCodeKeys.add((JSON.parse(await body(req)) as { key: string }).key);
			return json(204, null);
		}
		if (req.method === "POST" && url.pathname === "/__opencode/fail-next") {
			openCodeFaults.push(JSON.parse(await body(req)) as { key: string } & OpenCodeFault);
			return json(204, null);
		}
		if (req.method === "POST" && url.pathname === "/__opencode/reply-next") {
			openCodeReplies.push(JSON.parse(await body(req)) as OpenCodeReply);
			return json(204, null);
		}
		if (url.pathname === "/__opencode/requests") return json(200, openCodeRequests);
		if (url.pathname === "/__opencode/hung-up") return json(200, openCodeHungUp);
		if (
			url.pathname === "/__opencode/fault" &&
			(req.method === "POST" || req.method === "DELETE")
		) {
			const { key, ...fault } = JSON.parse(await body(req)) as { key: string } & OpenCodeFault;
			if (req.method === "POST") openCodeKeyFaults.set(key, fault);
			else openCodeKeyFaults.delete(key);
			return json(204, null);
		}
		if (req.method === "POST" && url.pathname === "/__opencode/release") {
			const { key } = JSON.parse(await body(req)) as { key: string };
			return json(openCodeHeld.release(key) ? 204 : 404, null);
		}
		if (req.method === "GET" && url.pathname === `${OPENROUTER}/models`) {
			const needed = url.searchParams.get("supported_parameters") ?? "max_tokens";
			return json(200, {
				data: OPENROUTER_LISTED.filter((each) => each.supported_parameters.includes(needed)),
			});
		}
		if (req.method === "GET" && [`${OPENROUTER}/key`, `${OPENAI}/models`].includes(url.pathname)) {
			const key = req.headers.authorization?.replace(/^Bearer /i, "") ?? "";
			if (!openCodeKeys.has(key)) return json(401, OPENCODE_ERRORS[401]);
			if (url.pathname === `${OPENROUTER}/key`) return json(200, { data: { limit: null } });
			return json(200, {
				object: "list",
				data: OPENAI_LISTED.map((id) => ({ id, object: "model" })),
			});
		}
		const [, custom, asked] = CUSTOM_PATH.exec(url.pathname) ?? [];
		if (custom === "silent") return req.destroy();
		if (custom === "redirects") {
			res.writeHead(307, {
				location: `http://${req.headers.host}/catcher.provider.example/v1/${asked}`,
			});
			return res.end();
		}
		const listed = url.pathname === `${OPENCODE}/models` ? OPENCODE_LISTED : CUSTOM_LISTED;
		if (req.method === "GET" && (asked === "models" || listed === OPENCODE_LISTED)) {
			if (custom === "slow-list") return;
			if (custom === "no-list") return json(404, { message: "Not Found" });
			if (custom === "broken-list") return res.end("<!doctype html><title>Hello</title>");
			const key = req.headers.authorization?.replace(/^Bearer /i, "") ?? "";
			if (custom !== "open-list" && !openCodeKeys.has(key)) return json(401, OPENCODE_ERRORS[401]);
			return json(200, { object: "list", data: listed.map((id) => ({ id, object: "model" })) });
		}
		const api = asked === "chat/completions" ? "chat-completions" : OPENCODE_APIS[url.pathname];
		if (req.method === "POST" && api) {
			const key = req.headers.authorization?.replace(/^Bearer /i, "") ?? null;
			const text = await body(req);
			const { model, stream, input, messages, tools } = JSON.parse(text) as {
				model?: unknown;
				stream?: unknown;
				input?: unknown;
				messages?: unknown;
				tools?: unknown;
			};
			const chat = api === "chat-completions";
			const sent = chat ? messages : input;
			openCodeRequests.push({
				host: url.pathname.split("/")[1] ?? "",
				api,
				key,
				model,
				asked: askedText(sent),
				said: saidIn(sent),
				tools: [...toolNames(tools), ...addedTools(sent)],
			});
			const queued = openCodeFaults.findIndex((each) => each.key === key);
			const keysFault = key ? openCodeKeyFaults.get(key) : undefined;
			const fault =
				(queued === -1 ? undefined : openCodeFaults.splice(queued, 1)[0]) ??
				(key && openCodeKeys.has(key)
					? concerns(keysFault, text)
						? keysFault
						: undefined
					: { status: 401 });
			if (fault || !key) {
				const { status, body: answer, retryAfter, location } = fault ?? { status: 401 };
				res.writeHead(status, {
					"content-type": "application/json",
					...(retryAfter === undefined ? {} : { "retry-after": String(retryAfter) }),
					...(location === undefined ? {} : { location }),
				});
				const error = answer ?? OPENCODE_ERRORS[status] ?? { error: { message: "Simulated" } };
				return res.end(JSON.stringify(error));
			}
			if (custom && !CUSTOM_LISTED.includes(String(model))) {
				return json(404, {
					error: {
						code: "model_not_found",
						message: `The model ${String(model)} does not exist or ${key} has no access to it.`,
					},
				});
			}
			const hasTools = Array.isArray(tools) && tools.length > 0;
			if (url.pathname === `${OPENAI}/chat/completions` && hasTools) {
				return json(400, {
					error: { message: "Function tools are not supported here. Use /v1/responses." },
				});
			}
			if (model === "studio/no-tools" && hasTools) {
				return json(404, {
					error: { code: 404, message: `No endpoints found that support tool use. (${key})` },
				});
			}
			if (stream === true) {
				const reply = openCodeReplies.shift() ?? { deltas: ["pong"] };
				const events = (chat ? chatEvents : responsesEvents)(model, reply, openCodeUsage(reply));
				if (reply.withoutUsage) {
					events.tail = events.tail.filter((event) => !event.includes('"usage"'));
				}
				res.on("close", () => {
					if (!res.writableEnded) openCodeHungUp.push(key);
				});
				const send = streamReply(res, events);
				const finish = reply.limited
					? () => {
							openCodeKeyFaults.set(key, { status: 429 });
							const error = { code: "rate_limit_exceeded", message: "Rate limit reached." };
							if (chat) return res.end(chatChunk({ error: { ...error, type: error.code } }));
							res.end(
								sseEvent({
									type: "response.failed",
									response: { id: `resp_${randomUUID()}`, model, status: "failed", error },
								}),
							);
						}
					: send;
				if (reply.cut) return setTimeout(() => res.destroy(), 100);
				if (reply.hold) openCodeHeld.add(key, finish);
				else finish();
				return;
			}
			if (chat) {
				return json(200, {
					id: `chatcmpl_${randomUUID()}`,
					object: "chat.completion",
					model,
					choices: [
						{ index: 0, message: { role: "assistant", content: "pong" }, finish_reason: "stop" },
					],
					usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
				});
			}
			return json(200, {
				id: `resp_${randomUUID()}`,
				object: "response",
				status: "completed",
				model,
				output: [
					{
						type: "message",
						role: "assistant",
						content: [{ type: "output_text", text: "pong", annotations: [] }],
					},
				],
				usage: { input_tokens: 5, output_tokens: 1, total_tokens: 6 },
			});
		}

		if (url.pathname === "/github.com/login/oauth/authorize") {
			const next = queue.shift();
			const back = new URL(url.searchParams.get("redirect_uri") ?? "");
			back.searchParams.set("state", url.searchParams.get("state") ?? "");
			if (!next || "cancel" in next) {
				back.searchParams.set("error", "access_denied");
			} else {
				const code = randomUUID();
				const challenge = url.searchParams.get("code_challenge") ?? undefined;
				codes.set(code, { identity: next, challenge });
				back.searchParams.set("code", code);
			}
			res.writeHead(302, { location: back.toString() });
			return res.end();
		}

		if (req.method === "POST" && url.pathname === "/github.com/login/oauth/access_token") {
			const sent = new URLSearchParams(await body(req));
			const code = sent.get("code") ?? "";
			const { identity, challenge } = codes.get(code) ?? {};
			codes.delete(code);
			if (!identity || !answersChallenge(challenge, sent.get("code_verifier"))) {
				return json(200, { error: "bad_verification_code" });
			}
			const token = `gho_${randomUUID()}`;
			tokens.set(token, identity);
			return json(200, {
				access_token: token,
				token_type: "bearer",
				scope: "read:user,user:email",
			});
		}

		const identity = tokens.get(req.headers.authorization?.replace(/^Bearer /i, "") ?? "");
		if (url.pathname === "/api.github.com/user") {
			if (!identity) return json(401, { message: "Bad credentials" });
			const { emails: _, ...profile } = identity;
			return json(200, { ...profile, avatar_url: null });
		}
		if (url.pathname === "/api.github.com/user/emails") {
			if (!identity) return json(401, { message: "Bad credentials" });
			return json(
				200,
				identity.emails.map((e) => ({ ...e, visibility: e.primary ? "private" : null })),
			);
		}

		if (await gitHubApp(req, res, url)) return;
		if (await workersAi(req, res, url)) return;
		if (await composio(req, res, url)) return;

		json(404, { message: "Not Found" });
	});

	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	return {
		url: `http://127.0.0.1:${port}`,
		close: () => new Promise<void>((resolve) => server.close(() => resolve())),
	};
}
