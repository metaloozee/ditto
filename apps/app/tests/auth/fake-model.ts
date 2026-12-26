import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";

export type ScriptedCall = { name: string; arguments?: Record<string, unknown>; id?: string };

export type ModelReply = {
	deltas?: string[];
	calls?: ScriptedCall[];
	usage?: { input?: number; output?: number };
	hold?: boolean;
	resume?: string[];
	match?: string;
	bot?: string;
	account?: string;
};

export type SaidCall = { id: string; name: string; arguments: unknown };

export type Said = {
	role: string;
	text: string;
	calls?: SaidCall[];
	answers?: string;
	images?: number;
};

export type Usage = { input: number; output: number };

export type Events = { head: string[]; tail: string[] };

const textOf = (content: unknown) =>
	typeof content === "string"
		? content
		: Array.isArray(content)
			? (content as { text?: unknown }[])
					.map((part) => (typeof part.text === "string" ? part.text : ""))
					.join("")
			: "";

const imagesIn = (content: unknown) =>
	Array.isArray(content)
		? (content as { type?: unknown }[]).filter(
				(part) => part.type === "image_url" || part.type === "input_image",
			).length
		: 0;

const parsed = (args: unknown) => {
	if (typeof args !== "string") return args;
	try {
		return JSON.parse(args) as unknown;
	} catch {
		return args;
	}
};

type Item = {
	role?: unknown;
	type?: unknown;
	content?: unknown;
	tool_calls?: { id?: unknown; function?: { name?: unknown; arguments?: unknown } }[];
	tool_call_id?: unknown;
	call_id?: unknown;
	name?: unknown;
	arguments?: unknown;
	output?: unknown;
};

export function saidIn(input: unknown): Said[] {
	if (!Array.isArray(input)) return [];
	const said: Said[] = [];
	for (const item of input as Item[]) {
		if (item.type === "additional_tools") continue;
		if (item.type === "function_call") {
			const call = {
				id: String(item.call_id),
				name: String(item.name),
				arguments: parsed(item.arguments),
			};
			const last = said.at(-1);
			if (last?.role === "assistant") last.calls = [...(last.calls ?? []), call];
			else said.push({ role: "assistant", text: "", calls: [call] });
			continue;
		}
		if (item.type === "function_call_output") {
			said.push({ role: "tool", text: textOf(item.output), answers: String(item.call_id) });
			continue;
		}
		if (typeof item.role !== "string") continue;
		const message: Said = { role: item.role, text: textOf(item.content) };
		const images = imagesIn(item.content);
		if (images) message.images = images;
		if (item.tool_calls?.length) {
			message.calls = item.tool_calls.map((call) => ({
				id: String(call.id),
				name: String(call.function?.name),
				arguments: parsed(call.function?.arguments),
			}));
		}
		if (item.role === "tool") message.answers = String(item.tool_call_id);
		said.push(message);
	}
	return said;
}

const callId = (call: ScriptedCall) => call.id ?? `call_${randomUUID().slice(0, 8)}`;

export const chatChunk = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;

export function chatEvents(model: unknown, reply: ModelReply, usage: Usage): Events {
	const id = `chatcmpl_${randomUUID()}`;
	const chunk = (delta: Record<string, unknown>, finish: string | null = null) =>
		chatChunk({
			id,
			object: "chat.completion.chunk",
			model,
			choices: [{ index: 0, delta, finish_reason: finish }],
		});
	const texts = (deltas: string[] = []) => deltas.map((delta) => chunk({ content: delta }));
	const calls = reply.calls ?? [];
	const input = reply.usage?.input ?? usage.input;
	const output = reply.usage?.output ?? usage.output;
	return {
		head: [chunk({ role: "assistant", content: "" }), ...texts(reply.deltas)],
		tail: [
			...texts(reply.resume),
			...calls.map((call, index) =>
				chunk({
					tool_calls: [
						{
							index,
							id: callId(call),
							type: "function",
							function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
						},
					],
				}),
			),
			chunk({}, calls.length ? "tool_calls" : "stop"),
			chatChunk({
				id,
				object: "chat.completion.chunk",
				model,
				choices: [],
				usage: { prompt_tokens: input, completion_tokens: output, total_tokens: input + output },
			}),
			"data: [DONE]\n\n",
		],
	};
}

export const sseEvent = (event: { type: string } & Record<string, unknown>) =>
	`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;

export function responsesEvents(
	model: unknown,
	reply: ModelReply,
	usage: Usage,
	namespaces: ReadonlyMap<string, string> = new Map(),
): Events {
	const id = `resp_${randomUUID()}`;
	const text = [...(reply.deltas ?? []), ...(reply.resume ?? [])].join("");
	const message = { type: "message", id: `msg_${id}`, role: "assistant" };
	const texts = (deltas: string[] = []) =>
		deltas.map((delta) =>
			sseEvent({ type: "response.output_text.delta", output_index: 0, content_index: 0, delta }),
		);
	const first = text ? 1 : 0;
	const calls = (reply.calls ?? []).flatMap((call, index) => {
		const item = {
			type: "function_call",
			id: `fc_${randomUUID().slice(0, 8)}`,
			call_id: callId(call),
			name: call.name,
			...(namespaces.has(call.name) && { namespace: namespaces.get(call.name) }),
		};
		const args = JSON.stringify(call.arguments ?? {});
		const output_index = first + index;
		return [
			sseEvent({
				type: "response.output_item.added",
				output_index,
				item: { ...item, arguments: "" },
			}),
			sseEvent({ type: "response.function_call_arguments.delta", output_index, delta: args }),
			sseEvent({
				type: "response.output_item.done",
				output_index,
				item: { ...item, arguments: args, status: "completed" },
			}),
		];
	});
	const input = reply.usage?.input ?? usage.input;
	const output = reply.usage?.output ?? usage.output;
	return {
		head: [
			sseEvent({ type: "response.created", response: { id, model, status: "in_progress" } }),
			...(text
				? [
						sseEvent({
							type: "response.output_item.added",
							output_index: 0,
							item: { ...message, content: [] },
						}),
					]
				: []),
			...texts(reply.deltas),
		],
		tail: [
			...texts(reply.resume),
			...(text
				? [
						sseEvent({
							type: "response.output_item.done",
							output_index: 0,
							item: {
								...message,
								status: "completed",
								content: [{ type: "output_text", text, annotations: [] }],
							},
						}),
					]
				: []),
			...calls,
			sseEvent({
				type: "response.completed",
				response: {
					id,
					model,
					status: "completed",
					usage: { input_tokens: input, output_tokens: output, total_tokens: input + output },
				},
			}),
		],
	};
}

export function stream(res: ServerResponse, { head, tail }: Events): () => void {
	res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
	for (const event of head) res.write(event);
	return () => res.end(tail.join(""));
}

export class Held {
	readonly #held = new Map<string, (() => void)[]>();

	add(who: string, finish: () => void): void {
		this.#held.set(who, [...(this.#held.get(who) ?? []), finish]);
	}

	count(who: string): number {
		return this.#held.get(who)?.length ?? 0;
	}

	total(): number {
		return [...this.#held.values()].reduce((count, held) => count + held.length, 0);
	}

	releaseAll(): number {
		return [...this.#held.keys()].reduce((count, who) => count + this.release(who), 0);
	}

	release(who: string): number {
		const held = this.#held.get(who) ?? [];
		this.#held.delete(who);
		for (const finish of held) finish();
		return held.length;
	}
}
