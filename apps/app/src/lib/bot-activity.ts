import * as z from "zod/mini";

import type { BotActivity } from "#/workspace-rpc.ts";

export const activitySchema: z.ZodMiniType<BotActivity> = z.object({
	turn: z.string(),
	status: z.enum(["running", "completed", "stopped", "failed", "interrupted", "paused"]),
	at: z.string(),
	subject: z.string(),
	seen: z.optional(z.literal(true)),
});

export type BotState = "waiting" | "failed" | "working" | "paused";

export interface ShownActivity {
	state?: BotState;
	about?: string;
}

const MOST_URGENT_FIRST: readonly BotState[] = ["waiting", "failed", "working", "paused"];

export const mostUrgent = (states: readonly (BotState | undefined)[]) =>
	MOST_URGENT_FIRST.find((state) => states.includes(state));

function stateOf({ status, seen }: BotActivity): BotState | undefined {
	if (status === "running") return "working";
	if (status === "paused" || status === "interrupted") return "paused";
	return status === "failed" && !seen ? "failed" : undefined;
}

export const isUnseen = (activity: BotActivity | undefined): activity is BotActivity =>
	activity !== undefined && stateOf(activity) === "failed";

export function shownActivity(
	activity: Readonly<Record<string, BotActivity>>,
	waiting: readonly string[],
	{ open, unread = [] }: { open?: string; unread?: readonly string[] } = {},
): Record<string, ShownActivity> {
	const shown: Record<string, ShownActivity> = {};
	for (const [bot, latest] of Object.entries(activity)) {
		const state = bot === open && isUnseen(latest) ? undefined : stateOf(latest);
		if (!state && !unread.includes(bot)) continue;
		shown[bot] = { ...(state && { state }), about: latest.subject };
	}
	for (const bot of waiting) shown[bot] = { ...shown[bot], state: "waiting" };
	return shown;
}

export function isNewsAfter(was: BotActivity, told: BotActivity): boolean {
	if (told.turn === was.turn) return told.status !== was.status;
	const isOldTurnEdited = told.at < was.at;
	const isOldTurnEndedMeanwhile = was.status === "running" && told.status !== "running";
	return !isOldTurnEdited && !isOldTurnEndedMeanwhile;
}

export async function markSeen(
	workspaceId: string,
	bot: string,
	turn: string,
): Promise<true | null> {
	const response = await fetch(`/api/workspaces/${workspaceId}/bots/${bot}/turns/${turn}/seen`, {
		method: "POST",
	}).catch(() => null);
	return response && (response.ok || response.status === 409) ? true : null;
}

export async function markRead(workspaceId: string, bot: string, position: number): Promise<void> {
	await fetch(`/api/workspaces/${workspaceId}/bots/${bot}/read`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ position }),
	}).catch(() => null);
}
