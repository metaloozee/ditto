// The owner's way to group threads, behind the workspace gateway's admission: only the signed-in
// owner reaches it, so every message sent through it is the owner's.
import * as z from "zod/mini";

import { THREAD_MESSAGE_LENGTH } from "../workspace-rpc.ts";
import { malformed } from "./bot-gateway.server.ts";
import type { Admitted } from "./workspace-gateway.server.ts";

const operation = z.string().check(z.minLength(1), z.maxLength(100));
const botId = z.string().check(z.minLength(1), z.maxLength(100));

const startSchema = z.object({
	operation,
	members: z.array(botId).check(z.minLength(1), z.maxLength(20)),
	name: z.optional(z.string()),
});
const saySchema = z.object({
	operation,
	text: z.string().check(z.minLength(1), z.maxLength(THREAD_MESSAGE_LENGTH)),
});
const addSchema = z.object({ bot: botId });

const THREAD = /^\/threads\/([a-z0-9-]+)(?:\/(messages|members)(?:\/([a-z0-9-]+))?)?$/;

const refused = (error: string) =>
	Response.json({ error }, { status: error === "No such thread" ? 404 : 409 });

/** Answers `/threads` and what is under it, or undefined for any other path. */
export async function threadRoute(
	request: Request,
	{ workspace }: Admitted,
	rest: string,
): Promise<Response | undefined> {
	const { method } = request;
	if (rest === "/threads") {
		if (method === "GET") return Response.json({ threads: await workspace.threads() });
		if (method !== "POST") return Response.json({ error: "No such route" }, { status: 405 });
		const sent = startSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		const started = await workspace.startThread(sent.data);
		return "refused" in started
			? refused(started.refused)
			: Response.json(started.started, { status: 201 });
	}
	if (!rest.startsWith("/threads/")) return undefined;
	const [, id = "", part, bot] = THREAD.exec(rest) ?? [];
	if (!id) return Response.json({ error: "No such route" }, { status: 404 });
	if (!part && !bot && method === "GET") {
		const view = await workspace.thread(id);
		return view ? Response.json(view) : refused("No such thread");
	}
	if (part === "messages" && !bot && method === "POST") {
		const sent = saySchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		const said = await workspace.sayInThread(id, sent.data);
		return "refused" in said ? refused(said.refused) : Response.json(said.said, { status: 201 });
	}
	if (part === "members" && !bot && method === "POST") {
		const sent = addSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		const changed = await workspace.changeThread(id, { add: sent.data.bot });
		return "refused" in changed ? refused(changed.refused) : Response.json(changed.changed);
	}
	if (part === "members" && bot && method === "DELETE") {
		const changed = await workspace.changeThread(id, { remove: bot });
		return "refused" in changed ? refused(changed.refused) : Response.json(changed.changed);
	}
	return Response.json({ error: "No such route" }, { status: 404 });
}
