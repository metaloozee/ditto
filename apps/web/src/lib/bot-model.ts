import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";

import type { Fact, History, Pending } from "#/bot-rpc.ts";
import { refusal } from "#/lib/model-access-api.ts";
import type { Pair } from "#/lib/model-access.ts";

/**
 * A bot of the owner's workspace as a page opens on it, read on the server: the pair it uses in
 * place of the default, the newest page of its conversation, what still waits, and what it
 * remembers.
 */
export const getBot = createServerFn({ method: "GET" })
	.validator(z.object({ workspaceId: z.string().min(1), botId: z.string().min(1) }))
	.handler(
		async ({
			data,
		}): Promise<{ override: Pair | null; history: History; pending: Pending; memory: Fact[] }> => {
			const { env } = await import("cloudflare:workers");
			const { admit } = await import("./workspace-gateway.server.ts");
			const { memberBot } = await import("./bot-gateway.server.ts");
			const admitted = await admit(getRequestHeaders(), data.workspaceId);
			if (admitted instanceof Response) {
				if (admitted.status === 401) throw redirect({ to: "/sign-in" });
				throw notFound();
			}
			const bot = await memberBot(admitted, data.botId);
			if (!bot) throw notFound();
			if (env.TEST_HOOKS === "on" && getCookie("test-fail-history")) {
				throw new Error("The test stage failed this read");
			}
			const [override, history, pending, memory]: [Pair | null, History, Pending, Fact[]] =
				await Promise.all([bot.override(), bot.history(null), bot.pending([]), bot.memory()]);
			return { override, history, pending, memory };
		},
	);

/** Gives the bot its own pair, or `null` to inherit the default. Answers why it couldn't. */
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
