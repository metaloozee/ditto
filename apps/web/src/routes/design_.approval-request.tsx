import { createFileRoute, Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useState } from "react";

import { previewAccount } from "#/components/account.tsx";
import { type ApprovalState, ApprovalRequest } from "#/components/approval-request.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { WorkspaceView } from "#/components/workspace.tsx";
import type { Workspace } from "#/lib/workspace.ts";

const STATES = ["waiting", "fill", "allowed", "always", "denied", "expired"] as const;
type State = (typeof STATES)[number];

const TASK = "Clear out the old build and run the tests";
const SHELL: ApprovalState = {
	bot: "bot-preview",
	action: { kind: "shell", command: "rm -rf build dist && npm test" },
	status: "pending",
};

const STARTING: Record<State, ApprovalState> = {
	waiting: SHELL,
	fill: {
		...SHELL,
		action: { kind: "fill-login", origin: "https://accounts.example.com" },
	},
	allowed: { ...SHELL, status: "used" },
	always: { ...SHELL, status: "used", always: true },
	denied: { ...SHELL, status: "declined" },
	expired: { ...SHELL, status: "expired" },
};

const workspace: Workspace = {
	workspaceId: "ws-preview",
	chiefOfStaff: { id: "bot-preview", name: "Ditto" },
	computer: "running",
};
const noop = () => {};

export const Route = createFileRoute("/design_/approval-request")({
	head: () => ({ meta: [{ title: "Approval request prototype · Ditto" }] }),
	validateSearch: (search): { state: State } => ({
		state: STATES.find((state) => state === search.state) ?? "waiting",
	}),
	component: ApprovalRequestDesigns,
});

/** The prompt Ditto posts when an action needs the owner's approval, inside the real workspace. */
function ApprovalRequestDesigns() {
	const { state } = Route.useSearch();
	const [panelOpen, setPanelOpen] = useState(false);
	return (
		<>
			<nav
				aria-label="Approval request states"
				className="fixed end-3 bottom-3 z-40 flex flex-wrap items-center gap-1 rounded-xl bg-popover p-1 shadow-md ring-1 ring-foreground/10"
			>
				<span className="w-10 ps-1.5 text-caption text-muted-foreground">State</span>
				{STATES.map((name) => (
					<Link
						key={name}
						to="/design/approval-request"
						search={{ state: name }}
						className={cn(
							"rounded-lg px-2.5 py-1 text-caption text-muted-foreground",
							name === state && "bg-muted text-foreground",
						)}
						aria-current={name === state ? "page" : undefined}
					>
						{name}
					</Link>
				))}
			</nav>
			<WorkspaceView
				key={state}
				account={previewAccount}
				workspace={workspace}
				sidebarPinned
				panelOpen={panelOpen}
				onPanelOpenChange={setPanelOpen}
				onSignOut={noop}
				messages={
					<MessageScrollerItem messageId="approval-request">
						<Conversation>
							<ConversationBubble variant="sent">
								<ConversationContent>{TASK}</ConversationContent>
							</ConversationBubble>
							<ConversationBubble>
								<ConversationContent>On it.</ConversationContent>
							</ConversationBubble>
							<Preview state={state} />
						</Conversation>
					</MessageScrollerItem>
				}
			/>
		</>
	);
}

/** The card with its answer kept on the page, as the Workspace would keep it. */
function Preview({ state }: { state: State }) {
	const [approval, setApproval] = useState<ApprovalState>(STARTING[state]);
	return (
		<ApprovalRequest
			approval={approval}
			task={TASK}
			onAnswer={async (decision) => {
				setApproval({
					...approval,
					status: decision === "decline" ? "declined" : "used",
					always: decision === "always",
				});
				return undefined;
			}}
		/>
	);
}
