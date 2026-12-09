// The browser's side of the owner's action rules (ADR-0015): reading them, adding one and
// removing one. Every rule is the owner's own; the reviewer never makes one.
import * as z from "zod/mini";

import type { ActionRule } from "#/workspace-rpc.ts";

import { fetchParsed } from "./fetch-parsed.ts";

const rulesPath = (workspaceId: string) => `/api/workspaces/${workspaceId}/rules`;

const ruleSchema: z.ZodMiniType<ActionRule> = z.object({
	id: z.string(),
	effect: z.enum(["ask", "allow", "deny"]),
	kind: z.enum(["shell", "fill-login"]),
	pattern: z.string(),
	createdAt: z.string(),
});

/** The owner's rules; null when they couldn't be read. */
export async function actionRules(workspaceId: string): Promise<ActionRule[] | null> {
	const listed = await fetchParsed(
		rulesPath(workspaceId),
		{ cache: "no-store" },
		z.object({ rules: z.array(ruleSchema) }),
	);
	return listed?.rules ?? null;
}

/** Adds a rule. Answers why it wasn't added, or nothing once it was. */
export async function addActionRule(
	workspaceId: string,
	rule: Pick<ActionRule, "effect" | "kind" | "pattern">,
): Promise<string | void> {
	const response = await fetch(rulesPath(workspaceId), {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(rule),
	}).catch(() => null);
	if (response?.ok) return;
	if (response?.status === 409) return "You have as many rules as Ditto keeps. Remove one first.";
	if (response?.status === 400) return "Enter the command the rule is for.";
	return "The rule wasn’t added. Try again.";
}

/** Removes rule `id`. Answers why it wasn't removed, or nothing once it was. */
export async function removeActionRule(workspaceId: string, id: string): Promise<string | void> {
	const response = await fetch(`${rulesPath(workspaceId)}/${id}`, { method: "DELETE" }).catch(
		() => null,
	);
	if (response?.ok || response?.status === 404) return;
	return "The rule is still there. Try again.";
}
