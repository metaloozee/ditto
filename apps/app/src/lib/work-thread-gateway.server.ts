import { env } from "cloudflare:workers";

import { BOT_ERASED } from "../bot-rpc.ts";
import type { WorkspaceRpc } from "../workspace-rpc.ts";
import { conversationRoute } from "./bot-gateway.server.ts";
import type { Admitted } from "./workspace-gateway.server.ts";

const WORK_THREAD = /^\/work-threads\/([a-z0-9-]+)(\/socket|\/history|\/turns\/.+)$/;

const noSuchWorkThread = () => Response.json({ error: "No such work thread" }, { status: 404 });

export async function workThreadRoute(
	request: Request,
	admitted: Admitted,
	rest: string,
): Promise<Response | undefined> {
	const [, id, path] = WORK_THREAD.exec(rest) ?? [];
	if (!id) return undefined;
	const thread: Awaited<ReturnType<WorkspaceRpc["workThread"]>> =
		await admitted.workspace.workThread(id);
	if (!thread) return noSuchWorkThread();
	try {
		return await conversationRoute(request, admitted, env.BOT.getByName(thread.worker), path);
	} catch (error) {
		if (error instanceof Error && error.message.includes(BOT_ERASED)) return noSuchWorkThread();
		throw error;
	}
}
