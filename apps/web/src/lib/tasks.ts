// A delegated task as the conversation shows it (ADR-0008), from how the Workspace keeps it.
import * as z from "zod/mini";

import type { TurnPublication } from "#/bot-rpc.ts";
import {
	type ActionApproval,
	type AnsweredVia,
	answeredViaSchema,
	type TaskAction,
	type TaskState,
	type TaskView,
	type TaskWait,
	type UncertainAnswer,
	waitsOnOwner,
} from "#/workspace-rpc.ts";

import { approvalSchema } from "./approvals.ts";
import { refusalSchema } from "./model-access-api.ts";
import { publicationSchema } from "./turn.ts";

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
	/** Set while its own task waits for this answer, whichever task the pill speaks for. */
	awaited?: true;
}

export interface Task {
	id: string;
	title: string;
	bot: string;
	/** Whose task it is, while `bot` names one under it that needs the owner. */
	lead?: string;
	/** Who checks its result, when that isn't Ditto. */
	checker?: string;
	phase: Phase;
	/** What is going on, or what is missing, in one sentence. */
	note?: string;
	/** What the owner can do about a failure. */
	next?: string;
	/** Every task under this one, however deep, in order. */
	subtasks?: readonly Pick<Task, "id" | "title" | "bot" | "checker" | "phase">[];
	/** One the owner has deleted since keeps its place. */
	files?: (TurnPublication & { deleted?: boolean })[];
	action?: UncertainAction;
	/** Effects outside Ditto that are known to have happened. */
	confirmed?: readonly string[];
	/** Effects nobody could confirm. */
	unknown?: readonly string[];
}

export type { UncertainAnswer };

export interface TaskHandlers {
	/** Cancels the task and its unfinished subtasks; resolves to why it wasn't, or undefined. */
	onCancel: (id: string) => Promise<string | undefined>;
	/** Settles an uncertain action; resolves to why it wasn't, or undefined. */
	onAnswer: (id: string, answer: UncertainAnswer) => Promise<string | undefined>;
}

export type Tone = "quiet" | "live" | "you" | "bad" | "done" | "stopped";

/** Who is doing what, in one line. Only a verified result reads as finished. */
export function progress({
	phase,
	bot,
	checker = "Ditto",
}: Pick<Task, "phase" | "bot" | "checker">): {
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
			return { line: `${checker} is checking the result`, tone: "live" };
		case "returned":
			return { line: `${checker} sent it back to ${bot}`, tone: "live" };
		case "verified":
			return { line: `Done, checked by ${checker}`, tone: "done" };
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

const stateSchema: z.ZodMiniType<TaskState> = z.enum([
	"pending",
	"assigned",
	"running",
	"waiting",
	"stalled",
	"completed",
	"failed",
	"cancelled",
]);

const waitSchema: z.ZodMiniType<TaskWait> = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("approval"), id: z.string() }),
	z.object({ kind: z.literal("uncertain"), id: z.string() }),
	z.object({ kind: z.literal("site"), host: z.string() }),
	z.object({ kind: z.literal("subtasks") }),
	z.object({
		kind: z.literal("check"),
		checking: z.optional(z.literal(true)),
		overdue: z.optional(z.literal(true)),
	}),
	z.object({ kind: z.literal("return") }),
]);

const standing = {
	id: z.string(),
	title: z.string(),
	bot: z.object({ id: z.string(), name: z.string() }),
	state: stateSchema,
	waitsFor: z.optional(waitSchema),
};

const actionSchema: z.ZodMiniType<TaskAction> = z.object({
	id: z.string(),
	task: z.string(),
	command: z.string(),
	outcome: z.enum(["confirmed", "stopped", "unknown"]),
	sentAt: z.string(),
	started: z.boolean(),
	exit: z.optional(z.nullable(z.number())),
	lostAt: z.optional(z.string()),
	answer: z.optional(z.enum(["once", "declined"])),
	answeredAt: z.optional(z.string()),
	answeredVia: z.optional(answeredViaSchema),
});

export const taskViewSchema: z.ZodMiniType<TaskView> = z.object({
	...standing,
	subtasks: z.array(
		z.object({ ...standing, requester: z.object({ id: z.string(), name: z.string() }) }),
	),
	files: z.array(publicationSchema),
	missing: z.optional(z.array(z.string())),
	notices: z.array(
		z.object({
			id: z.string(),
			at: z.string(),
			state: stateSchema,
			waitsFor: z.optional(waitSchema),
			files: z.optional(z.array(publicationSchema)),
			missing: z.optional(z.array(z.string())),
		}),
	),
	approvals: z.array(approvalSchema),
	actions: z.array(actionSchema),
});

type Standing = Pick<TaskView, "id" | "title" | "bot" | "state" | "waitsFor" | "missing">;

