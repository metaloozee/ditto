import * as z from "zod/mini";

import type {
	ActionKind,
	AccountAction,
	ActionOf,
	AnsweredAction,
	GatedAction,
	RuledKind,
	RuleTarget,
	ShellAction,
} from "#/workspace-rpc.ts";

import { argumentsOf, shownAppSchema, stepOf } from "./apps.ts";
import { SEND_EMAIL } from "./outgoing-mail.ts";
import { proposedPushShape } from "./pushes.ts";

const ACTIONS: { [K in ActionKind]: z.ZodMiniType<ActionOf<K>> } = {
	shell: z.object({ kind: z.literal("shell"), command: z.string() }),
	app: z.object({
		kind: z.literal("app"),
		connection: z.string(),
		app: shownAppSchema,
		who: z.optional(z.string()),
		action: z.string(),
		effect: z.enum(["change", "unmarked", "delete"]),
		args: z.string(),
		defaults: z.optional(z.string()),
		mayAddMore: z.optional(z.literal(true)),
	}),
	push: z.object({
		kind: z.literal("push"),
		connection: z.string(),
		app: shownAppSchema,
		who: z.optional(z.string()),
		...proposedPushShape,
	}),
};

const RULE_TARGETS: { [K in RuledKind]: z.ZodMiniType<RuleTarget<K>> } = {
	shell: z.object({ kind: z.literal("shell"), pattern: z.string() }),
	app: z.object({ kind: z.literal("app"), connection: z.string(), action: z.string() }),
};

export const gatedActionSchema: z.ZodMiniType<GatedAction> = z.union(Object.values(ACTIONS));
export const ruleTargetSchema: z.ZodMiniType<RuleTarget> = z.union(Object.values(RULE_TARGETS));

export const isActionKind = (kind: unknown): kind is ActionKind =>
	typeof kind === "string" && Object.hasOwn(ACTIONS, kind);

export const isRuledKind = (kind: unknown): kind is RuledKind =>
	typeof kind === "string" && Object.hasOwn(RULE_TARGETS, kind);

export const alwaysAsksAfterReading = (action: GatedAction): boolean =>
	action.kind === "app" && action.action === SEND_EMAIL;

export const mayBeAlwaysAllowed = (action: GatedAction): action is ActionOf<RuledKind> =>
	action.kind === "shell" || (action.kind === "app" && action.effect === "change");

export const isInAccount = (action: GatedAction): action is AccountAction =>
	action.kind === "app" || action.kind === "push";

export function unhandledKind(action: never): never {
	throw new Error(`Nothing handles this kind of action: ${JSON.stringify(action)}`);
}

export function actionText(action: GatedAction): string {
	switch (action.kind) {
		case "shell":
			return action.command;
		case "app":
			return `${action.app.name}: ${stepOf({ action: action.action, args: argumentsOf(action.args) })}`;
		case "push":
			return `Push ${action.branch} to ${action.repository} and open “${action.title}”`;
	}
}

function sortedKeys(_: string, value: unknown): unknown {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
	return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)));
}

export const sameArguments = (a: Record<string, unknown>, b: Record<string, unknown>): boolean =>
	JSON.stringify(a, sortedKeys) === JSON.stringify(b, sortedKeys);

export function identityOf(action: GatedAction): string {
	if (action.kind === "shell") return JSON.stringify(action);
	if (action.kind === "push") {
		const { app: _, who: __, ...push } = action;
		return JSON.stringify(push, sortedKeys);
	}
	const { kind, connection, action: slug, effect, mayAddMore } = action;
	const args = argumentsOf(action.args);
	const defaults = action.defaults && argumentsOf(action.defaults);
	return JSON.stringify({ kind, connection, slug, effect, args, defaults, mayAddMore }, sortedKeys);
}

export function sameAction(a: GatedAction, b: GatedAction): boolean {
	switch (a.kind) {
		case "shell":
			return b.kind === a.kind && b.command === a.command;
		case "app":
		case "push":
			return b.kind === a.kind && identityOf(a) === identityOf(b);
	}
}

type AnsweredBeforeKinds = Omit<AnsweredAction & ShellAction, "kind">;
export type StoredAnswer = AnsweredAction | AnsweredBeforeKinds;

export const readAnswer = (stored: StoredAnswer): AnsweredAction =>
	"kind" in stored ? stored : { ...stored, kind: "shell" };
