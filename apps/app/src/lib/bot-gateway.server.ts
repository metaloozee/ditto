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
	type EditRefusal,
	type ScheduleChange,
	type ScheduleView,
	type Untrusted,
} from "../bot-rpc.ts";
import type { BlockedSite, Member } from "../workspace-rpc.ts";
import type { Pair } from "./model-access.ts";
import {
	NOT_A_TIME_TO_RUN,
	RUN_HAS_BEGUN,
	SCHEDULED_WORK_LENGTH,
	STOPS_RUN,
} from "./schedule-rules.ts";
import { scheduleEditSchema } from "./schedules-api.ts";
import type { HoldPoint } from "./test-stage.ts";
import type { Admitted } from "./workspace-gateway.server.ts";

const BOT = /^\/bots\/([a-z0-9-]+)(\/.*)$/;
const RESUME = /^\/turns\/([a-z0-9-]+)\/resume$/;
const STEER = /^\/queue\/([a-z0-9-]+)\/steer$/;
const FACT = /^\/memory\/([a-z0-9-]+)(\/restore|\/confirm)?$/;
const SHARE = /^\/memory\/([a-z0-9-]+)\/share$/;
const stopSchema = z.object({ turn: z.string() });
const messageSchema = z.object({
	message: z.string(),
	key: z.optional(z.unknown()),
	zone: z.optional(z.unknown()),
});
export const discardSchema = z.object({ ids: z.array(z.string()) });
const faultsSchema = z.object({
	alarms: z.optional(z.number()),
	erases: z.optional(z.number()),
	grants: z.optional(z.number()),
	logs: z.optional(z.number()),
	turns: z.optional(z.number()),
	wakes: z.optional(z.number()),
});
const pauseSchema = z.object({ ms: z.number() });
const holdSchema = z.object({ hold: z.boolean() });
const scheduleDueSchema = z.object({
	at: z.optional(z.string()),
	alarmOnly: z.optional(z.boolean()),
});
const HOLD_POINT =
	/^\/__test\/(thread-start|carry-on|grant|at-limit|finish|schedule-list|tell-wrote|tell-schedules)$/;
const SCHEDULE = /^\/schedules\/([a-z0-9-]+)(\/pause|\/resume|\/run)?$/;
const SCHEDULE_DUE = /^\/__test\/schedules\/([a-z0-9-]+)\/due$/;
const KEY_LIMIT = 64;
const ZONE_LIMIT = 64;

const QUERY_LIMIT = 500;

const REFUSED = {
	"no-model": { status: 409, error: "Connect a model in Settings first" },
	busy: { status: 409, error: "The bot is reading a pasted list. Try again once it ends." },
} as const;

const UNCHANGED_SCHEDULE = {
	over: "It has no run left to pause. Delete it to take it off the list.",
	passed: "Its time passed while it was paused. Edit it to choose a later one.",
	going: "Its last run isn’t over yet, so no other one started.",
} as const;

const UNSAVED_EDIT: Record<EditRefusal, string> = {
	...NOT_A_TIME_TO_RUN,
	words: `Say what the bot should do, in ${SCHEDULED_WORK_LENGTH.toLocaleString("en-US")} characters or fewer.`,
	zone: "Choose a time zone.",
	rule: "Choose the days and times it runs.",
	over: "Its run has already begun, so it can’t be changed.",
};

export const noSuchBot = () => Response.json({ error: "No such bot" }, { status: 404 });

function completePair(sent: unknown): Pair | undefined {
	if (typeof sent !== "object" || sent === null) return undefined;
	const { connectionId, model } = sent as Record<string, unknown>;
	if (typeof connectionId !== "string" || typeof model !== "string") return undefined;
	return connectionId && model ? { connectionId, model } : undefined;
}

export const malformed = () => Response.json({ error: "Malformed request" }, { status: 400 });

function untrusted(sent: unknown): Untrusted | undefined {
	if (typeof sent !== "object" || sent === null) return undefined;
	const { kind, host, from, app, bot } = sent as Record<string, unknown>;
	if (kind === "site" && typeof host === "string" && host) return { kind, host };
	if (kind === "email" && typeof from === "string" && from) return { kind, from };
	if (kind === "app" && typeof app === "string" && app) return { kind, app };
	if (kind === "bot" && typeof bot === "string" && bot) return { kind, bot };
	return undefined;
}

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

