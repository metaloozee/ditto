import { createFileRoute, Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useState } from "react";

import { previewAccount } from "#/components/account.tsx";
import {
	SITE_SET_CHOICES as sets,
	type SiteRequestState,
	SiteRequest,
} from "#/components/site-request.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { WorkspaceView } from "#/components/workspace.tsx";
import { exactHost } from "#/lib/hosts.ts";
import type { Workspace } from "#/lib/workspace.ts";
import type { ReadSiteList } from "#/workspace-rpc.ts";

const STATES = ["waiting", "set", "list", "all", "allowed", "declined"] as const;
type State = (typeof STATES)[number];

const HOST = "news.ycombinator.com";

const workspace: Workspace = {
	workspaceId: "ws-preview",
	chiefOfStaff: { id: "bot-preview", name: "Ditto" },
	computer: "running",
};
const noop = () => {};

const STARTING: Partial<Record<State, SiteRequestState>> = {
	allowed: { host: HOST, status: "allowed", answer: { kind: "set", set: sets[0]?.id ?? "" } },
	declined: { host: HOST, status: "declined", answer: { kind: "not-now" } },
};

/** Stands in for the bot's reading: what looks like a host or URL is read, the rest isn't. */
async function readList(text: string): Promise<ReadSiteList> {
	const hosts = new Set<string>();
	const unread: string[] = [];
	for (const word of text.split(/[\s,;]+/).filter(Boolean)) {
		const host = exactHost(URL.canParse(word) ? new URL(word).hostname : word);
		if (host?.includes(".")) hosts.add(host);
		else unread.push(word);
	}
	return { hosts: [...hosts], unread };
}

export const Route = createFileRoute("/design_/site-request")({
	head: () => ({ meta: [{ title: "Site request prototype · Ditto" }] }),
	validateSearch: (search): { state: State } => ({
		state: STATES.find((state) => state === search.state) ?? "waiting",
	}),
	component: SiteRequestDesigns,
});

/** The prompt Ditto posts when the filter blocks a site, inside the real workspace. */
function SiteRequestDesigns() {
	const { state } = Route.useSearch();
	const [panelOpen, setPanelOpen] = useState(false);
	return (
		<>
			<nav
				aria-label="Site request states"
				className="fixed end-3 bottom-3 z-40 flex flex-col gap-1 rounded-xl bg-popover p-1 shadow-md ring-1 ring-foreground/10"
			>
				<Switcher items={STATES} current={state} to={(name) => ({ state: name })} label="State" />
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
					<MessageScrollerItem messageId="site-request">
						<Conversation>
							<ConversationBubble>
								<ConversationContent>
									Morning. Anything you want me to look at first?
								</ConversationContent>
							</ConversationBubble>
							<ConversationBubble variant="sent">
								<ConversationContent>Summarise today’s Hacker News front page.</ConversationContent>
							</ConversationBubble>
							<ConversationBubble>
								<ConversationContent>On it. Opening it on our computer.</ConversationContent>
							</ConversationBubble>
							<Preview state={state} />
						</Conversation>
					</MessageScrollerItem>
				}
			/>
		</>
	);
}

/** The card with its answers kept on the page, as the Workspace would keep them. */
function Preview({ state }: { state: State }) {
	const [request, setRequest] = useState<SiteRequestState>(
		STARTING[state] ?? { host: HOST, status: "pending" },
	);
	return (
		<SiteRequest
			request={request}
			task="Summarise today’s Hacker News front page"
			sets={sets}
			initialChoice={state === "set" || state === "list" || state === "all" ? state : undefined}
			onAnswer={async (answer) => {
				setRequest({
					host: HOST,
					status: answer.kind === "not-now" ? "declined" : "allowed",
					answer,
				});
				return undefined;
			}}
			onUndo={async () => {
				setRequest({ host: HOST, status: "pending" });
				return undefined;
			}}
			onReadList={readList}
		/>
	);
}

function Switcher<T extends string>({
	items,
	current,
	to,
	label,
}: {
	items: readonly T[];
	current: T;
	to: (name: T) => { state: State };
	label: string;
}) {
	return (
		<div className="flex flex-wrap items-center gap-1">
			<span className="w-10 ps-1.5 text-caption text-muted-foreground">{label}</span>
			{items.map((name) => (
				<Link
					key={name}
					to="/design/site-request"
					search={to(name)}
					className={cn(
						"rounded-lg px-2.5 py-1 text-caption text-muted-foreground",
						name === current && "bg-muted text-foreground",
					)}
					aria-current={name === current ? "page" : undefined}
				>
					{name}
				</Link>
			))}
		</div>
	);
}
