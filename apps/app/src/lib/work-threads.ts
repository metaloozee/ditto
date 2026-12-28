import type { TurnPublication } from "#/bot-rpc.ts";
import type { DelegatedTask, TaskWait } from "#/workspace-rpc.ts";

import type { ShownApp } from "./apps.ts";

export interface WorkThreadResult {
	text: string;
	files: readonly (TurnPublication & { deleted?: boolean })[];
	appsRead: readonly ShownApp[];
}

export interface WorkThread extends Pick<DelegatedTask, "id" | "title" | "state"> {
	waitsFor?: TaskWait | { kind: "computer" };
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
		case "uncertain":
		case "reconnect":
			return "needs-you";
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
