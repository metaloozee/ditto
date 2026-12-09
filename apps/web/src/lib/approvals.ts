// The owner's side of an approval request (ADR-0015): answering it through the Worker.
import * as z from "zod/mini";

import type { ActionApproval } from "#/workspace-rpc.ts";

import { refusalSchema } from "./model-access-api.ts";

/** How the owner may answer: run it once, run it and keep a rule allowing it, or not run it. */
export type Decision = "approve" | "always" | "decline";

export const approvalSchema: z.ZodMiniType<ActionApproval> = z.object({
	id: z.string(),
	bot: z.string(),
	task: z.string(),
	action: z.discriminatedUnion("kind", [
		z.object({ kind: z.literal("shell"), command: z.string() }),
		z.object({ kind: z.literal("fill-login"), origin: z.string() }),
	]),
	digest: z.string(),
	status: z.enum(["pending", "approved", "declined", "used", "expired"]),
	askedAt: z.string(),
	expiresAt: z.optional(z.string()),
	answeredAt: z.optional(z.string()),
	always: z.optional(z.boolean()),
	usedAt: z.optional(z.string()),
});

/** Answers `approval` for the version the owner was shown: the request as it now stands, or why not. */
export async function answerApproval(
	workspaceId: string,
	approval: ActionApproval,
	decision: Decision,
): Promise<ActionApproval | string> {
	const response = await fetch(`/api/workspaces/${workspaceId}/approvals/${approval.id}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ decision, digest: approval.digest }),
	}).catch(() => null);
	if (!response?.ok) {
		const answer = refusalSchema.safeParse(await response?.json().catch(() => null));
		return answer.data?.error ?? "Ditto couldn’t be reached";
	}
	return approvalSchema.safeParse(await response.json().catch(() => null)).data ?? approval;
}
