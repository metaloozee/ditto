import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import * as z from "zod/mini";

import type { IdleBotsView, ModelAccessView } from "#/credentials-rpc.ts";
import type { ModelAccess, Pair } from "#/lib/model-access.ts";

export const getModelAccess = createServerFn({ method: "GET" }).handler(
	async (): Promise<ModelAccessView> => {
		const { signedInCredentials } = await import("./model-access-gateway.server.ts");
		const view: ModelAccessView = await (await signedInCredentials(getRequestHeaders())).view();
		return view;
	},
);

export const getIdleBots = createServerFn({ method: "GET" }).handler(
	async (): Promise<IdleBotsView> => {
		const { idleBotsView, signedInCredentials } = await import("./model-access-gateway.server.ts");
		const credentials = await signedInCredentials(getRequestHeaders());
		return idleBotsView(await credentials.idleBots());
	},
);

export async function letIdleBotsTidy(on: boolean) {
	const response = await fetch("/api/models/idle", {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ on }),
	}).catch(() => null);
	return refusal(response);
}

export const getChatGPTOffered = createServerFn({ method: "GET" }).handler(
	async (): Promise<boolean> => {
		const { signedInCredentials } = await import("./model-access-gateway.server.ts");
		const credentials = await signedInCredentials(getRequestHeaders());
		const offered: boolean = await credentials.offersChatGPT();
		return offered;
	},
);

export const UNREACHABLE = "Ditto couldn’t be reached. Check your connection and try again.";

export const refusalSchema = z.object({ error: z.string() });

export const pairSchema: z.ZodMiniType<Pair> = z.object({
	connectionId: z.string(),
	model: z.string(),
});

const viewSchema: z.ZodMiniType<ModelAccessView> = z.object({
	connections: z.array(
		z.object({
			id: z.string(),
			provider: z.enum(["opencode", "chatgpt"]),
			state: z.enum(["Connected", "Refreshing", "Throttled", "Unavailable", "ReconnectNeeded"]),
			resetsAt: z.optional(z.string()),
			models: z.array(z.string()),
		}),
	),
	defaultPair: z.nullable(pairSchema),
	included: z.optional(z.string()),
});

export async function refusal(response: Response | null): Promise<string | undefined> {
	if (!response) return UNREACHABLE;
	if (response.ok) return undefined;
	const refused = refusalSchema.safeParse(await response.json().catch(() => null));
	return refused.data?.error ?? UNREACHABLE;
}

export async function connectOpenCodeKey(key: string, model: string) {
	const response = await fetch("/api/models/opencode", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ key, model }),
	}).catch(() => null);
	return refusal(response);
}

export async function chooseDefaultPair(pair: Pair) {
	const response = await fetch("/api/models/default", {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(pair),
	}).catch(() => null);
	return refusal(response);
}

export async function disconnectModel(connectionId: string) {
	const response = await fetch(`/api/models/${encodeURIComponent(connectionId)}`, {
		method: "DELETE",
	}).catch(() => null);
	return refusal(response);
}

export function accessOf(view: ModelAccessView): ModelAccess {
	return {
		connections: view.connections.map(({ resetsAt, ...connection }) =>
			resetsAt ? { ...connection, resetsAt: new Date(resetsAt) } : connection,
		),
		included: view.included,
	};
}

export async function readModelAccess(): Promise<ModelAccessView | null> {
	const response = await fetch("/api/models", { cache: "no-store" }).catch(() => null);
	if (!response?.ok) return null;
	return viewSchema.safeParse(await response.json().catch(() => null)).data ?? null;
}

export async function checkConnection(connectionId: string): Promise<void> {
	await fetch(`/api/models/${encodeURIComponent(connectionId)}/check`, { method: "POST" }).catch(
		() => null,
	);
}
