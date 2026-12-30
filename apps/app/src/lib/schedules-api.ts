import * as z from "zod/mini";

import {
	type LastRun,
	type RepeatingRule,
	type ScheduleEdit,
	type SchedulePause,
	type ScheduleTime,
	type ScheduleView,
	WEEKDAYS,
} from "#/bot-rpc.ts";
import type { TeamSchedules } from "#/workspace-rpc.ts";

import { memberSchema } from "./bots.ts";
import { fetchParsed } from "./fetch-parsed.ts";
import { refusalSchema, UNREACHABLE } from "./model-access-api.ts";
import { STOPS_RUN } from "./schedule-rules.ts";

const times = z.array(z.string());

const ruleSchema: z.ZodMiniType<RepeatingRule> = z.union([
	z.object({ every: z.literal("day"), times }),
	z.object({ every: z.literal("week"), weekdays: z.array(z.enum(WEEKDAYS)), times }),
	z.object({ every: z.literal("month"), monthDays: z.array(z.number()), times }),
]);

const lastRunSchema: z.ZodMiniType<LastRun> = z.object({
	turn: z.string(),
	due: z.string(),
	startedNow: z.optional(z.literal(true)),
	outcome: z.optional(z.enum(["completed", "failed", "stopped"])),
	problem: z.optional(z.string()),
	skipped: z.optional(
		z.object({
			due: z.string(),
			because: z.enum(["queued", "running", "owner", "model", "handed-on"]),
			times: z.number(),
		}),
	),
});

const pauseSchema: z.ZodMiniType<SchedulePause> = z.union([
	z.object({ by: z.literal("owner"), at: z.string() }),
	z.object({ by: z.literal("failures"), at: z.string(), problem: z.optional(z.string()) }),
]);

const timeSchema: z.ZodMiniType<ScheduleTime> = z.union([
	z.object({ kind: z.literal("once"), at: z.string() }),
	z.object({ kind: z.literal("repeats"), rule: ruleSchema }),
]);

export const scheduleEditSchema: z.ZodMiniType<ScheduleEdit> = z.object({
	what: z.string(),
	zone: z.string(),
	when: timeSchema,
});

const viewFields = {
	id: z.string(),
	what: z.string(),
	asked: z.string(),
	zone: z.string(),
	when: timeSchema,
	rule: z.optional(z.string()),
	next: z.nullable(z.string()),
	lastPlanned: z.optional(z.string()),
	last: z.optional(lastRunSchema),
	going: z.boolean(),
	waits: z.optional(z.literal(true)),
	paused: z.optional(pauseSchema),
	createdAt: z.string(),
};

export const scheduleSchema: z.ZodMiniType<ScheduleView> = z.object(viewFields);

export const schedulesSchema = z.object({ schedules: z.array(scheduleSchema) });

export const teamSchedulesSchema: z.ZodMiniType<TeamSchedules> = z.object({
	schedules: z.array(z.object({ ...viewFields, bot: memberSchema })),
	missing: z.array(memberSchema),
});

const botSchedulesPath = (workspaceId: string, botId: string) =>
	`/api/workspaces/${workspaceId}/bots/${botId}/schedules`;

export async function readSchedules(
	workspaceId: string,
	botId: string,
): Promise<ScheduleView[] | null> {
	const path = botSchedulesPath(workspaceId, botId);
	return (await fetchParsed(path, { cache: "no-store" }, schedulesSchema))?.schedules ?? null;
}

export const readAllSchedules = (workspaceId: string): Promise<TeamSchedules | null> =>
	fetchParsed(
		`/api/workspaces/${workspaceId}/schedules`,
		{ cache: "no-store" },
		teamSchedulesSchema,
	);

async function changeSchedule(
	path: string,
	init: RequestInit = { method: "POST" },
): Promise<{ changed: ScheduleView } | { refused: string }> {
	const response = await fetch(path, init).catch(() => null);
	const answer: unknown = await response?.json().catch(() => null);
	const changed = response?.ok && scheduleSchema.safeParse(answer).data;
	if (changed) return { changed };
	return { refused: refusalSchema.safeParse(answer).data?.error ?? UNREACHABLE };
}

export const pauseSchedule = (workspaceId: string, botId: string, id: string) =>
	changeSchedule(`${botSchedulesPath(workspaceId, botId)}/${id}/pause`);

export const resumeSchedule = (workspaceId: string, botId: string, id: string) =>
	changeSchedule(`${botSchedulesPath(workspaceId, botId)}/${id}/resume`);

export const runSchedule = (workspaceId: string, botId: string, id: string) =>
	changeSchedule(`${botSchedulesPath(workspaceId, botId)}/${id}/run`);

export const editSchedule = (workspaceId: string, botId: string, id: string, edit: ScheduleEdit) =>
	changeSchedule(`${botSchedulesPath(workspaceId, botId)}/${id}`, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(edit),
	});

export async function deleteSchedule(
	workspaceId: string,
	botId: string,
	id: string,
	stopsRun: boolean,
): Promise<"deleted" | { refused: string }> {
	const path = `${botSchedulesPath(workspaceId, botId)}/${id}${stopsRun ? `?${STOPS_RUN}` : ""}`;
	const response = await fetch(path, { method: "DELETE" }).catch(() => null);
	if (response?.ok || response?.status === 404) return "deleted";
	const answer: unknown = await response?.json().catch(() => null);
	return { refused: refusalSchema.safeParse(answer).data?.error ?? UNREACHABLE };
}