/** The phase a task's state shows as. The one place the Workspace's words meet the page's. */
function phaseOf({ state, waitsFor }: Pick<Standing, "state" | "waitsFor">): Phase {
	if (state === "completed") return "verified";
	if (state !== "waiting") return state;
	if (waitsFor?.kind === "check") return waitsFor.checking ? "verifying" : "proposed";
	if (waitsFor?.kind === "return") return "returned";
	if (!waitsOnOwner(waitsFor)) return "waiting";
	// A site request asks the owner's OK, like an approval.
	return waitsFor.kind === "uncertain" ? "uncertain" : "approval";
}

/** What there is to say about where a task stands, beyond its state line. */
function noteOf({ bot, state, waitsFor, missing }: Standing): string | undefined {
	const lacking = missing?.join(" ");
	if (lacking && state === "failed") return `The result still lacks something. ${lacking}`;
	if (lacking && (waitsFor?.kind === "return" || state === "running")) return lacking;
	if (state === "stalled") return `${bot.name} stopped without sending a result.`;
	if (state === "failed") return `${bot.name} stopped without a result each time it tried.`;
	if (waitsFor?.kind === "check" && waitsFor.checking)
		return "Ditto is checking it against what you asked for.";
	if (waitsFor?.kind === "check" && waitsFor.overdue) return "Ditto didn’t get to checking it.";
	if (waitsFor?.kind === "check") return "Ditto hasn’t checked the result yet.";
	if (waitsFor?.kind === "subtasks")
		return `${bot.name} handed part of it on and is waiting for that.`;
	return undefined;
}

/** What the owner can do about where a task stands, when it is theirs to do. */
function nextOf({ bot, state, waitsFor }: Standing): string | undefined {
	if (state === "failed") return "Ask Ditto to try another way.";
	if (waitsFor?.kind === "check" && waitsFor.overdue) return "Ask Ditto to check it again.";
	if (waitsFor?.kind === "site") return `Answer in ${bot.name}’s conversation.`;
	return undefined;
}

const shown = (task: Standing | TaskView["subtasks"][number]) => ({
	id: task.id,
	title: task.title,
	bot: task.bot.name,
	...("requester" in task ? { checker: task.requester.name } : {}),
	phase: phaseOf(task),
});

const timeOf = (at: string) =>
	new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** Uncertain `action` of a task of `view`, as it stands: unanswered when its task ended, it expired. */
export function uncertainOf(view: TaskView, action: TaskAction): UncertainAction {
	const task = [view, ...view.subtasks].find(({ id }) => id === action.task);
	const time = timeOf(action.sentAt);
	return {
		command: action.command,
		happened: action.started
			? `This command started at ${time}, but the computer stopped answering before it said how it went.`
			: `This command was sent at ${time}, but the computer stopped answering, so it may or may not have run.`,
		risk: "If it did go through, trying again does it twice.",
		status: action.answer ?? (task && isOver(shown(task)) ? "expired" : "waiting"),
		...(unsettledIn(view)?.id === action.id ? { awaited: true as const } : {}),
	};
}

/** The command sent again after the owner allowed `action` one more try, once it was. */
const retryOf = (view: TaskView, action: TaskAction): TaskAction | undefined => {
	const allowed = action.answer === "once" && action.answeredAt && Date.parse(action.answeredAt);
	if (!allowed) return undefined;
	return view.actions.find(
		(each) =>
			each.id !== action.id &&
			each.task === action.task &&
			each.command === action.command &&
			Date.parse(each.sentAt) >= allowed,
	);
};

const uncertainIn = (view: TaskView) =>
	view.actions.filter((action) => action.outcome === "unknown");

/** The uncertain action of `view` the owner can settle now. */
export const unsettledIn = (view: TaskView): TaskAction | undefined => {
	const waits = [view, ...view.subtasks].flatMap(({ waitsFor }) =>
		waitsFor?.kind === "uncertain" ? [waitsFor.id] : [],
	);
	return uncertainIn(view).find(({ id }) => waits.includes(id));
};

/** What the task did outside Ditto, and what it may have done, one cut short by cancelling included. */
function effectsOf(view: TaskView): Pick<Task, "confirmed" | "unknown"> {
	const said = ({ command, sentAt, exit }: TaskAction, verb: string) =>
		`${command}, ${verb} at ${timeOf(sentAt)}${exit ? ` (exit code ${exit})` : ""}`;
	const confirmed = view.actions.filter(({ outcome }) => outcome === "confirmed");
	const unknown = view.actions.filter(({ outcome }) => outcome !== "confirmed");
	return {
		...(confirmed.length ? { confirmed: confirmed.map((each) => said(each, "run")) } : {}),
		...(unknown.length
			? {
					unknown: unknown.map((each) =>
						each.outcome === "stopped"
							? `${said(each, "started")} and stopped before it finished`
							: said(each, "sent"),
					),
				}
			: {}),
	};
}

