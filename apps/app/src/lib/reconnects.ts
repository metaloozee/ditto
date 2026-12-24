import * as z from "zod/mini";

import { type AnsweredVia, type ReconnectRequest, siteAnsweredViaSchema } from "#/workspace-rpc.ts";

import { appSchema, leaveThrough } from "./apps-api.ts";
import { UNREACHABLE } from "./model-access-api.ts";

export const reconnectSchema: z.ZodMiniType<ReconnectRequest> = z.object({
	id: z.string(),
	bot: z.string(),
	turn: z.string(),
	connection: z.string(),
	app: appSchema,
	who: z.optional(z.string()),
	status: z.enum(["waiting", "reconnected", "different", "declined"]),
	askedAt: z.string(),
	answeredAt: z.optional(z.string()),
	answeredVia: z.optional(siteAnsweredViaSchema),
	answeredFrom: z.optional(z.string()),
	signedInAs: z.optional(z.string()),
});

const refusedSchema = z.object({ error: z.string(), request: z.optional(reconnectSchema) });

export const leaveToReconnect = (request: string, via: AnsweredVia) =>
	leaveThrough(`/api/apps/reconnects/${request}`, { via });

export async function declineReconnect(
	workspaceId: string,
	id: string,
	via: AnsweredVia,
): Promise<{ request?: ReconnectRequest; refused?: string }> {
	const response = await fetch(`/api/workspaces/${workspaceId}/reconnects/${id}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ answer: "not-now", via }),
	}).catch(() => null);
	const sent: unknown = await response?.json().catch(() => null);
	if (response?.ok) return { request: reconnectSchema.safeParse(sent).data };
	const { error = UNREACHABLE, request } = refusedSchema.safeParse(sent).data ?? {};
	return { refused: error, request };
}
