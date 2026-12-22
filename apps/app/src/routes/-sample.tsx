// The sample workspace the #128 previews share: screens, deleting a specialist, published files.
import { Link, type LinkProps } from "@tanstack/react-router";
import { cn } from "cn";
import { type ComponentProps, type ReactNode, useState } from "react";

import { previewAccount } from "#/components/account.tsx";
import { MemoryButton } from "#/components/bot-memory.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import { GroupThreadMessages, MembersButton, type ThreadItem } from "#/components/team.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { type GroupThread, type TeamBot, WorkspaceView } from "#/components/workspace.tsx";
import type { Workspace } from "#/lib/workspace.ts";

const workspace: Workspace = {
	workspaceId: "ws-preview",
	chiefOfStaff: { id: "bot-preview", name: "Ditto" },
	computer: "running",
};

const bot = (name: string, role: string): TeamBot => ({
	id: name.toLowerCase(),
	name,
	role,
	face: <DittoMark bot={name} still />,
});
export const DITTO = bot("Ditto", "Chief of Staff");
export const WRITER = bot("Writer", "Drafts and ships posts");
export const RESEARCHER = bot("Researcher", "Reads vendor sites");
export const ANALYST = bot("Analyst", "Works the numbers");
export const TEAM = [WRITER, RESEARCHER, ANALYST];
/** As many specialists as a team can have. */
export const FULL_TEAM = [
	...TEAM,
	bot("Designer", "Draws the launch art"),
	bot("Translator", "Puts posts in German and French"),
	bot("Support", "Answers the shared inbox"),
	bot("Recruiter", "Screens applications"),
	bot("Bookkeeper", "Matches receipts to invoices"),
	bot("Scheduler", "Finds times that work"),
	bot("Tester", "Clicks through every release"),
];

const LAUNCH: GroupThread = {
	id: "launch",
	name: "Launch post",
	members: [WRITER, RESEARCHER],
	last: { from: RESEARCHER, text: "Stripe is right. Checking Vercel now." },
};
const PRICING: GroupThread = {
	id: "pricing",
	members: [DITTO, ANALYST, RESEARCHER],
	last: { from: ANALYST, text: "The Team plan wins at 40 seats." },
};

/** The states of a preview, as links. */
export function StateNav({
	label,
	to,
	states,
	state,
	children,
}: {
	children?: ReactNode;
	label: string;
	to: LinkProps["to"];
	states: readonly string[];
	state: string;
}) {
	return (
		<nav
			aria-label={label}
			className="fixed end-3 z-40 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1 rounded-xl bg-popover p-1 shadow-md ring-1 ring-foreground/10 max-md:start-14 max-md:top-3 md:bottom-3"
		>
			<span className="w-10 ps-1.5 text-caption text-muted-foreground">State</span>
			{states.map((name) => (
				<Link
					key={name}
					to={to}
					search={{ state: name } as LinkProps["search"]}
					// text-caption stays outside cn: tailwind-merge reads it as a colour and drops it.
					className={`text-caption ${cn(
						"rounded-lg px-2.5 py-1 text-muted-foreground",
						name === state && "bg-muted text-foreground",
					)}`}
					aria-current={name === state ? "page" : undefined}
				>
					{name}
				</Link>
			))}
			{children}
		</nav>
	);
}

/* Conversations ------------------------------------------------------------------------------ */

export function Said({ you, children }: { you?: boolean; children: ReactNode }) {
	return (
		<Conversation>
			<ConversationBubble variant={you ? "sent" : "received"}>
				<ConversationContent className="whitespace-pre-line">{children}</ConversationContent>
			</ConversationBubble>
		</Conversation>
	);
}

export function Messages({ children }: { children: ReactNode }) {
	return (
		<MessageScrollerItem messageId="sample">
			<div className="flex flex-col gap-4">{children}</div>
		</MessageScrollerItem>
	);
}

