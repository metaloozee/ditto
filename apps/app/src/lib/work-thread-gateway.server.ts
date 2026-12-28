import { env } from "cloudflare:workers";

import { BOT_ERASED } from "../bot-rpc.ts";
import type { WorkspaceRpc } from "../workspace-rpc.ts";
import { conversationRoute, discardSchema, malformed, messageIn } from "./bot-gateway.server.ts";
import { isOpenThread } from "./work-threads.ts";
import type { Admitted } from "./workspace-gateway.server.ts";

const WORK_THREAD =
	/^\/work-threads\/([a-z0-9-]+)(\/socket|\/history|\/turns|\/turns\/.+|\/unsent\/discard)$/;

const noSuchWorkThread = () => Response.json({ error: "No such work thread" }, { status: 404 });

const hasEnded = () => Response.json({ error: "This thread has ended" }, { status: 409 });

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
	const session = env.BOT.getByName(thread.worker);
	const isWrite = request.method === "POST";
	try {
		if (path === "/turns" && isWrite) {
			const said = messageIn(await request.json().catch(() => null));
			if (!said) return malformed();
			if (!isOpenThread(thread.view)) return hasEnded();
			const queued: string = await session.tellWorkThread(
				{ workspace: admitted.workspaceId, bot: thread.view.bot },
				said.message,
				said.key,
			);
			return Response.json({ queued }, { status: 202 });
		}
		if (path === "/unsent/discard" && isWrite) {
			const sent = discardSchema.safeParse(await request.json().catch(() => null));
			if (!sent.success) return malformed();
			await session.discardUnsent(sent.data.ids);
			return new Response(null, { status: 204 });
		}
		return await conversationRoute(request, admitted, session, path);
	} catch (error) {
		if (error instanceof Error && error.message.includes(BOT_ERASED)) return noSuchWorkThread();
		throw error;
	}
}
