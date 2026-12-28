import * as z from "zod/mini";

import type { TurnPublication } from "#/bot-rpc.ts";
import { type DelegatedTask, RECENT_WORK_THREADS, type WorkThreadView } from "#/workspace-rpc.ts";

import { type ShownApp, shownAppSchema } from "./apps.ts";
import type { Exchange } from "./exchanges.ts";
import { refusalSchema, UNREACHABLE } from "./model-access-api.ts";
import { type OpenedPullRequest, pullRequestSchema } from "./pushes.ts";
import { stateSchema, waitSchema } from "./tasks.ts";
import { publicationSchema } from "./turn.ts";

export const workThreadViewSchema: z.ZodMiniType<WorkThreadView> = z.object({
	id: z.string(),
	bot: z.string(),
	title: z.string(),
	state: stateSchema,
	waitsFor: z.optional(waitSchema),
	startedIn: z.string(),
	reportedIn: z.optional(z.string()),
	createdAt: z.string(),
	endedAt: z.optional(z.string()),
	placeInLine: z.optional(z.number()),
	startingAgain: z.optional(z.literal(true)),
	brief: z.optional(z.string()),
	missing: z.optional(z.array(z.string())),
	latest: z.optional(z.string()),
	filesUnsaved: z.optional(z.object({ savedAt: z.optional(z.string()) })),
	result: z.optional(
		z.object({
			text: z.string(),
			files: z.array(publicationSchema),
			appsRead: z.array(shownAppSchema),
			pullRequests: z.optional(z.array(pullRequestSchema)),
		}),
	),
});

export async function stopWorkThread(
	workspaceId: string,
	id: string,
): Promise<{ stopped: WorkThreadView } | { refused: string }> {
	const response = await fetch(`/api/workspaces/${workspaceId}/work-threads/${id}/stop`, {
		method: "POST",
	}).catch(() => null);
	const answer: unknown = await response?.json().catch(() => null);
	const stopped = response?.ok && workThreadViewSchema.safeParse(answer).data;
	if (stopped) return { stopped };
	return { refused: refusalSchema.safeParse(answer).data?.error ?? UNREACHABLE };
}

export interface WorkThreadResult {
	text: string;
	files: readonly (TurnPublication & { deleted?: boolean })[];
	appsRead: readonly ShownApp[];
	pullRequests?: readonly OpenedPullRequest[];
}

export interface WorkThread extends Pick<DelegatedTask, "id" | "title" | "state" | "waitsFor"> {
	placeInLine?: number;
	startingAgain?: true;
	filesUnsaved?: { savedAt?: string };
	minutes: number;
	latest?: string;
	failure?: string;
	result?: WorkThreadResult;
}

export type WorkThreadPhase =
	| "place"
	| "computer"
	| "working"
	| "checking"
	| "needs-you"
	| "done"
	| "failed"
	| "stopped"
	| "stalled"
	| "starting-again";

function waitingPhase(waitsFor: WorkThread["waitsFor"]): WorkThreadPhase {
	switch (waitsFor?.kind) {
		case "approval":
		case "site":
		case "reconnect":
			return "needs-you";
		case "uncertain":
			return waitsFor.checking ? "working" : "needs-you";
		case "place":
		case "computer":
			return waitsFor.kind;
		case "check":
			return "checking";
		default:
			return "working";
	}
}

export function workThreadPhase({
	state,
	waitsFor,
	startingAgain,
}: Pick<WorkThread, "state" | "waitsFor" | "startingAgain">): WorkThreadPhase {
	switch (state) {
		case "completed":
			return "done";
		case "cancelled":
			return "stopped";
		case "failed":
		case "stalled":
			return state;
		case "waiting":
			return waitingPhase(waitsFor);
		case "pending":
		case "assigned":
		case "running":
			return startingAgain ? "starting-again" : "working";
	}
}

export const isOpenThread = ({ state }: Pick<WorkThread, "state">) =>
	state !== "completed" && state !== "failed" && state !== "cancelled";

const NEEDS: Partial<Record<NonNullable<WorkThread["waitsFor"]>["kind"], string>> = {
	approval: "Needs your OK",
	site: "Needs a site",
	uncertain: "Needs your answer",
	reconnect: "Needs you to sign in",
};

function phaseWords(thread: WorkThread): string {
	const { waitsFor, placeInLine = 1 } = thread;
	switch (workThreadPhase(thread)) {
		case "place":
			return placeInLine === 1 ? "Next to start" : `${placeInLine} in line to start`;
		case "computer":
			return "Waiting for the computer";
		case "working":
			return "Working";
		case "checking":
			return "Checking the result";
		case "needs-you":
			return (waitsFor && NEEDS[waitsFor.kind]) ?? "Needs you";
		case "done":
			return "Done";
		case "failed":
			return "Couldn’t finish";
		case "stopped":
			return "Stopped";
		case "stalled":
			return "Gone quiet";
		case "starting-again":
			return "Starting again";
	}
}

export const workThreadWords = (thread: WorkThread) =>
	thread.filesUnsaved ? `${phaseWords(thread)}, some files not saved` : phaseWords(thread);

export function workThreadNote({ state, failure, filesUnsaved }: WorkThread): string | undefined {
	if (filesUnsaved) {
		const lost = filesUnsaved.savedAt
			? `Changes made after ${filesUnsaved.savedAt} may be lost.`
			: "Some changes may be lost.";
		return `The computer stopped before every file was saved. ${lost}`;
	}
	if (state === "stalled") return "You don’t need to do anything yet.";
	return state === "failed" ? failure : undefined;
}

export const isTrouble = ({ state, filesUnsaved }: WorkThread) =>
	state === "failed" || state === "stalled" || filesUnsaved !== undefined;

export const minutesInWords = (minutes: number) =>
	minutes < 60
		? `${minutes} min`
		: `${Math.floor(minutes / 60)} hr${minutes % 60 ? ` ${minutes % 60} min` : ""}`;

export function placed(
	threads: readonly WorkThreadView[],
	exchanges: readonly Pick<Exchange, "key" | "id" | "joined" | "at">[],
) {
	const recent = threads
		.filter(({ endedAt }) => endedAt)
		.sort((a, b) => (b.endedAt ?? "").localeCompare(a.endedAt ?? ""))
		.slice(0, RECENT_WORK_THREADS);
	const earlier: WorkThreadView[] = [];
	const above: WorkThreadView[] = [];
	const after = new Map<string, WorkThreadView[]>();
	for (const thread of threads) {
		if (thread.endedAt && !recent.includes(thread)) {
			earlier.push(thread);
			continue;
		}
		const isReported = thread.reportedIn !== undefined && thread.state !== "cancelled";
		const turn = isReported ? thread.reportedIn : thread.startedIn;
		const at = Date.parse((isReported && thread.endedAt) || thread.createdAt);
		const under =
			exchanges.find(({ id, joined }) => id === turn || (turn && joined?.includes(turn))) ??
			exchanges.filter((exchange) => Date.parse(exchange.at) <= at).at(-1);
		if (under) after.set(under.key, [...(after.get(under.key) ?? []), thread]);
		else above.push(thread);
	}
	return { earlier, above, after };
}

export const withViews = (all: readonly WorkThreadView[], kept: readonly WorkThreadView[]) => [
	...all.map((view) => kept.find(({ id }) => id === view.id) ?? view),
	...kept.filter(({ id }) => !all.some((view) => view.id === id)),
];