const THREAD: readonly ThreadItem[] = [
	{
		id: "m1",
		kind: "message",
		from: "owner",
		at: "10:02 AM",
		text: "Writer, put the draft in the CMS. Researcher, check every price it quotes against the vendors’ own pages.",
	},
	{
		id: "m2",
		kind: "message",
		from: WRITER,
		at: "10:06 AM",
		text: "The draft is in. I’m laying out the pricing table now.",
	},
	{
		id: "m3",
		kind: "message",
		from: RESEARCHER,
		at: "10:07 AM",
		text: "Stripe is right at 2.9% + 30¢. Checking Vercel now.",
	},
];

const TALK: Record<string, ReactNode> = {
	ditto: (
		<Messages>
			<Said you>Ship the launch post today. Writer drafts it, Researcher checks the prices.</Said>
			<Said>
				On it. Writer has the draft and Researcher is checking every price. I’ll look at what comes
				back before it goes out.
			</Said>
		</Messages>
	),
	writer: (
		<Messages>
			<Said you>Put the launch post in the CMS and lay out the pricing table.</Said>
			<Said>The draft is in. I’m laying out the table now, then I’ll check it at phone width.</Said>
		</Messages>
	),
	researcher: (
		<Messages>
			<Said you>Check what Vercel charges per seat.</Said>
			<Said>Opening their pricing page now.</Said>
		</Messages>
	),
	analyst: (
		<Messages>
			<Said you>Work out what 40 seats cost on each plan.</Said>
			<Said>Filling in the comparison sheet. The Team plan is ahead so far.</Said>
		</Messages>
	),
	launch: (
		<MessageScrollerItem messageId="launch">
			<GroupThreadMessages items={THREAD} />
		</MessageScrollerItem>
	),
	pricing: (
		<Messages>
			<Said>The Team plan wins at 40 seats.</Said>
		</Messages>
	),
};

export const botAt = (place: string) => FULL_TEAM.find((one) => one.id === place) ?? DITTO;

/** Where the owner is and whether the bot panel is open. */
export function useHome(start: string, panel = true) {
	const [place, setPlace] = useState(start);
	const [panelOpen, setPanelOpen] = useState(panel);
	return { place, setPlace, panelOpen, setPanelOpen };
}

/** The real workspace around a variant. */
export function Home({
	home,
	messages,
	bots = TEAM,
	threads = [LAUNCH, PRICING],
	onOpenSettings,
	onMembers,
	...rest
}: {
	home: ReturnType<typeof useHome>;
	threads?: readonly GroupThread[];
	onOpenSettings?: () => void;
	onMembers?: () => void;
} & Omit<Partial<ComponentProps<typeof WorkspaceView>>, "threads">) {
	const { place, setPlace, panelOpen, setPanelOpen } = home;
	const thread = threads.find((one) => one.id === place);
	const here = botAt(place);
	return (
		<WorkspaceView
			account={previewAccount}
			workspace={workspace}
			sidebarPinned
			panelOpen={panelOpen}
			onPanelOpenChange={setPanelOpen}
			onSignOut={() => {}}
			bots={bots}
			activeBot={thread || place === "ditto" ? undefined : place}
			onSelectBot={(id) => setPlace(id ?? "ditto")}
			threads={{
				list: threads,
				active: thread?.id,
				onSelect: (id) => setPlace(id),
				onNew: () => {},
			}}
			desk={{ pending: 0, open: false, onOpen: () => {} }}
			timeline={{ open: false, onOpen: () => {} }}
			panelActions={
				thread ? (
					<MembersButton thread={thread} onClick={onMembers ?? (() => {})} />
				) : (
					<MemoryButton name={here.name} onClick={() => {}} />
				)
			}
			onOpenBotSettings={thread ? undefined : (onOpenSettings ?? (() => {}))}
			messages={messages ?? TALK[place]}
			composer="ready"
			onSend={() => {}}
			{...rest}
		/>
	);
}

/* Screens -------------------------------------------------------------------------------------- */

