import type { BrowserContext } from "playwright";
import { expect, inject } from "vite-plus/test";

import type { ConnectedModel } from "../../src/lib/model-connections.ts";
import type { OpenCodeRequest } from "../auth/fake-upstream.ts";
import { openCodeKey } from "./opencode.ts";
import { windowed } from "./owner.ts";

export const addressOf = (name: string) => `https://${name}.provider.example/v1`;

export const LARGE = "studio-large";
export const SMALL = "studio-small";

export interface Asked {
	name?: string;
	key?: string;
	models?: ConnectedModel[];
	contextWindow?: number;
}

export const askToConnect = (
	context: BrowserContext,
	{ name = "studio", key = "sk-nobody", models, contextWindow }: Asked,
) =>
	context.request.post("/api/models", {
		data: {
			kind: "custom",
			url: addressOf(name),
			key,
			models: models ?? windowed([LARGE, SMALL], contextWindow),
		},
	});

export async function connectProvider(context: BrowserContext, asked: Asked = {}) {
	const key = asked.key ?? (await openCodeKey());
	const connected = await askToConnect(context, { ...asked, key });
	expect(connected.status(), await connected.text()).toBe(201);
	const { id } = (await connected.json()) as { id: string };
	return { id, key };
}

export async function requestsWith(key: string) {
	const sent = await fetch(`${inject("upstreamUrl")}/__opencode/requests`);
	return ((await sent.json()) as OpenCodeRequest[]).filter((each) => each.key === key);
}
