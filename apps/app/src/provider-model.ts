import type { Api, Model } from "@earendil-works/pi-ai";
import { OPENCODE_MODELS } from "@earendil-works/pi-ai/providers/opencode.models";

import type { ConnectedModel, ProviderKind } from "./lib/model-connections.ts";
import { FIXED_ADDRESSES } from "./lib/provider-address.ts";

export const SUGGESTED_OUTPUT_LIMIT = 16_384;

const OPENCODE_DEFAULTS = ["deepseek-v4.1-flash", "glm-5.3", "glm-5.3-flash", "gpt-6-luna"];

const isOpenAiHost = (address: string) =>
	new URL(address).hostname === new URL(FIXED_ADDRESSES.openai).hostname;

const catalogued = (id: string): Model<Api> | undefined =>
	Object.values<Model<Api>>(OPENCODE_MODELS).find(
		(each) => each.id === id && each.baseUrl === FIXED_ADDRESSES.opencode,
	);

export const servedByOpenCode = (id: string) => catalogued(id) !== undefined;

export const openCodeDefaults = (): ConnectedModel[] =>
	OPENCODE_DEFAULTS.map((id) => {
		const model = catalogued(id);
		if (!model) throw new Error(`Pi's catalogue no longer has OpenCode's ${id}`);
		return { id, contextWindow: model.contextWindow };
	});

export function completionsModel(
	{ kind, url }: { kind: ProviderKind; url: string },
	{ id, contextWindow }: ConnectedModel,
): Model<"openai-completions"> {
	return {
		id,
		name: id,
		api: "openai-completions",
		provider: kind === "opencode" ? "opencode" : "connection",
		baseUrl: url,
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow,
		maxTokens: Math.min(SUGGESTED_OUTPUT_LIMIT, Math.floor(contextWindow / 4)),
		compat: { supportsStore: isOpenAiHost(url) },
	};
}

export function providerModel(
	access: { kind: ProviderKind; url: string },
	connected: ConnectedModel,
): Model<Api> {
	const { kind, url } = access;
	const { id, contextWindow } = connected;
	const known = kind === "opencode" ? catalogued(id) : undefined;
	if (known) {
		const maxTokens = Math.min(known.maxTokens, contextWindow);
		return { ...known, baseUrl: url, contextWindow, maxTokens };
	}
	const { compat, ...model } = completionsModel(access, connected);
	const takesToolsOnlyInResponses = isOpenAiHost(url);
	return takesToolsOnlyInResponses ? { ...model, api: "openai-responses" } : { ...model, compat };
}
