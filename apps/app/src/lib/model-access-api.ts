import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import * as z from "zod/mini";

import type { IdleBotsView, ModelAccessView } from "#/credentials-rpc.ts";
import type { ModelAccess, Pair } from "#/lib/model-access.ts";
import {
	type ConnectFailure,
	type ConnectionEdit,
	FAULT_STATES,
	type KeyAnswer,
	type NewConnection,
	PROVIDER_KINDS,
	type ProviderAccess,
} from "#/lib/model-connections.ts";
import { LIMIT_SCOPES } from "#/lib/spending.ts";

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

export const UNREACHABLE = "Ditto couldn’t be reached. Check your connection and try again.";

export const refusalSchema = z.object({ error: z.string() });

export const pairSchema: z.ZodMiniType<Pair> = z.object({
	connectionId: z.string(),
	model: z.string(),
	name: z.optional(z.string()),
});

const viewSchema: z.ZodMiniType<ModelAccessView> = z.object({
	connections: z.array(
		z.object({
			id: z.string(),
			kind: z.enum(PROVIDER_KINDS),
			name: z.string(),
			url: z.string(),
			fault: z.optional(z.enum(FAULT_STATES)),
			resetsAt: z.optional(z.string()),
			models: z.array(z.object({ id: z.string(), contextWindow: z.number() })),
		}),
	),
	defaultPair: z.nullable(pairSchema),
	included: z.optional(
		z.object({
			models: z.array(
				z.object({ id: z.string(), name: z.string(), unavailable: z.optional(z.boolean()) }),
			),
			used: z.number(),
			limit: z.optional(z.number()),
			reached: z.optional(z.enum(LIMIT_SCOPES)),
			resetsAt: z.string(),
		}),
	),
});

export async function refusal(response: Response | null): Promise<string | undefined> {
	if (!response) return UNREACHABLE;
	if (response.ok) return undefined;
	const refused = refusalSchema.safeParse(await response.json().catch(() => null));
	return refused.data?.error ?? UNREACHABLE;
}

const failureSchema: z.ZodMiniType<{ failure: ConnectFailure }> = z.object({
	failure: z.enum([
		"AddressRefused",
		"AddressSilent",
		"Unavailable",
		"KeyRefused",
		"OutOfCredit",
		"ModelUnknown",
		"ModelWithoutTools",
	]),
});

const listedSchema = z.union([z.array(z.string()), z.literal("none")]);
const keyAnswerSchema: z.ZodMiniType<KeyAnswer> = z.object({
	listed: listedSchema,
	accepted: z.boolean(),
});

export type Refused = { failure: ConnectFailure } | { unsent: string };

async function send(path: string, method: string, asked: unknown): Promise<Response | Refused> {
	const response = await fetch(`/api/models${path}`, {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(asked),
	}).catch(() => null);
	if (response?.ok) return response;
	const refused = failureSchema.safeParse(
		await response
			?.clone()
			.json()
			.catch(() => null),
	);
	return refused.data ?? { unsent: (await refusal(response)) ?? UNREACHABLE };
}

export async function checkKey(access: ProviderAccess): Promise<KeyAnswer | Refused> {
	const answer = await send("/listing", "POST", access);
	if (!(answer instanceof Response)) return answer;
	const { data } = keyAnswerSchema.safeParse(await answer.json().catch(() => null));
	return data ?? { unsent: UNREACHABLE };
}

export async function connectProvider(asked: NewConnection): Promise<Refused | void> {
	const answer = await send("/", "POST", asked);
	if (!(answer instanceof Response)) return answer;
}

export async function saveConnection(id: string, edit: ConnectionEdit): Promise<Refused | void> {
	const answer = await send(`/${encodeURIComponent(id)}`, "PUT", edit);
	if (!(answer instanceof Response)) return answer;
}

export async function listModels(id: string): Promise<KeyAnswer["listed"]> {
	const response = await fetch(`/api/models/${encodeURIComponent(id)}/listing`, {
		cache: "no-store",
	}).catch(() => null);
	const sent: unknown = await response?.json().catch(() => null);
	return z.object({ listed: listedSchema }).safeParse(sent).data?.listed ?? "none";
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
		included: view.included && { ...view.included, resetsAt: new Date(view.included.resetsAt) },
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
