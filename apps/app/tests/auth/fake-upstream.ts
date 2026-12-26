import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

import { fakeComposio } from "./fake-composio.ts";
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

const OPENCODE_APIS: Record<string, OpenCodeApi> = {
	"/opencode.ai/inference/openai/v1/responses": "responses",
	"/opencode.ai/inference/openai/v1/chat/completions": "chat-completions",
};

export type OpenCodeRequest = {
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

export type OpenCodeFault = { status: number; body?: unknown; retryAfter?: number };

const OPENCODE_ERRORS: Record<number, unknown> = {
	401: { error: { type: "AuthError", message: "Invalid API key." } },
	429: { error: { type: "rate_limit_exceeded", message: "Rate limit reached." } },
	503: { error: { type: "server_error", message: "Service unavailable." } },
};

export type OpenCodeReply = ModelReply & { limited?: boolean };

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

export type ChatGPTRequest = {
	path: string;
	token: string | null;
	model: unknown;
	fields: string[];
	roles: string[];
	said: Said[];
	tools: string[];
};

const CHATGPT_USAGE = { input: 5, output: 1 };

export type ChatGPTTokens = { access: string; refresh: string };

export type ChatGPTRefreshPlan =
	| { hold: true; fail?: boolean }
	| { lose: true; oldStillAccepted?: boolean };

export type ChatGPTRefreshFault = { status: number; retryAfter?: number };

export type ChatGPTRefresh = {
	presented: string | null;
	clientId: string | null;
	resource: string | null;
	issued?: ChatGPTTokens;
};

const SIWC_UNSUPPORTED = ["temperature", "max_output_tokens", "previous_response_id", "prompt"];

type SentItem = {
	type?: unknown;
	role?: unknown;
	name?: unknown;
	namespace?: unknown;
	tools?: SentItem[];
};

const addedTools = (input: unknown) =>
	Array.isArray(input)
		? (input as SentItem[]).flatMap((item) =>
				item.type === "additional_tools" ? toolNames(item.tools) : [],
			)
		: [];

function siwcTools(sent: Record<string, unknown>, input: SentItem[]) {
	const top = Array.isArray(sent.tools) ? (sent.tools as SentItem[]) : [];
	const namespaces = new Map(
		top.flatMap(({ type, name, tools = [] }) =>
			type === "namespace" ? tools.map((tool) => [String(tool.name), String(name)] as const) : [],
		),
	);
	return {
		names: [...addedTools(input), ...namespaces.keys()],
		namespaces,
		bare: top.some(({ type }) => type === "function" || type === "custom"),
	};
}

function siwcRefusal(
	sent: Record<string, unknown>,
	roles: string[],
	input: SentItem[],
	{ namespaces, bare }: ReturnType<typeof siwcTools>,
) {
	const field = SIWC_UNSUPPORTED.find((name) => name in sent) ?? (bare ? "tools" : undefined);
	const misplaced = input.some(
		({ type, name, namespace }) =>
			type === "function_call" &&
			namespaces.has(String(name)) &&
			namespaces.get(String(name)) !== namespace,
	);
	const param = field ?? (misplaced || roles.includes("system") ? "input" : undefined);
	const unsupported = param ?? (sent.store !== false || sent.stream !== true ? "store" : undefined);
	if (!unsupported) return undefined;
	return {
		error: {
			code: "subscription_sharing_unsupported_capability",
			message: "Simulated unsupported capability",
			param: unsupported,
		},
	};
}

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
	const codes = new Map<string, GitHubIdentity>();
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
	const chatgptTokens: ChatGPTTokens[] = [];
	const chatgptRequests: ChatGPTRequest[] = [];
	const chatgptReplies: ModelReply[] = [];
	const chatgptHeld = new Held();
	const chatgptRefreshes: ChatGPTRefresh[] = [];
	const chatgptRefreshPlans: ChatGPTRefreshPlan[] = [];
	const chatgptHeldRefreshes: (() => void)[] = [];
	let chatgptRefreshFault: ChatGPTRefreshFault | null = null;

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
		const api = OPENCODE_APIS[url.pathname];
		if (req.method === "POST" && api) {
			const key = req.headers.authorization?.replace(/^Bearer /i, "") ?? null;
			const { model, stream, input, messages, tools } = JSON.parse(await body(req)) as {
				model?: unknown;
				stream?: unknown;
				input?: unknown;
				messages?: unknown;
				tools?: unknown;
			};
			const chat = api === "chat-completions";
			const sent = chat ? messages : input;
			openCodeRequests.push({
				api,
				key,
				model,
				asked: askedText(sent),
				said: saidIn(sent),
				tools: [...toolNames(tools), ...addedTools(sent)],
			});
			const queued = openCodeFaults.findIndex((each) => each.key === key);
			const fault =
				(queued === -1 ? undefined : openCodeFaults.splice(queued, 1)[0]) ??
				(key && openCodeKeys.has(key) ? openCodeKeyFaults.get(key) : { status: 401 });
			if (fault || !key) {
				const { status, body: answer, retryAfter } = fault ?? { status: 401 };
				res.writeHead(status, {
					"content-type": "application/json",
					...(retryAfter === undefined ? {} : { "retry-after": String(retryAfter) }),
				});
				const error = answer ?? OPENCODE_ERRORS[status] ?? { error: { message: "Simulated" } };
				return res.end(JSON.stringify(error));
			}
			if (stream === true) {
				const reply = openCodeReplies.shift() ?? { deltas: ["pong"] };
				const events = (chat ? chatEvents : responsesEvents)(model, reply, openCodeUsage(reply));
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

		if (req.method === "POST" && url.pathname === "/__chatgpt/tokens") {
			chatgptTokens.push(JSON.parse(await body(req)) as ChatGPTTokens);
			return json(204, null);
		}
		if (url.pathname === "/__chatgpt/requests") return json(200, chatgptRequests);
		if (req.method === "POST" && url.pathname === "/__chatgpt/reply-next") {
			chatgptReplies.push(JSON.parse(await body(req)) as ModelReply);
			return json(204, null);
		}
		if (req.method === "POST" && url.pathname === "/__chatgpt/release") {
			const { token } = JSON.parse(await body(req)) as { token: string };
			return json(chatgptHeld.release(token) ? 204 : 404, null);
		}
		if (url.pathname === "/__chatgpt/refreshes") return json(200, chatgptRefreshes);
		if (req.method === "POST" && url.pathname === "/__chatgpt/refresh-next") {
			chatgptRefreshPlans.push(JSON.parse(await body(req)) as ChatGPTRefreshPlan);
			return json(204, null);
		}
		if (req.method === "POST" && url.pathname === "/__chatgpt/refresh-release") {
			const held = chatgptHeldRefreshes.splice(0);
			for (const answer of held) answer();
			return json(held.length ? 204 : 404, null);
		}
		if (url.pathname === "/__chatgpt/refresh-fault") {
			chatgptRefreshFault =
				req.method === "POST" ? (JSON.parse(await body(req)) as ChatGPTRefreshFault) : null;
			return json(204, null);
		}
		if (req.method === "POST" && url.pathname === "/__chatgpt/revoke") {
			const { refresh } = JSON.parse(await body(req)) as { refresh: string };
			const index = chatgptTokens.findIndex((issued) => issued.refresh === refresh);
			if (index !== -1) chatgptTokens.splice(index, 1);
			return json(204, null);
		}
		if (req.method === "POST" && url.pathname === "/__chatgpt/reject-access") {
			const { access } = JSON.parse(await body(req)) as { access: string };
			const issued = chatgptTokens.find((each) => each.access === access);
			if (issued) issued.access = `rejected-${randomUUID()}`;
			return json(204, null);
		}
		if (req.method === "POST" && url.pathname === "/auth.openai.com/api/accounts/oauth/token") {
			const form = new URLSearchParams(await body(req));
			const refresh: ChatGPTRefresh = {
				presented: form.get("refresh_token"),
				clientId: form.get("client_id"),
				resource: form.get("resource"),
			};
			chatgptRefreshes.push(refresh);
			if (chatgptRefreshFault) {
				const { status, retryAfter } = chatgptRefreshFault;
				res.writeHead(status, {
					"content-type": "application/json",
					...(retryAfter === undefined ? {} : { "retry-after": String(retryAfter) }),
				});
				return res.end(JSON.stringify({ error: { message: "Simulated" } }));
			}
			const index = chatgptTokens.findIndex((issued) => issued.refresh === refresh.presented);
			if (
				index === -1 ||
				form.get("grant_type") !== "refresh_token" ||
				!refresh.clientId ||
				refresh.resource !== "https://api.openai.com/v1"
			) {
				return json(400, { error: "invalid_grant" });
			}
			const plan = chatgptRefreshPlans.shift();
			if (plan && "hold" in plan && plan.fail) {
				return void chatgptHeldRefreshes.push(() => json(400, { error: "invalid_grant" }));
			}
			const issued = { access: `at-MARKER-${randomUUID()}`, refresh: `rt-MARKER-${randomUUID()}` };
			const keepOld = plan && "lose" in plan && plan.oldStillAccepted;
			chatgptTokens.splice(index, keepOld ? 0 : 1, issued);
			refresh.issued = issued;
			if (plan && "lose" in plan) return void req.socket.destroy();
			res.writeHead(200, { "content-type": "application/json" });
			res.write(" ");
			const answer = () =>
				res.end(
					JSON.stringify({
						access_token: issued.access,
						refresh_token: issued.refresh,
						id_token: "simulated.id.token",
						token_type: "Bearer",
						expires_in: 3600,
						scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
					}),
				);
			if (plan && "hold" in plan) return void chatgptHeldRefreshes.push(answer);
			return answer();
		}
		if (url.pathname.startsWith("/api.openai.com/")) {
			const token = req.headers.authorization?.replace(/^Bearer /i, "") ?? null;
			const parsed: unknown = JSON.parse((await body(req)) || "{}");
			const sent = (typeof parsed === "object" && parsed ? parsed : {}) as Record<string, unknown>;
			const input = Array.isArray(sent.input) ? (sent.input as SentItem[]) : [];
			const messages = input.filter(({ type }) => type !== "additional_tools");
			const roles = messages.flatMap(({ role }) => (typeof role === "string" ? [role] : []));
			const offered = siwcTools(sent, input);
			chatgptRequests.push({
				path: url.pathname,
				token,
				model: sent.model,
				fields: Object.keys(sent),
				roles,
				said: saidIn(sent.input),
				tools: offered.names,
			});
			if (req.method !== "POST" || url.pathname !== "/api.openai.com/v1/responses") {
				return json(404, { error: { message: "Not the plan-usage endpoint" } });
			}
			if (!chatgptTokens.some((issued) => issued.access === token)) {
				return json(401, { error: { code: "subscription_sharing_invalid_user" } });
			}
			const refused = siwcRefusal(sent, roles, input, offered);
			if (refused) return json(400, refused);
			const reply = chatgptReplies.shift() ?? { deltas: ["pong"] };
			const finish = streamReply(
				res,
				responsesEvents(sent.model, reply, CHATGPT_USAGE, offered.namespaces),
			);
			if (reply.hold && token) chatgptHeld.add(token, finish);
			else finish();
			return;
		}

		if (url.pathname === "/github.com/login/oauth/authorize") {
			const next = queue.shift();
			const back = new URL(url.searchParams.get("redirect_uri") ?? "");
			back.searchParams.set("state", url.searchParams.get("state") ?? "");
			if (!next || "cancel" in next) {
				back.searchParams.set("error", "access_denied");
			} else {
				const code = randomUUID();
				codes.set(code, next);
				back.searchParams.set("code", code);
			}
			res.writeHead(302, { location: back.toString() });
			return res.end();
		}

		if (req.method === "POST" && url.pathname === "/github.com/login/oauth/access_token") {
			const code = new URLSearchParams(await body(req)).get("code") ?? "";
			const identity = codes.get(code);
			codes.delete(code);
			if (!identity) return json(200, { error: "bad_verification_code" });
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