type Page = "writer" | "researcher" | "analyst" | "shared";
const PAGES: Record<Page, { tabs: string[]; url: string }> = {
	writer: { tabs: ["Launch post · CMS"], url: "cms.acme.example/posts/launch/edit" },
	researcher: { tabs: ["Pricing · Vercel"], url: "vercel.com/pricing" },
	analyst: { tabs: ["Seats.xlsx"], url: "sheets.acme.example/seats" },
	shared: { tabs: ["Changelog", "Status page"], url: "changelog.acme.example" },
};

const Bar = ({ w, className }: { w: string; className?: string }) => (
	<span
		className={cn("block h-[1.6cqi] rounded-full bg-foreground/15", className)}
		style={{ width: w }}
	/>
);

/** A stand-in for what the live view streams: a browser on one page, drawn in container units. */
export function MockScreen({ page }: { page: Page }) {
	const { tabs, url } = PAGES[page];
	return (
		<div aria-hidden className="size-full [container-type:inline-size]">
			<div className="flex size-full flex-col overflow-hidden bg-muted text-[2.4cqi] leading-none">
				<div className="flex gap-[1cqi] px-[1.5cqi] pt-[1.2cqi] text-[2.2cqi]">
					{tabs.map((tab, index) => (
						<span
							key={tab}
							className={cn(
								"rounded-t-[1cqi] px-[2cqi] py-[1.2cqi]",
								index === 0 ? "bg-card text-foreground" : "text-muted-foreground",
							)}
						>
							{tab}
						</span>
					))}
				</div>
				<div className="bg-card px-[1.5cqi] py-[1.2cqi]">
					<span className="block rounded-full bg-muted px-[2cqi] py-[1.1cqi] font-mono text-[2cqi] text-muted-foreground">
						{url}
					</span>
				</div>
				<div className="flex flex-1 flex-col gap-[2cqi] bg-background p-[4cqi]">
					{page === "writer" && (
						<>
							<span className="text-[4.4cqi] font-semibold">Ship faster with Acme 3</span>
							<Bar w="92%" />
							<Bar w="85%" />
							<Bar w="60%" />
							<div className="mt-[1cqi] grid grid-cols-3 gap-[1.5cqi]">
								{["Hobby", "Team", "Scale"].map((plan) => (
									<span
										key={plan}
										className="flex flex-col gap-[1.4cqi] rounded-[1cqi] border p-[2cqi] font-medium"
									>
										{plan}
										<Bar w="70%" />
									</span>
								))}
							</div>
						</>
					)}
					{page === "researcher" && (
						<>
							<span className="text-center text-[4.4cqi] font-semibold">Find a plan</span>
							<div className="grid flex-1 grid-cols-3 gap-[2cqi]">
								{[
									["Hobby", "Free"],
									["Pro", "$20"],
									["Enterprise", "Custom"],
								].map(([plan, price]) => (
									<span
										key={plan}
										className="flex flex-col gap-[2cqi] rounded-[1.4cqi] border bg-card p-[2.4cqi]"
									>
										{plan}
										<span className="text-[4cqi] font-semibold">{price}</span>
										<Bar w="90%" />
										<Bar w="75%" />
										<Bar w="82%" />
									</span>
								))}
							</div>
						</>
					)}
					{page === "analyst" && (
						<div className="grid grid-cols-4 border-s border-t tabular-nums *:border-e *:border-b *:p-[1.6cqi]">
							{"Plan,Seats,Monthly,Yearly,Hobby,40,$0,$0,Team,40,$720,$7344,Pro,40,$800,$8160,Scale,40,$1200,$12240"
								.split(",")
								.map((cell, index) => (
									<span key={index} className={cn(index < 4 && "bg-muted font-medium")}>
										{cell}
									</span>
								))}
						</div>
					)}
					{page === "shared" && (
						<>
							<span className="text-[4.4cqi] font-semibold">Changelog</span>
							{["3.0 · Teams", "2.9 · Faster builds", "2.8 · Audit log"].map((entry) => (
								<span key={entry} className="flex flex-col gap-[1.4cqi]">
									<span className="font-medium">{entry}</span>
									<Bar w="80%" />
								</span>
							))}
						</>
					)}
				</div>
			</div>
		</div>
	);
}
