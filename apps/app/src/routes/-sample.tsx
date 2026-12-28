import { Link, type LinkProps } from "@tanstack/react-router";
import { type ComponentProps, type ReactNode, useState } from "react";

import { previewAccount } from "#/components/account.tsx";
import { type BotMemory, memoryCount, MemoryPanel } from "#/components/bot-memory.tsx";
import type { PanelTab } from "#/components/computer-panel.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import { FilesPanel, type WorkspaceFile } from "#/components/files-panel.tsx";
import { GroupThreadMessages, MembersButton, type ThreadItem } from "#/components/team.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { type GroupThread, type TeamBot, WorkspaceView } from "#/components/workspace.tsx";
import type { ShownActivity } from "#/lib/bot-activity.ts";
import { cn } from "#/lib/cn.ts";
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

export const LAUNCH: GroupThread = {
	id: "launch",
	name: "Launch post",
	members: [WRITER, RESEARCHER],
	last: { from: RESEARCHER, text: "Stripe is right. Checking Vercel now." },
};
export const PRICING: GroupThread = {
	id: "pricing",
	members: [DITTO, ANALYST, RESEARCHER],
	last: { from: ANALYST, text: "The Team plan wins at 40 seats." },
};

export const ACTIVITY: Record<string, ShownActivity> = {
	ditto: { state: "working", about: "Ship the launch post today" },
	writer: { state: "waiting", about: "Put the launch post in the CMS" },
	researcher: { state: "working", about: "Check what Vercel charges per seat" },
	analyst: { state: "done", about: "Work out what 40 seats cost on each plan" },
	designer: { state: "failed", about: "Draw the launch hero" },
	translator: { state: "paused", about: "Put the launch post in German" },
};

export const SCOUT = { name: "Scout", deleted: true };
export const sampleFile = (
	name: string,
	bytes: number,
	day: string,
	time: string,
	bot: WorkspaceFile["bot"],
): WorkspaceFile => ({ link: `/design/files?file=${name}`, name, bytes, day, time, bot });

export const RECENT_FILES = [
	sampleFile("launch.md", 4_300, "Today", "2:14 PM", { name: "Writer" }),
	sampleFile("pricing-table.html", 11_264, "Today", "1:50 PM", { name: "Writer" }),
	sampleFile("vendor-prices.csv", 2_867, "Today", "10:31 AM", { name: "Researcher" }),
	sampleFile("seats-40-comparison.xlsx", 38_912, "Today", "10:12 AM", { name: "Analyst" }),
	sampleFile("launch-hero.png", 1_468_006, "Yesterday", "4:20 PM", { name: "Writer" }),
	sampleFile("dpa-summary.pdf", 217_088, "Yesterday", "11:24 AM", { name: "Researcher" }),
	sampleFile("q4-usage-export-all-workspaces-2026-12-01.csv", 6_396_313, "Monday", "9:40 AM", {
		name: "Analyst",
	}),
	sampleFile("competitor-notes.md", 18_432, "December 9", "3:05 PM", SCOUT),
];

export const filesTab = (count: number, content: ReactNode): PanelTab => ({
	id: "files",
	label: "Files",
	count,
	content,
});

export function memoryTab({
	name,
	memory,
	shared,
	onShowSource = () => {},
}: {
	name: string;
	memory: BotMemory;
	shared?: BotMemory;
	onShowSource?: (exchange: string) => void;
}): PanelTab {
	const { count, unverified } = memoryCount(memory, shared);
	return {
		id: "memory",
		label: "Memory",
		count,
		waiting: unverified ? `${unverified} to check` : undefined,
		content: (
			<MemoryPanel name={name} memory={memory} shared={shared} onShowSource={onShowSource} />
		),
	};
}

const nothing = () => {};
const REMEMBERED: BotMemory = {
	facts: [
		{
			id: "short",
			versions: [{ text: "Keep updates under 150 words.", how: "saved", when: "Today, 9:14 AM" }],
			source: { kind: "message", when: "Today, 9:14 AM" },
			unverified: false,
			forgotten: false,
		},
		{
			id: "hosting",
			versions: [
				{
					text: "PostHog includes the EU hosting addendum on its Scale plan.",
					how: "saved",
					when: "Yesterday, 4:02 PM",
				},
			],
			source: { kind: "site", host: "posthog.com/pricing", when: "Yesterday, 4:02 PM" },
			unverified: true,
			forgotten: false,
		},
	],
	edit: nothing,
	restore: nothing,
	confirm: nothing,
	forget: nothing,
	undo: nothing,
};

