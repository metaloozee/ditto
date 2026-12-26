import { type AssistantMessage, normalizeContext, type Tool } from "@earendil-works/pi-ai";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { obj, str } from "@earendil-works/pi-schema";
import { expect, it } from "vite-plus/test";

import { inTheNamespaceThePlanNeeds } from "../src/chatgpt-plan-tools.ts";
import { CHATGPT_MODELS } from "../src/lib/model-access.ts";

type Item = { type?: string; name?: string; namespace?: string; tools?: Item[] };

const tool: Tool = {
	name: "open_page",
	description: "Opens a page",
	parameters: obj({ url: str() }),
};

const callFromAnotherModel: AssistantMessage = {
	role: "assistant",
	content: [{ type: "toolCall", id: "call_1", name: "open_page", arguments: { url: "a.test" } }],
	api: "openai-completions",
	provider: "opencode",
	model: "glm-5.3",
	usage: {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	},
	stopReason: "toolUse",
	timestamp: 0,
};

const context = normalizeContext({
	systemPrompt: "You are a bot.",
	tools: [tool],
	messages: [
		{ role: "user", content: "Open it", timestamp: 0 },
		callFromAnotherModel,
		{
			role: "toolResult",
			toolCallId: "call_1",
			toolName: "open_page",
			content: [{ type: "text", text: "Opened" }],
			isError: false,
			timestamp: 0,
		},
	],
});

async function sentFor(id: string) {
	const provider = openaiProvider();
	const model = provider.getModels().find((each) => each.id === id);
	if (!model) throw new Error(`Pi doesn't know ${id}`);
	let sent: { input: Item[]; tools?: Item[] } | undefined;
	const reply = provider.stream(model, context, {
		apiKey: "a-chatgpt-sign-in",
		onPayload: (payload) => {
			sent = inTheNamespaceThePlanNeeds(payload) as typeof sent;
			throw new Error("Nothing is sent");
		},
	});
	await reply.result();
	if (!sent) throw new Error("Pi built no request");
	return sent;
}

it.each(CHATGPT_MODELS)("offers %s its tools only in a form the plan accepts", async (id) => {
	const { input, tools = [] } = await sentFor(id);
	const added = input.flatMap((item) => (item.type === "additional_tools" ? item.tools : []));
	const grouped = tools.flatMap((each) => (each.type === "namespace" ? each.tools : []));
	expect([...added, ...grouped].map((each) => each?.name)).toEqual(["open_page"]);
	expect(tools.filter(({ type }) => type !== "namespace")).toEqual([]);

	const [group] = tools;
	const call = input.find(({ type }) => type === "function_call");
	expect(call?.name).toBe("open_page");
	expect(call?.namespace).toBe(group?.name);
});
