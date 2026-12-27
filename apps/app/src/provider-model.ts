import type { Api, Model } from "@earendil-works/pi-ai";
import { OPENCODE_MODELS } from "@earendil-works/pi-ai/providers/opencode.models";

import type { ConnectedModel, ProviderKind } from "./lib/model-connections.ts";

export const OPENCODE_ADDRESS = "https://opencode.ai/inference/openai/v1";
export const SUGGESTED_OUTPUT_LIMIT = 16_384;

const OPENCODE_DEFAULTS = ["deepseek-v4.1-flash", "glm-5.3", "glm-5.3-flash", "gpt-6-luna"];

const isOpenAiHost = (address: string) => new URL(address).hostname === "api.openai.com";

const catalogued = (id: string): Model<Api> | undefined =>
	Object.values<Model<Api>>(OPENCODE_MODELS).find(
		(each) => each.id === id && each.baseUrl === OPENCODE_ADDRESS,
	);

export const servedByOpenCode = (id: string) => catalogued(id) !== undefined;

export const openCodeDefaults = (): ConnectedModel[] =>
	OPENCODE_DEFAULTS.map((id) => {
		const model = catalogued(id);
		if (!model) throw new Error(`Pi's catalogue no longer has OpenCode's ${id}`);
		return { id, contextWindow: model.contextWindow };
	});

export function providerModel(
	{ kind, url }: { kind: ProviderKind; url: string },
	{ id, contextWindow }: ConnectedModel,
): Model<Api> {
	const known = kind === "opencode" ? catalogued(id) : undefined;
	if (known) {
		const maxTokens = Math.min(known.maxTokens, contextWindow);
		return { ...known, baseUrl: url, contextWindow, maxTokens };
	}
	const model: Model<"openai-completions"> = {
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
	return model;
}
