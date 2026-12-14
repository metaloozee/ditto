// A delegated task as the conversation shows it (ADR-0008). #106 draws it from sample data; the
// delegation tickets (#99–#104) connect it to the Workspace.
import type { TurnPublication } from "#/bot-rpc.ts";

export type Phase =
	| "pending"
	| "assigned"
	| "running"
	| "waiting"
	| "approval"
	| "proposed"
	| "verifying"
	| "returned"
	| "verified"
	| "stalled"
	| "failed"
	| "uncertain"
	| "cancelled";

/** An external action whose outcome nobody could confirm. */
export interface UncertainAction {
	command: string;
	happened: string;
	risk: string;
	status: "waiting" | "once" | "declined" | "expired";
}

export interface Task {
	id: string;
	title: string;
	bot: string;
	phase: Phase;
	/** What is going on, or what is missing, in one sentence. */
	note?: string;
	/** What the owner can do about a failure. */
	next?: string;
	/** Every task under this one, however deep, in order. */
	subtasks?: readonly Pick<Task, "id" | "title" | "bot" | "phase">[];
	files?: TurnPublication[];
	action?: UncertainAction;
	/** Effects outside Ditto that are known to have happened. */
	confirmed?: readonly string[];
	/** Effects nobody could confirm. */
	unknown?: readonly string[];
}

/** One further attempt, or none. Neither is a standing rule. */
export type UncertainAnswer = "once" | "declined";

export interface TaskHandlers {
	/** Cancels the task and its unfinished subtasks; resolves to why it wasn't, or undefined. */
	onCancel: (id: string) => Promise<string | undefined>;
	/** Settles an uncertain action; resolves to why it wasn't, or undefined. */
	onAnswer: (id: string, answer: UncertainAnswer) => Promise<string | undefined>;
}

export type Tone = "quiet" | "live" | "you" | "bad" | "done" | "stopped";

/** Who is doing what, in one line. Only a verified result reads as finished. */
export function progress({ phase, bot }: Pick<Task, "phase" | "bot">): {
	line: string;
	tone: Tone;
} {
	switch (phase) {
		case "pending":
			return { line: `Sending to ${bot}`, tone: "quiet" };
		case "assigned":
			return { line: `${bot} hasn’t started yet`, tone: "quiet" };
		case "running":
			return { line: `${bot} is working`, tone: "live" };
		case "waiting":
			return { line: `${bot} is waiting`, tone: "quiet" };
		case "approval":
			return { line: `${bot} needs your OK`, tone: "you" };
		case "uncertain":
			return { line: `${bot} needs your answer`, tone: "you" };
		case "proposed":
			return { line: `${bot} sent a result, not checked yet`, tone: "quiet" };
		case "verifying":
			return { line: "Ditto is checking the result", tone: "live" };
		case "returned":
			return { line: `Ditto sent it back to ${bot}`, tone: "live" };
		case "verified":
			return { line: "Done, checked by Ditto", tone: "done" };
		case "stalled":
			return { line: `${bot} has gone quiet`, tone: "bad" };
		case "failed":
			return { line: `${bot} couldn’t finish`, tone: "bad" };
		case "cancelled":
			return { line: "Cancelled", tone: "stopped" };
	}
}

export const isOver = ({ phase }: Pick<Task, "phase">) =>
	phase === "verified" || phase === "failed" || phase === "cancelled";

export const needsOwner = ({ phase }: Task) =>
	phase === "approval" || phase === "uncertain" || phase === "failed";

export const ANSWERED = {
	once: "You allowed one more try. Ditto won’t try again after that.",
	declined: "It wasn’t tried again. The first request may still have gone through.",
	expired:
		"You didn’t answer in time, so it wasn’t tried again. The first request may still have gone through.",
} as const;
