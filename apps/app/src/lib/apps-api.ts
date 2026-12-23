import * as z from "zod/mini";

import type { App, ConnectedApp, OfferedApps } from "./apps.ts";
import { fetchParsed } from "./fetch-parsed.ts";
import { refusal, UNREACHABLE } from "./model-access-api.ts";

const appSchema: z.ZodMiniType<App> = z.object({
	id: z.string(),
	name: z.string(),
	what: z.string(),
	about: z.optional(z.string()),
	kind: z.string(),
	logo: z.string(),
	accessPage: z.optional(z.string()),
	hasRepositories: z.optional(z.boolean()),
	missingSetup: z.optional(z.string()),
});

const connectedSchema: z.ZodMiniType<ConnectedApp[]> = z.array(
	z.object({ id: z.string(), app: appSchema, who: z.optional(z.string()) }),
);

const offeredSchema: z.ZodMiniType<OfferedApps> = z.union([
	z.object({ state: z.literal("ready"), apps: z.array(appSchema) }),
	z.object({ state: z.enum(["unavailable", "off"]) }),
]);

export const readConnectedApps = () =>
	fetchParsed("/api/apps", { cache: "no-store" }, connectedSchema);

export const readOfferedApps = () =>
	fetchParsed("/api/apps/catalogue", { cache: "no-store" }, offeredSchema);

export async function leaveToConnect(app: string): Promise<string | undefined> {
	const response = await fetch(`/api/apps/${encodeURIComponent(app)}/connect`, {
		method: "POST",
	}).catch(() => null);
	if (!response?.ok) return refusal(response);
	const started = z.object({ url: z.string() }).safeParse(await response.json().catch(() => null));
	if (!started.success) return UNREACHABLE;
	window.location.assign(started.data.url);
	return undefined;
}
