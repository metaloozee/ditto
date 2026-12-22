import { env } from "cloudflare:workers";
import * as z from "zod/mini";

import {
	type BotRpc,
	type Fact,
	FACT_LENGTH,
	type FactEdit,
	MESSAGE_LENGTH,
	type MemoryMatch,
	type Queued,
	type Untrusted,
} from "../bot-rpc.ts";
import type { BlockedSite, Member } from "../workspace-rpc.ts";
import type { Pair } from "./model-access.ts";
import type { Admitted } from "./workspace-gateway.server.ts";

const BOT = /^\/bots\/([a-z0-9-]+)(\/.*)$/;
const RESUME = /^\/turns\/([a-z0-9-]+)\/resume$/;
const STEER = /^\/queue\/([a-z0-9-]+)\/steer$/;
const FACT = /^\/memory\/([a-z0-9-]+)(\/restore|\/confirm)?$/;
const SHARE = /^\/memory\/([a-z0-9-]+)\/share$/;
const stopSchema = z.object({ turn: z.string() });
const discardSchema = z.object({ ids: z.array(z.string()) });
/** Test stage only: which of the bot's next calls fail, and whether it is held. */
const faultsSchema = z.object({
	alarms: z.optional(z.number()),
	grants: z.optional(z.number()),
	logs: z.optional(z.number()),
	turns: z.optional(z.number()),
});
const holdSchema = z.object({ hold: z.boolean() });
/** The most of a page's own name for a message the bot repeats back to open pages. */
const KEY_LIMIT = 64;

/** The longest search of a conversation or a bot's memory: a reference or a phrase, not a message. */
const QUERY_LIMIT = 500;

const REFUSED = {
	"no-model": { status: 409, error: "Connect a model in Settings first" },
	busy: { status: 409, error: "The bot is reading a pasted list. Try again once it ends." },
} as const;

// A bot outside this workspace and an unknown one answer alike.
export const noSuchBot = () => Response.json({ error: "No such bot" }, { status: 404 });

/** `sent` as a pair when it names both a connection and a model, never one without the other. */
function completePair(sent: unknown): Pair | undefined {
	if (typeof sent !== "object" || sent === null) return undefined;
	const { connectionId, model } = sent as Record<string, unknown>;
	if (typeof connectionId !== "string" || typeof model !== "string") return undefined;
	return connectionId && model ? { connectionId, model } : undefined;
}

export const malformed = () => Response.json({ error: "Malformed request" }, { status: 400 });

/** `sent` as an untrusted source when it names one completely. */
function untrusted(sent: unknown): Untrusted | undefined {
	if (typeof sent !== "object" || sent === null) return undefined;
	const { kind, host, from, bot } = sent as Record<string, unknown>;
	if (kind === "site" && typeof host === "string" && host) return { kind, host };
	if (kind === "email" && typeof from === "string" && from) return { kind, from };
	if (kind === "bot" && typeof bot === "string" && bot) return { kind, bot };
	return undefined;
}

/**
 * The owner's change a request to `…/<factId>[action]` of a memory makes: new wording (`PUT`), an
 * older version back (`POST …/restore`), taking it as true (`POST …/confirm`), or forgetting it
 * (`DELETE`). Null when its body isn't one; undefined when the route is none of these.
 */
export async function factEdit(
	request: Request,
	method: string,
	action: string | undefined,
): Promise<FactEdit | null | undefined> {
	if (!action && method === "DELETE") return { forget: true };
	if (action === "/confirm" && method === "POST") return { confirm: true };
	if (!action && method === "PUT") {
		const sent: unknown = await request.json().catch(() => null);
		const text = typeof sent === "object" && sent !== null && "text" in sent ? sent.text : null;
		return typeof text === "string" && text.trim() && text.trim().length <= FACT_LENGTH
			? { edit: text }
			: null;
	}
	if (action === "/restore" && method === "POST") {
		const sent: unknown = await request.json().catch(() => null);
		const version =
			typeof sent === "object" && sent !== null && "version" in sent ? sent.version : null;
		return typeof version === "number" && Number.isSafeInteger(version) && version >= 0
			? { restore: version }
			: null;
	}
	return undefined;
}

