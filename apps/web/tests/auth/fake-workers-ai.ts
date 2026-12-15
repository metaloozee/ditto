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
	const faults: WorkersAiFault[] = [];
	const replies: ModelReply[] = [];
	// Held replies by the account they are billed to, each finishing when released.
	const held = new Held();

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
			faults.push(JSON.parse(await text(req)) as WorkersAiFault);
			return json(204, null);
		}
		if (req.method === "POST" && url.pathname === "/__workers-ai/reply-next") {
			replies.push(JSON.parse(await text(req)) as ModelReply);
			return json(204, null);
		}
		// Faults are scripted answers too: one a test never used would answer the next.
		if (req.method === "DELETE" && url.pathname === "/__workers-ai/replies") {
			faults.splice(0);
			return json(200, { left: replies.splice(0).length });
		}
		if (req.method === "POST" && url.pathname === "/__workers-ai/release") {
			const { account } = JSON.parse(await text(req)) as { account: string };
			return json(held.release(account) ? 204 : 404, null);
		}
		if (req.method === "GET" && url.pathname === "/__workers-ai/held") {
			return json(200, { held: held.count(url.searchParams.get("account") ?? "") });
		}
		// How busy the model is, cheaply: a test waits for it to stop being asked.
		if (req.method === "GET" && url.pathname === "/__workers-ai/activity") {
			return json(200, { requests: requests.length, held: held.total() });
		}
		// Between tests: nothing one left held waits into the next.
		if (req.method === "POST" && url.pathname === "/__workers-ai/release-all") {
			return json(200, { released: held.releaseAll() });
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
			const fault = faults.findIndex(
				(each) =>
					(each.model === undefined || each.model === body.model) &&
					(each.account === undefined || each.account === account),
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
					(billed === undefined || billed === account),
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
