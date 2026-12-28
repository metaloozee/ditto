import type { IncomingMessage, ServerResponse } from "node:http";

import { chatEvents, Held, type ModelReply, type Said, saidIn, stream } from "./fake-model.ts";

const ROUTE = "/workers-binding.ai/ai-gateway/gateways/test-gateway/workers-ai/v1/chat/completions";

export type WorkersAiRequest = {
	model: unknown;
	metadata: unknown;
	authorization: boolean;
	session?: string;
	tools: string[];
	said: Said[];
};

export type WorkersAiReply = ModelReply & { holdHeaders?: boolean };

export type WorkersAiFault = { model?: string; account?: string; status: number; body?: unknown };

type ChatMessage = { role: string; content?: unknown };

const USAGE = { input: 40, output: 6 };

const accountOf = (metadata: unknown) =>
	(metadata as { dittoAccount?: unknown } | null)?.dittoAccount;

async function text(req: IncomingMessage) {
	const parts: Buffer[] = [];
	for await (const part of req) parts.push(part as Buffer);
	return Buffer.concat(parts).toString();
}

const isBot = (said: Said[], bot: string) =>
	said.some(
		({ role, text }) =>
			(role === "system" || role === "developer") && text.startsWith(`You are ${bot},`),
	);

function unscripted(messages: ChatMessage[], tools: string[]): WorkersAiReply {
	const toolResult = messages.find((message) => message.role === "tool");
	if (toolResult) return { deltas: [String(toolResult.content)] };
	if (tools[0]) return { calls: [{ name: tools[0], id: "call_fake" }] };
	return { deltas: ["pong"] };
}

export function fakeWorkersAi() {
	const requests: WorkersAiRequest[] = [];
	let faults: WorkersAiFault[] = [];
	let replies: WorkersAiReply[] = [];
	const held = new Held();
	const accounts = new Map<string, "scoped" | "retired">();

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
			const reply = JSON.parse(await text(req)) as WorkersAiReply;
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
		if (url.pathname === "/__workers-ai/requests") {
			const account = url.searchParams.get("account");
			if (account === null) return json(200, requests);
			return json(
				200,
				requests.filter(({ metadata }) => accountOf(metadata) === account),
			);
		}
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
				session: req.headers["x-session-affinity"]?.toString(),
				tools,
				said: saidIn(body.messages),
			});
			const account = accountOf(metadata);
			const state = typeof account === "string" ? accounts.get(account) : undefined;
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
			const events = chatEvents(body.model, reply, USAGE);
			if (reply.holdHeaders && typeof account === "string") {
				held.add(account, () => stream(res, events)());
				return true;
			}
			const end = stream(res, events);
			const finish = reply.breaks ? () => res.destroy() : end;
			if (reply.hold && typeof account === "string") held.add(account, finish);
			else finish();
			return true;
		}
		return false;
	};
}
