import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";

import type { Fact, History, Pending } from "#/bot-rpc.ts";
import { refusal } from "#/lib/model-access-api.ts";
import type { Pair } from "#/lib/model-access.ts";
import type { Member } from "#/workspace-rpc.ts";

export interface OpenedBot {
	override: Pair | null;
	history: History;
	pending: Pending;
	memory: Fact[];
	shared: Fact[];
	team: Member[];
	deleted: Member[];
}

export const getBot = createServerFn({ method: "GET" })
	.validator(z.object({ workspaceId: z.string().min(1), botId: z.string().min(1) }))
	.handler(async ({ data }): Promise<OpenedBot> => {
		const { admit } = await import("./workspace-gateway.server.ts");
		const { readBot } = await import("./workspace.server.ts");
		const admitted = await admit(getRequestHeaders(), data.workspaceId);
		if (admitted instanceof Response) {
			if (admitted.status === 401) throw redirect({ to: "/sign-in" });
			throw notFound();
		}
		return readBot(admitted, data.botId);
	});

export async function chooseBotOverride(
	workspaceId: string,
	botId: string,
	override: Pair | null,
): Promise<string | undefined> {
	const response = await fetch(`/api/workspaces/${workspaceId}/bots/${botId}/model`, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ override }),
	}).catch(() => null);
	return refusal(response);
}
