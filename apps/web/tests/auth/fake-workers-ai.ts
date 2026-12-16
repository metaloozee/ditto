// Workers AI as the `AI` binding serves it through AI Gateway, ported from the feasibility
// simulator (`feasibility/simulated-workers-ai.ts`). The test stage's stand-in binding sends
// each request here as `/workers-binding.ai/<path>`.
import type { IncomingMessage, ServerResponse } from "node:http";

import { chatEvents, Held, type ModelReply, type Said, saidIn, stream } from "./fake-model.ts";

/** The test stage's AI Gateway, as `AI_GATEWAY_ID` names it. */
const ROUTE = "/workers-binding.ai/ai-gateway/gateways/test-gateway/workers-ai/v1/chat/completions";

/** A request the included model received: what it named, and who the gateway would bill it to. */
export type WorkersAiRequest = {
	model: unknown;
	/** The parsed `cf-aig-metadata` header. */
	metadata: unknown;
	/** Whether it carried a provider key, which the gateway would use instead of its own. */
	authorization: boolean;
	/** The tools it offered the model. */
	tools: string[];
	/** The conversation it carried. */
	said: Said[];
};

/**
 * What Workers AI answers the next request naming `model` (or any model) with, billed to
 * `account` when it names one.
 */
export type WorkersAiFault = { model?: string; account?: string; status: number; body?: unknown };

type ChatMessage = { role: string; content?: unknown };

const USAGE = { input: 40, output: 6 };

async function text(req: IncomingMessage) {
	const parts: Buffer[] = [];
	for await (const part of req) parts.push(part as Buffer);
	return Buffer.concat(parts).toString();
}

/** Whether `said` is a request of the bot named `bot`: its instructions, not its conversation. */
const isBot = (said: Said[], bot: string) =>
	said.some(
		({ role, text }) =>
			(role === "system" || role === "developer") && text.startsWith(`You are ${bot},`),
	);

/** Unscripted, a model offered a tool calls the first one, then answers with what it returned. */
function unscripted(messages: ChatMessage[], tools: string[]): ModelReply {
	const toolResult = messages.find((message) => message.role === "tool");
	if (toolResult) return { deltas: [String(toolResult.content)] };
	if (tools[0]) return { calls: [{ name: tools[0], id: "call_fake" }] };
	return { deltas: ["pong"] };
}

/**
 * Serves Workers AI and its controls (`/__workers-ai/`): each request gets the next scripted
 * reply that matches it, or the unscripted one.
 */
export function fakeWorkersAi() {
	const requests: WorkersAiRequest[] = [];
	let faults: WorkersAiFault[] = [];
	let replies: ModelReply[] = [];
	// Held replies by the account they are billed to, each finishing when released.
	const held = new Held();
	const accounts = new Map<string, "scoped" | "retired">();

	/** Answers the request if it is one of Workers AI's; false otherwise. */
	return async function serve(
		req: IncomingMessage,
		res: ServerResponse,
		url: URL,
	): Promise<boolean> {
		const json = (status: number, data: unknown) => {
			res.writeHead(status, { "content-type": "application/json" });
			res.end(JSON.stringify(data));
			return true;
		};
		if (req.method === "POST" && url.pathname === "/__workers-ai/fail-next") {
			const fault = JSON.parse(await text(req)) as WorkersAiFault;
			faults.push(fault);
			return json(204, null);
		}
		if (req.method === "POST" && url.pathname === "/__workers-ai/reply-next") {
			const reply = JSON.parse(await text(req)) as ModelReply;
			replies.push(reply);
			return json(204, null);
		}
		if (req.method === "POST" && url.pathname === "/__workers-ai/scope") {
			const { account } = JSON.parse(await text(req)) as { account: string };
			accounts.set(account, "scoped");
			return json(204, null);
		}
		if (req.method === "POST" && url.pathname === "/__workers-ai/retire") {
			const { account } = JSON.parse(await text(req)) as { account: string };
			accounts.set(account, "retired");
			faults = faults.filter((fault) => fault.account !== account);
			replies = replies.filter((reply) => reply.account !== account);
			held.release(account);
			return json(204, null);
		}
		if (req.method === "POST" && url.pathname === "/__workers-ai/release") {
			const { account } = JSON.parse(await text(req)) as { account: string };
			return json(held.release(account) ? 204 : 404, null);
		}
		if (req.method === "GET" && url.pathname === "/__workers-ai/held") {
			return json(200, { held: held.count(url.searchParams.get("account") ?? "") });
		}
		if (url.pathname === "/__workers-ai/requests") return json(200, requests);
		if (url.pathname.startsWith("/workers-binding.ai/")) {
			if (req.method !== "POST" || url.pathname !== ROUTE)
				return json(404, "unknown binding route");
			const body = JSON.parse(await text(req)) as {
				model: unknown;
				messages: ChatMessage[];
				tools?: { function: { name: string } }[];
			};
			let metadata: unknown;
			try {
				metadata = JSON.parse(String(req.headers["cf-aig-metadata"] ?? "null"));
			} catch {
				return json(400, { error: "cf-aig-metadata is not JSON" });
			}
			const tools = body.tools?.map((tool) => tool.function.name) ?? [];
			requests.push({
				model: body.model,
				metadata,
				authorization: req.headers.authorization !== undefined,
				tools,
				said: saidIn(body.messages),
			});
			const account = (metadata as { dittoAccount?: unknown } | null)?.dittoAccount;
			const state = typeof account === "string" ? accounts.get(account) : undefined;
			// A turn can ask again after its test releases a held reply.
			if (state === "retired") {
				stream(res, chatEvents(body.model, { deltas: ["pong"] }, USAGE))();
				return true;
			}
			const matchesAccount = (billed?: string) =>
				billed === account || (billed === undefined && state !== "scoped");
			const fault = faults.findIndex(
				(each) =>
					(each.model === undefined || each.model === body.model) && matchesAccount(each.account),
			);
			if (fault >= 0) {
				const [{ status, body: answer }] = faults.splice(fault, 1) as [WorkersAiFault];
				return json(status, answer ?? { errors: [{ message: "Simulated" }] });
			}
			const said = saidIn(body.messages);
			const next = replies.findIndex(
				({ match, bot, account: billed }) =>
					(match === undefined || said.some(({ text }) => text.includes(match))) &&
					(bot === undefined || isBot(said, bot)) &&
					matchesAccount(billed),
			);
			const reply = replies.splice(next, next < 0 ? 0 : 1)[0] ?? unscripted(body.messages, tools);
			const finish = stream(res, chatEvents(body.model, reply, USAGE));
			if (reply.hold && typeof account === "string") held.add(account, finish);
			else finish();
			return true;
		}
		return false;
	};
}