export const sampleTabs = (name: string): PanelTab[] => [
	filesTab(5, <FilesPanel files={RECENT_FILES.slice(0, 5)} onDelete={async () => false} />),
	memoryTab({ name, memory: REMEMBERED }),
];

export function StateNav({
	label,
	to,
	states,
	state,
	children,
	className,
}: {
	children?: ReactNode;
	className?: string;
	label: string;
	to: LinkProps["to"];
	states: readonly string[];
	state: string;
}) {
	return (
		<nav
			aria-label={label}
			className={cn(
				"fixed end-3 z-40 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1 rounded-xl bg-surface p-1 ring-1 ring-ink/12 max-md:start-14 max-md:top-3 max-md:max-h-24 max-md:overflow-y-auto md:bottom-3",
				className,
			)}
		>
			<span className="w-10 ps-2 text-caption text-ink/70">State</span>
			{states.map((name) => (
				<Link
					key={name}
					to={to}
					search={{ state: name } as LinkProps["search"]}
					className={`text-caption ${cn(
						"rounded-lg px-2 py-1 text-ink/70",
						name === state && "bg-ink/6 text-ink",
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

export function useHome(start: string, panel = true) {
	const [place, setPlace] = useState(start);
	const [panelOpen, setPanelOpen] = useState(panel);
	return { place, setPlace, panelOpen, setPanelOpen };
}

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
	const [tab, setTab] = useState<PanelTab["id"]>("files");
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
			panelTab={tab}
			onPanelTabChange={setTab}
			panelTabs={thread ? sampleTabs(here.name).slice(0, 1) : sampleTabs(here.name)}
			using={["Writer"]}
			panelActions={thread && <MembersButton thread={thread} onClick={onMembers ?? (() => {})} />}
			onOpenBotSettings={thread ? undefined : (onOpenSettings ?? (() => {}))}
			messages={messages ?? TALK[place]}
			composer="ready"
			onSend={() => {}}
			{...rest}
		/>
	);
}

type Page = "writer" | "researcher" | "analyst" | "shared";
const PAGES: Record<Page, { tabs: string[]; url: string }> = {
	writer: { tabs: ["Launch post · CMS"], url: "cms.acme.example/posts/launch/edit" },
	researcher: { tabs: ["Pricing · Vercel"], url: "vercel.com/pricing" },
	analyst: { tabs: ["Seats.xlsx"], url: "sheets.acme.example/seats" },
	shared: { tabs: ["Changelog", "Status page"], url: "changelog.acme.example" },
};

const Bar = ({ w, className }: { w: string; className?: string }) => (
	<span className={cn("block h-[1.6cqi] rounded-full bg-ink/12", className)} style={{ width: w }} />
);

export function MockScreen({ page }: { page: Page }) {
	const { tabs, url } = PAGES[page];
	return (
		<div aria-hidden className="size-full [container-type:inline-size]">
			<div className="flex size-full flex-col overflow-hidden bg-ink/6 text-[2.4cqi]">
				<div className="flex gap-[1cqi] px-[1.5cqi] pt-[1.2cqi] text-[2.2cqi]">
					{tabs.map((tab, index) => (
						<span
							key={tab}
							className={cn(
								"rounded-t-[1cqi] px-[2cqi] py-[1.2cqi]",
								index === 0 ? "bg-surface text-ink" : "text-ink/70",
							)}
						>
							{tab}
						</span>
					))}
				</div>
				<div className="bg-surface px-[1.5cqi] py-[1.2cqi]">
					<span className="block rounded-full bg-ink/6 px-[2cqi] py-[1.1cqi] font-mono text-[2cqi] text-ink/70">
						{url}
					</span>
				</div>
				<div className="flex flex-1 flex-col gap-[2cqi] bg-ground p-[4cqi]">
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
										className="flex flex-col gap-[2cqi] rounded-[1.4cqi] border bg-surface p-[2.4cqi]"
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
									<span key={index} className={cn(index < 4 && "bg-ink/6 font-medium")}>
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