/** The task as the pill shows it now. One under it that needs the owner speaks for it. */
export function taskOf(view: TaskView): Task {
	const tree = [view, ...view.subtasks];
	const root = shown(view);
	const asking = isOver(root)
		? undefined
		: tree.find((task) => task.state === "waiting" && waitsOnOwner(task.waitsFor));
	// An approval asked for is answered first, on its own card.
	const uncertain = unsettledIn(view) ?? uncertainIn(view).at(-1);
	const note = noteOf(view);
	const next = nextOf(view);
	return {
		...root,
		...(note ? { note } : {}),
		...(next ? { next } : {}),
		...(view.files.length ? { files: view.files } : {}),
		...(asking ? { bot: asking.bot.name, lead: root.bot, phase: phaseOf(asking) } : {}),
		// Cancelled, nothing is asked any more: it is listed with the effects instead.
		...(uncertain && root.phase !== "cancelled" ? { action: uncertainOf(view, uncertain) } : {}),
		...effectsOf(view),
		...(asking?.waitsFor?.kind === "site"
			? {
					note: `${asking.bot.name} can’t reach ${asking.waitsFor.host} until you allow it.`,
					next: nextOf(asking),
				}
			: {}),
		...(view.subtasks.length ? { subtasks: view.subtasks.map(shown) } : {}),
	};
}

/**
 * What the conversation says of a task, oldest first: each notice, each approval it asked for, and
 * each action nobody could confirm, with the further try the owner allowed. `waits` while the owner
 * can still settle it.
 */
export function updatesOf(
	view: TaskView,
): { id: string; at: string; task: Task; approval?: ActionApproval; waits?: boolean }[] {
	const lost = uncertainIn(view).at(-1);
	const ended = {
		...effectsOf(view),
		...(lost
			? {
					action: uncertainOf(view, lost),
					next: "Check whether it went through before asking Ditto to try again.",
				}
			: {}),
	};
	return [
		...view.notices.map(({ id, at, files, missing, ...then }) => {
			// As the task stood then, not now.
			const task: Task = {
				...shown(view),
				phase: phaseOf(then),
				note: noteOf({ ...view, waitsFor: undefined, ...then, missing }),
				next: nextOf({ ...view, waitsFor: undefined, ...then }),
				...(files ? { files } : {}),
			};
			if (task.phase === "failed") return { id, at, task: { ...task, ...ended } };
			if (task.phase !== "cancelled") return { id, at, task };
			const kept = view.files.length ? { files: view.files } : {};
			return { id, at, task: { ...task, ...effectsOf(view), ...kept } };
		}),
		...uncertainIn(view).flatMap((action) => {
			const task = [view, ...view.subtasks].find(({ id }) => id === action.task);
			if (!task) return [];
			const told = { ...shown(task), action: uncertainOf(view, action) };
			// The answer is saved before its bot hears it: only the command sent again shows it tries.
			const retry = retryOf(view, action);
			return [
				{
					id: action.id,
					at: action.lostAt ?? action.sentAt,
					task: { ...told, phase: "uncertain" as const },
					waits: unsettledIn(view)?.id === action.id,
				},
				...(retry
					? [
							{
								id: `${action.id}:once`,
								at: retry.sentAt,
								task: { ...told, phase: "running" as const },
							},
						]
					: []),
			];
		}),
		...view.approvals.flatMap((approval) => {
			const task = [view, ...view.subtasks].find(({ id }) => id === approval.task);
			return task
				? [
						{
							id: approval.id,
							at: approval.askedAt,
							task: { ...shown(task), phase: "approval" as const },
							approval,
						},
					]
				: [];
		}),
	].sort((a, b) => a.at.localeCompare(b.at));
}

/** Cancels task `id` and everything unfinished under it: undefined once it is, or why it wasn't. */
export async function cancelTask(workspaceId: string, id: string): Promise<string | undefined> {
	const response = await fetch(`/api/workspaces/${workspaceId}/tasks/${id}/cancel`, {
		method: "POST",
	}).catch(() => null);
	if (response?.ok) return undefined;
	const refused = refusalSchema.safeParse(await response?.json().catch(() => null));
	return refused.data?.error ?? "Ditto couldn’t be reached";
}

const settledSchema = z.object({ error: z.string(), action: z.optional(actionSchema) });

/** The action as the owner's answer left it, or why it wasn't taken, with the answer that was. */
export type Settled =
	| { ok: true; action?: TaskAction }
	| { ok: false; refused: string; action?: TaskAction };

/**
 * Settles `action`, which nobody could confirm, from `via`: the action as it now stands, or why
 * not, with the answer that came first when another did.
 */
export async function answerUncertain(
	workspaceId: string,
	{ task, id }: Pick<TaskAction, "task" | "id">,
	answer: UncertainAnswer,
	via: AnsweredVia,
): Promise<Settled> {
	const response = await fetch(`/api/workspaces/${workspaceId}/tasks/${task}/actions/${id}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ answer, via }),
	}).catch(() => null);
	const sent: unknown = await response?.json().catch(() => null);
	if (response?.ok) {
		const action = z.object({ action: z.optional(actionSchema) }).safeParse(sent).data?.action;
		return action ? { ok: true, action } : { ok: true };
	}
	const refused = settledSchema.safeParse(sent).data;
	const error = refused?.error ?? "Ditto couldn’t be reached";
	return refused?.action
		? { ok: false, refused: error, action: refused.action }
		: { ok: false, refused: error };
}
