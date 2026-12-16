// The live Desk for the home page: every bot's approval requests from the Workspace's feed,
// kept in the page's one record of approvals, so the Desk and each conversation's card settle
// together.
import { type ReactNode, useEffect, useState } from "react";

import { sentAt } from "#/components/conversation-history.tsx";
import { type DeskDecision, type DeskRequest, Desk } from "#/components/desk.tsx";
import type { DeskLink } from "#/components/workspace.tsx";
import { answerApproval, type Decision } from "#/lib/approvals.ts";
import { followDesk } from "#/lib/desk.ts";
import type { ActionApproval } from "#/workspace-rpc.ts";

/** How often the Desk's waiting times move on. */
const TICK_MS = 30_000;

const DECIDED: Record<Decision, string> = {
	approve: "Allowed once",
	always: "Always allowed",
	decline: "Denied",
};

/** What was decided, as the request's card says it. */
function labelOf({ status, always }: ActionApproval) {
	if (status === "declined") return "Denied";
	if (status === "expired") return "Expired";
	if (status === "withdrawn") return "Withdrawn";
	return always ? "Always allowed" : "Allowed once";
}

const minutes = (from: string, to: number) =>
	Math.max(0, Math.floor((to - Date.parse(from)) / 60_000));

export function useDesk({
	workspaceId,
	approvals,
	keepApprovals,
	bot,
	onOpenConversation,
}: {
	workspaceId: string;
	/** The page's approvals by ID, which the conversations' cards show too. */
	approvals: Record<string, ActionApproval>;
	keepApprovals: (...kept: ActionApproval[]) => void;
	/** A bot's name and face, by its ID. */
	bot: (id: string) => { name: string; face: ReactNode };
	/** Opens the conversation of the bot with this name. */
	onOpenConversation: (name: string) => void;
}): { link: DeskLink; main: ReactNode; close: () => void } {
	const [open, setOpen] = useState(false);
	// The requests the feed lists, in its order, with what each is for.
	const [listed, setListed] = useState<readonly { id: string; title: string }[]>([]);
	// What the owner pressed on the Desk, by request, when another answer came first.
	const [lost, setLost] = useState<Record<string, string>>({});
	const [now, setNow] = useState(() => Date.now());

	useEffect(
		() =>
			followDesk(workspaceId, (requests) => {
				keepApprovals(...requests.map(({ approval }) => approval));
				setListed(requests.map(({ approval, title }) => ({ id: approval.id, title })));
			}),
		[workspaceId, keepApprovals],
	);
	useEffect(() => {
		if (!open) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), TICK_MS);
		return () => clearInterval(timer);
	}, [open]);

	const requests = listed.flatMap(({ id, title }): DeskRequest[] => {
		const approval = approvals[id];
		if (!approval) return [];
		const pending = approval.status === "pending";
		const at = approval.answeredAt ?? approval.usedAt ?? approval.askedAt;
		return [
			{
				id,
				bot: bot(approval.bot),
				task: title,
				waited: minutes(approval.askedAt, pending ? now : Date.parse(at)),
				kind: "approval",
				approval,
				...(pending
					? {}
					: {
							answered: {
								label: labelOf(approval),
								where: approval.answeredVia ?? "conversation",
								at: sentAt(at).time,
								...(lost[id] ? { lost: lost[id] } : {}),
							},
						}),
			},
		];
	});

	const answer = async (id: string, decision: DeskDecision) => {
		const approval = approvals[id];
		if (!approval || decision.kind !== "approval") return "This request can’t be answered here";
		const answered = await answerApproval(workspaceId, approval, decision.decision, "desk");
		if (answered.approval) keepApprovals(answered.approval);
		if (!("refused" in answered)) return undefined;
		// Another answer came first: the card settles on it, and the Desk says so.
		if (answered.approval && answered.approval.status !== "pending") {
			setLost((all) => ({ ...all, [id]: DECIDED[decision.decision] }));
			return undefined;
		}
		return answered.refused;
	};

	return {
		link: {
			pending: requests.filter((request) => !request.answered).length,
			open,
			onOpen: () => setOpen(true),
		},
		main: open ? (
			<Desk
				requests={requests}
				onAnswer={answer}
				onReadList={async () => "There is no list to read here."}
				onOpenConversation={(name) => {
					setOpen(false);
					onOpenConversation(name);
				}}
			/>
		) : undefined,
		close: () => setOpen(false),
	};
}
