import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";

import type { Fact, History, Pending } from "#/bot-rpc.ts";
import { refusal } from "#/lib/model-access-api.ts";
import type { Pair } from "#/lib/model-access.ts";
import type { Member } from "#/workspace-rpc.ts";

export const getBot = createServerFn({ method: "GET" })
	.validator(z.object({ workspaceId: z.string().min(1), botId: z.string().min(1) }))
	.handler(
		async ({
			data,
		}): Promise<{
			override: Pair | null;
			history: History;
			pending: Pending;
			memory: Fact[];
			shared: Fact[];
			team: Member[];
			deleted: Member[];
		}> => {
			const { env } = await import("cloudflare:workers");
			const { admit } = await import("./workspace-gateway.server.ts");
			const admitted = await admit(getRequestHeaders(), data.workspaceId);
			if (admitted instanceof Response) {
				if (admitted.status === 401) throw redirect({ to: "/sign-in" });
				throw notFound();
			}
			const team: Member[] = await admitted.workspace.members();
			if (!team.some((member) => member.id === data.botId)) throw notFound();
			const bot = env.BOT.getByName(data.botId);
			if (env.TEST_HOOKS === "on" && getCookie("test-fail-history")) {
				throw new Error("The test stage failed this read");
			}
			const [override, history, pending, memory, shared, deleted]: [
				Pair | null,
				History,
				Pending,
				Fact[],
				Fact[],
				Member[],
			] = await Promise.all([
				bot.override(),
				bot.history(null),
				bot.pending([]),
				bot.memory(),
				admitted.workspace.sharedProfile(),
				admitted.workspace.deletedBots(),
			]);
			return { override, history, pending, memory, shared, team, deleted };
		},
	);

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