export async function memberBot(admitted: Admitted, botId: string) {
	const members: Member[] = await admitted.workspace.members();
	return members.some((member) => member.id === botId) ? env.BOT.getByName(botId) : null;
}

/**
 * Answers `/bots/<botId>/…` under an admitted workspace: the conversation socket (an upgrade
 * on `/socket`), a turn (`POST /turns`, an SSE stream)
 * or a queued message (202), what still waits (`GET /turns`), the site requests its turns
 * raised (`GET /site-requests`), a page of the conversation
 * (`GET /history`), a search of its messages (`GET /search?q=`), Resume on a new pair
 * (`POST /turns/<turnId>/resume`), steering a queued message into the running turn
 * (`POST /queue/<queuedId>/steer`), Stop (`POST /stop` naming its turn, answering what was still
 * queued until the owner sends from the field it went back to or discards it with
 * `POST /unsent/discard`), the bot's own pair (`GET` and
 * `PUT /model`), and its memory (`GET /memory`, a fact's change under `/memory/<factId>`,
 * `POST /memory/undo`, a search of its facts and files, `GET /memory/search?q=`, and the owner's
 * Share again on a turn's card, `POST /memory/<factId>/share`). Reaches the
 * bot only once the workspace's membership names it, and gives it
 * the account from the session. Leaves other paths alone.
 */
