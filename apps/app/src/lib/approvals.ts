// The owner's side of an approval request (ADR-0015): answering it through the Worker.
import * as z from "zod/mini";

import { type ActionApproval, type AnsweredVia, answeredViaSchema } from "#/workspace-rpc.ts";

/** How the owner may answer: run it once, run it and keep a rule allowing it, or not run it. */
export type Decision = "approve" | "always" | "decline";

export const approvalSchema: z.ZodMiniType<ActionApproval> = z.object({
	id: z.string(),
	bot: z.string(),
	task: z.string(),
	turn: z.optional(z.string()),
	action: z.object({ kind: z.literal("shell"), command: z.string() }),
	digest: z.string(),
	status: z.enum(["pending", "approved", "declined", "used", "expired", "withdrawn"]),
	askedAt: z.string(),
	expiresAt: z.optional(z.string()),
	answeredAt: z.optional(z.string()),
	always: z.optional(z.boolean()),
	usedAt: z.optional(z.string()),
	answeredVia: z.optional(answeredViaSchema),
});

const refusedSchema = z.object({ error: z.string(), approval: z.optional(approvalSchema) });

/** The request as the owner's answer left it, or why it wasn't taken, with the answer that was. */
export type Answered =
	| { approval: ActionApproval }
	| { refused: string; approval?: ActionApproval };

/**
 * Answers `approval` for the version the owner was shown, from `via`: the request as it now
 * stands, or why not, with the answer that came first when another did.
 */
export async function answerApproval(
	workspaceId: string,
	approval: ActionApproval,
	decision: Decision,
	via: AnsweredVia,
): Promise<Answered> {
	const response = await fetch(`/api/workspaces/${workspaceId}/approvals/${approval.id}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ decision, digest: approval.digest, via }),
	}).catch(() => null);
	if (!response?.ok) {
		const answer = refusedSchema.safeParse(await response?.json().catch(() => null)).data;
		const refused = answer?.error ?? "Ditto couldn’t be reached";
		return answer?.approval ? { refused, approval: answer.approval } : { refused };
	}
	const answered = approvalSchema.safeParse(await response.json().catch(() => null)).data;
	return { approval: answered ?? approval };
}