export async function conversationRoute(
	request: Request,
	{ accountId }: Admitted,
	bot: ReturnType<typeof env.BOT.getByName>,
	path = "",
): Promise<Response | undefined> {
	const resuming = RESUME.exec(path)?.[1];
	if (resuming && request.method === "POST") {
		const sent: unknown = await request.json().catch(() => null);
		const pair = completePair(
			typeof sent === "object" && sent !== null && "pair" in sent ? sent.pair : undefined,
		);
		if (!pair) {
			return Response.json({ error: "Choose a connection and one of its models" }, { status: 400 });
		}
		const answer: Awaited<ReturnType<BotRpc["resumeOn"]>> = await bot.resumeOn(
			accountId,
			resuming,
			pair,
		);
		if (answer === "unknown") return Response.json({ error: "No such turn" }, { status: 404 });
		if (answer === "refused") {
			return Response.json({ error: "That model can’t take this turn now" }, { status: 409 });
		}
		return new Response(null, { status: 204 });
	}
	if (request.method !== "GET") return undefined;
	if (path === "/socket") {
		if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
			return Response.json({ error: "Expected a WebSocket upgrade" }, { status: 426 });
		}
		return bot.fetch(new Request(request.url, { headers: { upgrade: "websocket" } }));
	}
	if (path !== "/history") return undefined;
	const params = new URL(request.url).searchParams;
	const [position = null, reach = null] = ["before", "reach"].map((name) => {
		const sent = params.get(name);
		return sent === null ? null : Number(sent);
	});
	if ([position, reach].some((each) => each !== null && !Number.isSafeInteger(each))) {
		return malformed();
	}
	const history: Awaited<ReturnType<BotRpc["history"]>> = await bot.history(
		position,
		reach ?? undefined,
	);
	return Response.json(history, { headers: { "cache-control": "no-store" } });
}

const zoneIn = (sent: unknown): string | undefined =>
	typeof sent === "string" ? sent.slice(0, ZONE_LIMIT) : undefined;

export function messageIn(
	sent: unknown,
): { message: string; key: string | undefined; zone: string | undefined } | undefined {
	const { message, key, zone } = messageSchema.safeParse(sent).data ?? {};
	const text = message?.trim();
	if (!message || !text || message.length > MESSAGE_LENGTH) return undefined;
	return {
		message: text,
		key: typeof key === "string" ? key.slice(0, KEY_LIMIT) : undefined,
		zone: zoneIn(zone),
	};
}

