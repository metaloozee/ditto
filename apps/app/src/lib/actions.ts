import * as z from "zod/mini";

import type {
	ActionKind,
	ActionOf,
	AnsweredAction,
	GatedAction,
	RuleTarget,
	ShellAction,
} from "#/workspace-rpc.ts";

const ACTIONS: { [K in ActionKind]: z.ZodMiniType<ActionOf<K>> } = {
	shell: z.object({ kind: z.literal("shell"), command: z.string() }),
};

const RULE_TARGETS: { [K in ActionKind]: z.ZodMiniType<RuleTarget<K>> } = {
	shell: z.object({ kind: z.literal("shell"), pattern: z.string() }),
};

export const gatedActionSchema: z.ZodMiniType<GatedAction> = z.union(Object.values(ACTIONS));
export const ruleTargetSchema: z.ZodMiniType<RuleTarget> = z.union(Object.values(RULE_TARGETS));

export const isActionKind = (kind: unknown): kind is ActionKind =>
	typeof kind === "string" && Object.hasOwn(ACTIONS, kind);

export function unhandledKind(action: never): never {
	throw new Error(`Nothing handles this kind of action: ${JSON.stringify(action)}`);
}

export function actionText(action: GatedAction): string {
	switch (action.kind) {
		case "shell":
			return action.command;
	}
}

export function sameAction(a: GatedAction, b: GatedAction): boolean {
	switch (a.kind) {
		case "shell":
			return b.kind === a.kind && b.command === a.command;
	}
}

type AnsweredBeforeKinds = Omit<AnsweredAction & ShellAction, "kind">;
export type StoredAnswer = AnsweredAction | AnsweredBeforeKinds;

export const readAnswer = (stored: StoredAnswer): AnsweredAction =>
	"kind" in stored ? stored : { ...stored, kind: "shell" };
