import * as z from "zod/mini";

import type { BotAppAccess } from "#/workspace-rpc.ts";

import {
	type App,
	type ConnectedApp,
	type Disconnected,
	type OfferedApps,
	type PrivateCode,
	type UnrevokedApp,
	type WhyUnrevoked,
	whyUnrevokedSchema,
} from "./apps.ts";
import { fetchParsed } from "./fetch-parsed.ts";
import { refusal, UNREACHABLE } from "./model-access-api.ts";

export const appSchema: z.ZodMiniType<App> = z.object({
	id: z.string(),
	name: z.string(),
	what: z.string(),
	about: z.optional(z.string()),
	kind: z.string(),
	logo: z.string(),
	accessPage: z.optional(z.string()),
	hasRepositories: z.optional(z.boolean()),
	missingSetup: z.optional(z.string()),
	hasUnconfirmedAccess: z.optional(z.boolean()),
});

const connectedSchema: z.ZodMiniType<ConnectedApp[]> = z.array(
	z.object({
		id: z.string(),
		app: appSchema,
		who: z.optional(z.string()),
		isNamedByOwner: z.optional(z.boolean()),
		expired: z.optional(z.boolean()),
		connectedAt: z.string(),
	}),
);

const unrevokedSchema: z.ZodMiniType<UnrevokedApp[]> = z.array(
	z.object({
		id: z.string(),
		app: appSchema,
		who: z.optional(z.string()),
		why: whyUnrevokedSchema,
	}),
);

const offeredSchema: z.ZodMiniType<OfferedApps> = z.union([
	z.object({ state: z.literal("ready"), apps: z.array(appSchema) }),
	z.object({ state: z.enum(["unavailable", "off"]) }),
]);

export const readConnectedApps = () =>
	fetchParsed("/api/apps", { cache: "no-store" }, connectedSchema);

export const readUnrevokedApps = () =>
	fetchParsed("/api/apps/unrevoked", { cache: "no-store" }, unrevokedSchema);

export async function sawUnrevoked(id: string, why: WhyUnrevoked): Promise<string | undefined> {
	const response = await fetch(`/api/apps/unrevoked/${id}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ why }),
	}).catch(() => null);
	return refusal(response);
}

export const readOfferedApps = () =>
	fetchParsed("/api/apps/catalogue", { cache: "no-store" }, offeredSchema);

const accessSchema: z.ZodMiniType<BotAppAccess> = z.object({
	bot: z.string(),
	connection: z.string(),
	on: z.boolean(),
	repositories: z.optional(z.array(z.string())),
});

const availableSchema = z.object({
	available: z.array(z.string()),
	replaced: z.array(z.string()),
	isCut: z.optional(z.boolean()),
});

const accessPath = (workspaceId: string) => `/api/workspaces/${workspaceId}/app-access`;

export async function readAppAccess(workspaceId: string): Promise<BotAppAccess[] | null> {
	const read = await fetchParsed(
		accessPath(workspaceId),
		{ cache: "no-store" },
		z.object({ access: z.array(accessSchema) }),
	);
	return read?.access ?? null;
}

export const readAvailableRepositories = (workspaceId: string, connection: string, bot: string) =>
	fetchParsed(
		`${accessPath(workspaceId)}/${connection}/${bot}/repositories`,
		{ cache: "no-store" },
		availableSchema,
	);

async function put(path: string, body: unknown): Promise<string | undefined> {
	const response = await fetch(path, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	}).catch(() => null);
	return refusal(response);
}

export const nameApp = (connection: string, name: string) =>
	put(`/api/apps/connections/${connection}/name`, { name });

export const switchApp = (workspaceId: string, connection: string, bot: string, on: boolean) =>
	put(`${accessPath(workspaceId)}/${connection}/${bot}`, { on });

export const chooseRepository = (
	workspaceId: string,
	connection: string,
	bot: string,
	repository: string,
	on: boolean,
) => put(`${accessPath(workspaceId)}/${connection}/${bot}/repositories`, { repository, on });

const disconnectedSchema: z.ZodMiniType<Disconnected> = z.union([
	z.object({ revoked: z.literal(true) }),
	z.object({
		revoked: z.literal(false),
		why: whyUnrevokedSchema,
	}),
]);

export async function disconnectApp(
	connection: string,
): Promise<Disconnected | { refused: string }> {
	const response = await fetch(`/api/apps/connections/${connection}`, {
		method: "DELETE",
	}).catch(() => null);
	if (!response?.ok) return { refused: (await refusal(response)) ?? UNREACHABLE };
	const ended = disconnectedSchema.safeParse(await response.json().catch(() => null));
	return ended.data ?? { refused: UNREACHABLE };
}

export const leaveToConnect = (app: string) =>
	leaveThrough(`/api/apps/${encodeURIComponent(app)}/connect`);

const privateCodeSchema: z.ZodMiniType<PrivateCode> = z.discriminatedUnion("state", [
	z.object({ state: z.literal("absent"), problem: z.optional(z.literal("removed")) }),
	z.object({ state: z.literal("added"), repositories: z.number() }),
	z.object({ state: z.literal("not-set-up") }),
]);

export const readPrivateCode = () =>
	fetchParsed("/api/apps/github/private-code", { cache: "no-store" }, privateCodeSchema);

export const leaveToChooseCode = () => leaveThrough("/api/apps/github/private-code");

export const leaveToReconnect = (connection: string) =>
	leaveThrough(`/api/apps/connections/${connection}/reconnect`);

export async function leaveThrough(path: string, body?: unknown): Promise<string | undefined> {
	const response = await fetch(path, {
		method: "POST",
		...(body !== undefined && {
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		}),
	}).catch(() => null);
	if (!response?.ok) return refusal(response);
	const started = z.object({ url: z.string() }).safeParse(await response.json().catch(() => null));
	if (!started.success) return UNREACHABLE;
	window.location.assign(started.data.url);
	return undefined;
}
