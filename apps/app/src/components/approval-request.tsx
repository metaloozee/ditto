import { Alert02Icon, Cancel01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { useState } from "react";

import { Actions, Morph, Step } from "#/components/site-request.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { ConversationBubble, ConversationContent } from "#/components/ui/conversation.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";
import type { Decision } from "#/lib/approvals.ts";
import type { ActionApproval, ActionOf, RuledKind } from "#/workspace-rpc.ts";

export type ApprovalState = Pick<ActionApproval, "bot" | "status" | "always"> & {
	action: ActionOf<RuledKind>;
};

export function settled({ status, always }: Pick<ApprovalState, "status" | "always">) {
	if (status === "declined") return { title: "Denied", detail: "It didn’t run", tone: "declined" };
	if (status === "expired") {
		return {
			title: "Expired",
			detail: "Ditto didn’t use it in time, so it didn’t run",
			tone: "declined",
		};
	}
	if (status === "withdrawn") {
		return {
			title: "Withdrawn",
			detail: "You cancelled the task, so it didn’t run",
			tone: "declined",
		};
	}
	return always
		? {
				title: "Always allowed",
				detail: "A rule allows it from now on · Ditto is carrying on",
				tone: "allowed",
			}
		: { title: "Allowed once", detail: "Ditto is carrying on", tone: "allowed" };
}

const COPY: Record<RuledKind, { asks: string; risk: string }> = {
	shell: {
		asks: "I need your OK to run a command",
		risk: "This command can affect files shared by all your bots.",
	},
};

export function ApprovalRequest({
	approval,
	task,
	onAnswer,
	bare = false,
}: {
	approval: ApprovalState;
	task: string;
	bare?: boolean;
	onAnswer: (decision: Decision) => Promise<string | undefined>;
}) {
	const [busy, setBusy] = useState<Decision | null>(null);
	const narrow = useIsMobile();
	const pending = approval.status === "pending";
	const answer = async (decision: Decision) => {
		setBusy(decision);
		const refused = await onAnswer(decision);
		setBusy(null);
		if (refused) {
			toast({
				id: "notice-approval",
				state: "error",
				message: "Nothing changed",
				description: refused,
			});
		}
	};
	const card = (
		<Card className="w-full" role="region" aria-label="Approval request">
			<CardPanel className="gap-0 py-0">
				<Morph id={pending ? "pending" : approval.status}>
					<Step
						head={pending ? <WaitingHead /> : <SettledHead approval={approval} />}
						actions={
							pending && (
								<Actions narrow={narrow}>
									<Button
										onClick={() => void answer("approve")}
										loading={busy === "approve"}
										disabled={busy !== null}
									>
										Allow once
									</Button>
									<Button
										variant="outline"
										onClick={() => void answer("always")}
										loading={busy === "always"}
										disabled={busy !== null}
									>
										Always allow
									</Button>
									<Button
										variant="ghost"
										className={cn(!narrow && "ms-auto")}
										onClick={() => void answer("decline")}
										loading={busy === "decline"}
										disabled={busy !== null}
									>
										Deny
									</Button>
								</Actions>
							)
						}
					>
						<ActionShown approval={approval} />
						{pending && (
							<p className="flex items-center gap-1.5 text-caption text-muted-foreground">
								<HugeiconsIcon icon={Alert02Icon} aria-hidden className="size-3.5 shrink-0" />
								{COPY[approval.action.kind].risk}
							</p>
						)}
					</Step>
				</Morph>
			</CardPanel>
		</Card>
	);
	if (bare) return card;
	return (
		<>
			<ConversationBubble>
				<ConversationContent>
					{COPY[approval.action.kind].asks} for “{task}”.
				</ConversationContent>
			</ConversationBubble>
			<ConversationBubble className="w-full max-w-md">{card}</ConversationBubble>
		</>
	);
}

function WaitingHead() {
	return (
		<div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
			<span className="font-medium">Approval request</span>
			<span className="flex items-center gap-1.5 text-caption text-muted-foreground">
				<span aria-hidden className="size-1.5 rounded-full bg-signal" />
				Waiting for you
			</span>
		</div>
	);
}

function SettledHead({ approval }: { approval: ApprovalState }) {
	const { title, detail, tone } = settled(approval);
	return (
		<div className="flex items-start gap-3">
			<span
				aria-hidden
				className={cn(
					"grid size-8 shrink-0 place-items-center rounded-full",
					tone === "allowed" ? "bg-success/15 text-success" : "bg-muted text-muted-foreground",
				)}
			>
				<HugeiconsIcon icon={tone === "allowed" ? Tick02Icon : Cancel01Icon} className="size-4" />
			</span>
			<div className="flex min-w-0 flex-1 flex-col gap-0.5" role="status">
				<p className="font-medium text-balance">{title}</p>
				<p className="text-caption text-pretty text-muted-foreground">{detail}</p>
			</div>
		</div>
	);
}

function ActionShown({ approval: { action, bot } }: { approval: ApprovalState }) {
	switch (action.kind) {
		case "shell":
			return (
				<div className="flex flex-col gap-1 rounded-lg bg-muted px-3 py-2">
					<code className="font-mono text-[0.8125rem] break-all whitespace-pre-wrap">
						{action.command}
					</code>
					<span className="text-caption text-muted-foreground">
						in <span className="font-mono text-[0.75rem]">/work/{bot}</span>
					</span>
				</div>
			);
	}
}