export async function botRoute(
	request: Request,
	admitted: Admitted,
	rest: string,
): Promise<Response | undefined> {
	const matched = BOT.exec(rest);
	if (!matched) return undefined;
	const [, botId = "", path] = matched;
	const bot = await memberBot(admitted, botId);
	if (!bot) return noSuchBot();
	const { method } = request;

	if (path === "/turns" && method === "POST") {
		const sent: unknown = await request.json().catch(() => null);
		const message =
			typeof sent === "object" && sent !== null && "message" in sent ? sent.message : null;
		if (typeof message !== "string" || !message.trim() || message.length > MESSAGE_LENGTH) {
			return Response.json({ error: "Malformed request" }, { status: 400 });
		}
		// What the sending page calls the message until it has an ID.
		const key =
			typeof sent === "object" && sent !== null && "key" in sent && typeof sent.key === "string"
				? sent.key.slice(0, KEY_LIMIT)
				: undefined;
		// Steered into the running turn rather than queued behind it, when one runs.
		const steer =
			typeof sent === "object" && sent !== null && "steer" in sent && sent.steer === true;
		// The messages Stop gave back that the field held when the owner sent this: all of them,
		// however many Stop gave back.
		const takes =
			typeof sent === "object" && sent !== null && "takes" in sent && Array.isArray(sent.takes)
				? sent.takes.filter((each): each is string => typeof each === "string")
				: undefined;
		const started: Awaited<ReturnType<BotRpc["send"]>> = await bot.send(
			admitted.accountId,
			message.trim(),
			key,
			steer,
			takes,
		);
		if ("refused" in started) {
			const { status, error } = REFUSED[started.refused];
			return Response.json({ error }, { status });
		}
		// Waiting behind a running or interrupted turn: the message runs once it may.
		if ("queued" in started) return Response.json({ queued: started.queued }, { status: 202 });
		return new Response(started.stream, {
			headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
		});
	}
	if (path === "/socket" && method === "GET") {
		if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
			return Response.json({ error: "Expected a WebSocket upgrade" }, { status: 426 });
		}
		// Only what the bot reads, the turns the page follows (`?ids=`): the session stays here.
		return bot.fetch(new Request(request.url, { headers: { upgrade: "websocket" } }));
	}
	if (path === "/turns" && method === "GET") {
		// `?ids=a,b`: the turns this page shows, besides the unfinished turn and the queue.
		const ids = new URL(request.url).searchParams.get("ids")?.split(",").filter(Boolean) ?? [];
		const pending: Awaited<ReturnType<BotRpc["pending"]>> = await bot.pending(ids);
		return Response.json(pending, { headers: { "cache-control": "no-store" } });
	}
	if (path === "/site-requests" && method === "GET") {
		// The workspace keeps them; the bot's page shows the ones its turns raised.
		const requests: BlockedSite[] = await admitted.workspace.siteRequests(botId);
		return Response.json({ requests }, { headers: { "cache-control": "no-store" } });
	}
	if (path === "/history" && method === "GET") {
		// `?before=<position>`: the page before it; without one, the newest page. `&reach=<position>`:
		// back to that position at least.
		const params = new URL(request.url).searchParams;
		const [position = null, reach = null] = ["before", "reach"].map((name) => {
			const sent = params.get(name);
			return sent === null ? null : Number(sent);
		});
		if ([position, reach].some((each) => each !== null && !Number.isSafeInteger(each))) {
			return Response.json({ error: "Malformed request" }, { status: 400 });
		}
		const history: Awaited<ReturnType<BotRpc["history"]>> = await bot.history(
			position,
			reach ?? undefined,
		);
		return Response.json(history, { headers: { "cache-control": "no-store" } });
	}
	if (path === "/search" && method === "GET") {
		const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
		if (!query || query.length > QUERY_LIMIT) {
			return Response.json({ error: "Malformed request" }, { status: 400 });
		}
		const found: Awaited<ReturnType<BotRpc["search"]>> = await bot.search(query);
		return Response.json(found, { headers: { "cache-control": "no-store" } });
	}
	const resuming = RESUME.exec(path ?? "");
	if (resuming && method === "POST") {
		const sent: unknown = await request.json().catch(() => null);
		const pair = completePair(
			typeof sent === "object" && sent !== null && "pair" in sent ? sent.pair : undefined,
		);
		if (!pair) {
			return Response.json({ error: "Choose a connection and one of its models" }, { status: 400 });
		}
		const answer: Awaited<ReturnType<BotRpc["resumeOn"]>> = await bot.resumeOn(
			admitted.accountId,
			resuming[1] ?? "",
			pair,
		);
		if (answer === "unknown") return Response.json({ error: "No such turn" }, { status: 404 });
		if (answer === "refused") {
			return Response.json({ error: "That model can’t take this turn now" }, { status: 409 });
		}
		return new Response(null, { status: 204 });
	}
	const steering = STEER.exec(path ?? "");
	if (steering && method === "POST") {
		const steered: boolean = await bot.steer(steering[1] ?? "");
		return steered
			? new Response(null, { status: 204 })
			: Response.json({ error: "No turn runs to read it" }, { status: 409 });
	}
	if (path === "/stop" && method === "POST") {
		const sent = stopSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		// What was still queued goes back to the owner, who sends it again if they want it.
		const unsent: Queued[] = await bot.stop(sent.data.turn.slice(0, KEY_LIMIT));
		return Response.json({ unsent }, { headers: { "cache-control": "no-store" } });
	}
	if (path === "/unsent/discard" && method === "POST") {
		const sent = discardSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		await bot.discardUnsent(sent.data.ids);
		return new Response(null, { status: 204 });
	}
	if (path === "/model" && method === "GET") {
		const override: Pair | null = await bot.override();
		return Response.json({ override });
	}
	if (path === "/model" && method === "PUT") {
		const sent: unknown = await request.json().catch(() => null);
		const override =
			typeof sent === "object" && sent !== null && "override" in sent ? sent.override : undefined;
		const pair = override === null ? null : completePair(override);
		if (pair === undefined) {
			return Response.json({ error: "Choose a connection and one of its models" }, { status: 400 });
		}
		const chosen: boolean = await bot.chooseOverride(admitted.accountId, pair);
		return chosen
			? new Response(null, { status: 204 })
			: Response.json({ error: "No such connection or model" }, { status: 404 });
	}
	if (path === "/memory" && method === "GET") {
		const facts: Fact[] = await bot.memory();
		return Response.json({ facts }, { headers: { "cache-control": "no-store" } });
	}
	if (path === "/memory/undo" && method === "POST") {
		const sent: unknown = await request.json().catch(() => null);
		const id = typeof sent === "object" && sent !== null && "change" in sent ? sent.change : null;
		if (typeof id !== "string") return malformed();
		const facts: Fact[] | null = await bot.undoFactChange(id);
		return facts
			? Response.json({ facts })
			: Response.json({ error: "That change can no longer be undone" }, { status: 409 });
	}
	if (path === "/memory/search" && method === "GET") {
		const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
		if (!query || query.length > QUERY_LIMIT) return malformed();
		const matches: MemoryMatch[] = await bot.searchMemory(query);
		return Response.json({ matches }, { headers: { "cache-control": "no-store" } });
	}
	const sharing = SHARE.exec(path ?? "");
	if (sharing && method === "POST") {
		const sent: unknown = await request.json().catch(() => null);
		const turnId =
			typeof sent === "object" && sent !== null && "turnId" in sent ? sent.turnId : null;
		if (typeof turnId !== "string" || !turnId) return malformed();
		const shared: Awaited<ReturnType<BotRpc["shareFact"]>> = await bot.shareFact(
			sharing[1] ?? "",
			turnId,
		);
		if (!shared) return Response.json({ error: "No such fact or turn" }, { status: 404 });
		return "refused" in shared
			? Response.json({ error: shared.refused }, { status: 409 })
			: Response.json(shared);
	}
	const fact = FACT.exec(path ?? "");
	if (fact) {
		const edit = await factEdit(request, method, fact[2]);
		if (edit === undefined) return Response.json({ error: "No such route" }, { status: 404 });
		if (edit === null) return malformed();
		const changed: Awaited<ReturnType<BotRpc["changeFact"]>> = await bot.changeFact(
			fact[1] ?? "",
			edit,
		);
		return changed
			? Response.json(changed)
			: Response.json({ error: "No such fact" }, { status: 404 });
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/stored" && method === "GET") {
		return Response.json(await bot.stored());
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/stored" && method === "PUT") {
		const sent: unknown = await request.json().catch(() => null);
		if (typeof sent !== "object" || sent === null || Array.isArray(sent)) {
			return Response.json({ error: "Malformed request" }, { status: 400 });
		}
		await bot.writeStored(Object.fromEntries(Object.entries(sent)));
		return new Response(null, { status: 204 });
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/log-stored" && method === "POST") {
		await bot.logStored();
		return new Response(null, { status: 204 });
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/conversation" && method === "GET") {
		return Response.json(await bot.conversation());
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/credentials" && method === "GET") {
		const held: string[] = await bot.heldCredentials();
		return Response.json(held);
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/memory-files" && method === "POST") {
		const sent: unknown = await request.json().catch(() => null);
		const file = typeof sent === "object" && sent !== null ? (sent as Record<string, unknown>) : {};
		const source = untrusted(file.source);
		if (typeof file.name !== "string" || typeof file.text !== "string" || !source) {
			return malformed();
		}
		const kept: boolean = await bot.keepMemoryFile(file.name, file.text, source);
		return kept ? new Response(null, { status: 204 }) : malformed();
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/idle" && method === "GET") {
		const due: number | null = await bot.idleDue();
		return Response.json({ due });
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/idle" && method === "POST") {
		const made: boolean = await bot.makeIdleDue();
		return new Response(null, { status: made ? 204 : 409 });
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/carry-ons" && method === "GET") {
		const waiting: number = await bot.carryOnsWaiting();
		return Response.json({ waiting });
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/fail-next" && method === "PUT") {
		const sent = faultsSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		await bot.failNext(sent.data);
		return new Response(null, { status: 204 });
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/thread-start" && method === "GET") {
		const waiting: boolean = await bot.holdThreadStart();
		return Response.json({ waiting });
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/thread-start" && method === "PUT") {
		const sent = holdSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		await bot.holdThreadStart(sent.data.hold);
		return new Response(null, { status: 204 });
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/evict" && method === "POST") {
		// The abort rejects the call that caused it.
		await bot.evict().catch(() => undefined);
		return new Response(null, { status: 204 });
	}
	return Response.json({ error: "No such route" }, { status: 404 });
}