async function schedulesRoute(
	request: Request,
	{ accountId }: Admitted,
	bot: ReturnType<typeof env.BOT.getByName>,
	path = "",
): Promise<Response | undefined> {
	const { method } = request;
	if (path === "/schedules" && method === "GET") {
		const schedules: ScheduleView[] = await bot.schedules();
		return Response.json({ schedules }, { headers: { "cache-control": "no-store" } });
	}
	const [, id, action] = SCHEDULE.exec(path) ?? [];
	const isEdit = !action && method === "PUT";
	if (!id || (!isEdit && method !== (action ? "POST" : "DELETE"))) return undefined;
	const noSuchSchedule = () => Response.json({ error: "No such schedule" }, { status: 404 });
	if (isEdit) {
		const sent = scheduleEditSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		const edited: Awaited<ReturnType<BotRpc["editSchedule"]>> = await bot.editSchedule(
			accountId,
			id,
			sent.data,
		);
		if (!edited) return noSuchSchedule();
		return "refused" in edited
			? Response.json({ error: UNSAVED_EDIT[edited.refused] }, { status: 409 })
			: Response.json(edited.changed);
	}
	if (!action) {
		const stopsRun = new URL(request.url).searchParams.has(STOPS_RUN);
		const answer: Awaited<ReturnType<BotRpc["deleteSchedule"]>> = await bot.deleteSchedule(id, {
			stopsRun,
		});
		if (!answer) return noSuchSchedule();
		return answer === "deleted"
			? new Response(null, { status: 204 })
			: Response.json({ error: RUN_HAS_BEGUN }, { status: 409 });
	}
	const answer: ScheduleChange<keyof typeof UNCHANGED_SCHEDULE> | null =
		action === "/pause"
			? await bot.pauseSchedule(id)
			: action === "/run"
				? await bot.runSchedule(accountId, id)
				: await bot.resumeSchedule(accountId, id);
	if (!answer) return noSuchSchedule();
	return "refused" in answer
		? Response.json({ error: UNCHANGED_SCHEDULE[answer.refused] }, { status: 409 })
		: Response.json(answer.changed);
}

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
		const said = messageIn(sent);
		if (!said) return malformed();
		const steer =
			typeof sent === "object" && sent !== null && "steer" in sent && sent.steer === true;
		const takes =
			typeof sent === "object" && sent !== null && "takes" in sent && Array.isArray(sent.takes)
				? sent.takes.filter((each): each is string => typeof each === "string")
				: undefined;
		const started: Awaited<ReturnType<BotRpc["send"]>> = await bot.send(
			admitted.accountId,
			said.message,
			said.key,
			steer,
			takes,
			said.zone,
		);
		if ("refused" in started) {
			const { status, error } = REFUSED[started.refused];
			return Response.json({ error }, { status });
		}
		if ("queued" in started) return Response.json({ queued: started.queued }, { status: 202 });
		return new Response(started.stream, {
			headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
		});
	}
	const toConversation = await conversationRoute(request, admitted, bot, path);
	if (toConversation) return toConversation;
	const toSchedules = await schedulesRoute(request, admitted, bot, path);
	if (toSchedules) return toSchedules;
	if (path === "/turns" && method === "GET") {
		const ids = new URL(request.url).searchParams.get("ids")?.split(",").filter(Boolean) ?? [];
		const pending: Awaited<ReturnType<BotRpc["pending"]>> = await bot.pending(ids);
		return Response.json(pending, { headers: { "cache-control": "no-store" } });
	}
	if (path === "/site-requests" && method === "GET") {
		const requests: BlockedSite[] = await admitted.workspace.siteRequests(botId);
		return Response.json({ requests }, { headers: { "cache-control": "no-store" } });
	}
	if (path === "/search" && method === "GET") {
		const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
		if (!query || query.length > QUERY_LIMIT) {
			return Response.json({ error: "Malformed request" }, { status: 400 });
		}
		const found: Awaited<ReturnType<BotRpc["search"]>> = await bot.search(query);
		return Response.json(found, { headers: { "cache-control": "no-store" } });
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
	if (env.TEST_HOOKS === "on" && path === "/__test/schedules" && method === "GET") {
		return Response.json(await bot.schedulesKept());
	}
	const due = SCHEDULE_DUE.exec(path ?? "")?.[1];
	if (env.TEST_HOOKS === "on" && due && method === "POST") {
		const sent = scheduleDueSchema.safeParse(await request.json().catch(() => ({})));
		if (!sent.success) return malformed();
		const made: boolean = await bot.makeScheduleDue(admitted.accountId, due, sent.data);
		return new Response(null, { status: made ? 204 : 404 });
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/fail-next" && method === "PUT") {
		const sent = faultsSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		await bot.failNext(sent.data);
		return new Response(null, { status: 204 });
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/pause-erase" && method === "PUT") {
		const sent = pauseSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		await bot.pauseErase(sent.data.ms);
		return new Response(null, { status: 204 });
	}
	const holdPoint = HOLD_POINT.exec(path)?.[1] as HoldPoint | undefined;
	if (env.TEST_HOOKS === "on" && holdPoint && method === "GET") {
		const waiting: boolean = await bot.holdAt(holdPoint);
		return Response.json({ waiting });
	}
	if (env.TEST_HOOKS === "on" && holdPoint && method === "PUT") {
		const sent = holdSchema.safeParse(await request.json().catch(() => null));
		if (!sent.success) return malformed();
		await bot.holdAt(holdPoint, sent.data.hold);
		return new Response(null, { status: 204 });
	}
	if (env.TEST_HOOKS === "on" && path === "/__test/evict" && method === "POST") {
		await bot.evict().catch(() => undefined);
		return new Response(null, { status: 204 });
	}
	return Response.json({ error: "No such route" }, { status: 404 });
}
