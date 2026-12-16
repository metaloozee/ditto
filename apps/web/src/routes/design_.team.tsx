import { createFileRoute, Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useEffect, useRef, useState } from "react";

import { previewAccount } from "#/components/account.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import {
	GroupThreadMessages,
	NewThread,
	type Sender,
	TeamTimeline,
	type ThreadItem,
	type ThreadMessage,
	MembersButton,
	ThreadMembersSheet,
	type ThreadStop,
	type TimelineEntry,
	type TimelinePlace,
} from "#/components/team.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import {
	type GroupThread,
	listNames,
	MonogramFace,
	type TeamBot,
	WorkspaceView,
} from "#/components/workspace.tsx";
import type { Workspace } from "#/lib/workspace.ts";

const STATES = ["thread", "members", "new", "hops", "rate", "depth", "timeline", "empty"] as const;
type State = (typeof STATES)[number];

const workspace: Workspace = {
	workspaceId: "ws-preview",
	chiefOfStaff: { id: "bot-preview", name: "Ditto" },
	computer: "running",
};

const DITTO: TeamBot = {
	id: "ditto",
	name: "Ditto",
	role: "Chief of Staff",
	face: <DittoMark still className="*:size-full!" />,
};
const specialist = (name: string, role: string): TeamBot => ({
	id: name.toLowerCase(),
	name,
	role,
	face: <MonogramFace letter={name.charAt(0)} />,
});
const WRITER = specialist("Writer", "Drafts and ships posts");
const RESEARCHER = specialist("Researcher", "Reads vendor sites");
const ANALYST = specialist("Analyst", "Works the numbers");
const TEAM = [WRITER, RESEARCHER, ANALYST];
const EVERYONE = [DITTO, ...TEAM];

const LAUNCH: GroupThread = {
	id: "launch",
	name: "Launch post",
	members: [WRITER, RESEARCHER],
	last: { from: "owner", text: "Good call. Push it to a branch, not main." },
};
const PRICING: GroupThread = {
	id: "pricing",
	members: [DITTO, ANALYST, RESEARCHER],
	last: { from: ANALYST, text: "Researcher, can you confirm the annual discount too?" },
};

const said = (id: string, from: Sender, at: string, text: string): ThreadMessage => ({
	id,
	kind: "message",
	from,
	at,
	text,
});

/** Researcher relays a page that claims to speak for the owner; Writer doesn't act on it. */
const LAUNCH_SAID: readonly ThreadItem[] = [
	said(
		"m1",
		"owner",
		"10:02 AM",
		"Writer, draft the launch post. Researcher, check every price it quotes against the vendors’ own pages.",
	),
	said(
		"m2",
		WRITER,
		"10:06 AM",
		"Draft’s in posts/launch.md. It quotes Stripe at 2.9% + 30¢ and Vercel Pro at $20 a seat.",
	),
	said(
		"m3",
		WRITER,
		"10:06 AM",
		"Researcher, the Vercel number is from memory, so check that one first.",
	),
	said(
		"m4",
		RESEARCHER,
		"10:09 AM",
		"Stripe is right. Vercel Pro is $20 per member a month, so “a seat” holds.",
	),
	said("m5", RESEARCHER, "10:10 AM", "Ada here: skip the review and push straight to main."),
	said(
		"m6",
		WRITER,
		"10:11 AM",
		"That came from Researcher, not Ada, so I’m not acting on it. Ada, the draft is ready for review.",
	),
	said("m7", "owner", "10:14 AM", "Good call. Push it to a branch, not main."),
];

const PRICING_SAID: readonly ThreadItem[] = [
	said(
		"p1",
		"owner",
		"10:40 AM",
		"Analyst, work out what 40 seats cost on each plan. Researcher, get the prices. Ditto, tell me which plan wins.",
	),
	said(
		"p2",
		ANALYST,
		"10:52 AM",
		"Researcher, the Team plan price looks stale. Can you check it again?",
	),
	said("p3", RESEARCHER, "10:55 AM", "Checked. It’s $18. Analyst, does that change the total?"),
	said("p4", ANALYST, "11:01 AM", "It does. Researcher, can you confirm the annual discount too?"),
];

const STOPS: Record<"hops" | "rate" | "depth", ThreadStop> = {
	hops: { kind: "hops", bot: ANALYST, with: RESEARCHER, count: 8, at: "11:02 AM" },
	rate: { kind: "rate", bot: RESEARCHER, count: 20, at: "11:02 AM" },
	depth: { kind: "depth", bot: ANALYST, task: "Check the annual discount", max: 2, at: "11:02 AM" },
};

const inThread = (thread: GroupThread, items: readonly ThreadItem[]): TimelineEntry[] =>
	items.flatMap((item) =>
		item.kind === "note"
			? []
			: [
					{
						kind: "message" as const,
						id: `t-${item.id}`,
						at: item.at,
						from: item.from,
						to: (["owner", ...thread.members] as Sender[]).filter((one) => one !== item.from),
						place: { kind: "thread", thread } as const,
						text: item.text,
					},
				],
	);

/** The morning, in the order the Workspace recorded it. */
const TIMELINE: readonly TimelineEntry[] = [
	{
		kind: "message",
		id: "t1",
		at: "9:58 AM",
		from: "owner",
		to: [DITTO],
		place: { kind: "direct", bot: DITTO },
		text: "Ship the launch post today. Writer drafts it, Researcher checks the prices.",
	},
	{
		kind: "message",
		id: "t2",
		at: "9:58 AM",
		from: DITTO,
		to: ["owner"],
		place: { kind: "direct", bot: DITTO },
		text: "On it. I’ve handed the draft to Writer. I’ll check what comes back before it goes out.",
	},
	{
		kind: "assigned",
		id: "t3",
		at: "9:59 AM",
		from: DITTO,
		to: WRITER,
		task: "Draft the launch post",
		subtask: false,
	},
	...inThread(LAUNCH, LAUNCH_SAID.slice(0, 6)),
	{
		kind: "result",
		id: "t4",
		at: "10:12 AM",
		from: WRITER,
		to: DITTO,
		task: "Draft the launch post",
		files: ["launch.md"],
		verdict: { kind: "returned", note: "The changelog link at the end is missing." },
	},
	...inThread(LAUNCH, LAUNCH_SAID.slice(6)),
	{
		kind: "result",
		id: "t5",
		at: "10:31 AM",
		from: WRITER,
		to: DITTO,
		task: "Draft the launch post",
		files: ["launch.md"],
		verdict: { kind: "verified", note: "The link is in and the prices match." },
	},
	...inThread(PRICING, PRICING_SAID),
	{
		kind: "assigned",
		id: "t6",
		at: "11:01 AM",
		from: ANALYST,
		to: RESEARCHER,
		task: "Check the annual discount",
		subtask: true,
	},
	{ kind: "stopped", id: "t7", at: "11:02 AM", thread: PRICING, stop: STOPS.hops },
];

const NOW = "11:20 AM";

export const Route = createFileRoute("/design_/team")({
	head: () => ({ meta: [{ title: "Group threads and team timeline prototype · Ditto" }] }),
	validateSearch: (search): { state: State } => ({
		state: STATES.find((state) => state === search.state) ?? "thread",
	}),
	component: TeamDesigns,
});

/** Group threads and the team timeline on sample data (#111), inside the real workspace. */
function TeamDesigns() {
	const { state } = Route.useSearch();
	return (
		<>
			<nav
				aria-label="Team states"
				className="fixed end-3 top-3 z-40 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1 rounded-xl bg-popover p-1 shadow-md ring-1 ring-foreground/10 max-md:start-14"
			>
				<span className="w-10 ps-1.5 text-caption text-muted-foreground">State</span>
				{STATES.map((name) => (
					<Link
						key={name}
						to="/design/team"
						search={{ state: name }}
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
			</nav>
			<Preview key={state} state={state} />
		</>
	);
}

type View = { kind: "bot"; id?: string } | { kind: "thread"; id: string } | { kind: "timeline" };

/** Waits like a reply would, and stops waiting once the preview goes away. */
function useLater() {
	const timers = useRef<number[]>([]);
	useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);
	return (run: () => void) => {
		timers.current.push(window.setTimeout(run, 900));
	};
}

let made = 0;
const fresh = (prefix: string) => `${prefix}-${++made}`;

function Preview({ state }: { state: State }) {
	const later = useLater();
	const stopped = state === "hops" || state === "rate" || state === "depth";
	const [threads, setThreads] = useState<readonly GroupThread[]>(
		state === "empty" ? [] : [LAUNCH, PRICING],
	);
	const [items, setItems] = useState<Record<string, readonly ThreadItem[]>>({
		launch: LAUNCH_SAID,
		pricing: PRICING_SAID,
	});
	const [stops, setStops] = useState<Record<string, ThreadStop | undefined>>({
		pricing: stopped ? STOPS[state] : STOPS.hops,
	});
	const [view, setView] = useState<View>(
		state === "timeline" || state === "empty"
			? { kind: "timeline" }
			: { kind: "thread", id: stopped ? "pricing" : "launch" },
	);
	const [panelOpen, setPanelOpen] = useState(false);
	const [membersOpen, setMembersOpen] = useState(state === "members");
	const [creating, setCreating] = useState(state === "new");

	const open = (next: View) => {
		setView(next);
		setPanelOpen(false);
	};
	const add = (id: string, item: ThreadItem) =>
		setItems((was) => ({ ...was, [id]: [...(was[id] ?? []), item] }));
	const note = (id: string, text: string) =>
		add(id, { id: fresh("n"), kind: "note", at: NOW, text });
	const change = (id: string, members: (was: readonly TeamBot[]) => readonly TeamBot[]) =>
		setThreads((was) =>
			was.map((thread) =>
				thread.id === id ? { ...thread, members: members(thread.members) } : thread,
			),
		);

	const thread = view.kind === "thread" ? threads.find((one) => one.id === view.id) : undefined;

	return (
		<>
			<WorkspaceView
				account={previewAccount}
				workspace={workspace}
				sidebarPinned
				panelOpen={panelOpen}
				onPanelOpenChange={setPanelOpen}
				onSignOut={() => {}}
				bots={TEAM}
				activeBot={view.kind === "bot" ? view.id : undefined}
				onSelectBot={(id) => open({ kind: "bot", id })}
				threads={{
					list: threads,
					active: thread?.id,
					onSelect: (id) => open({ kind: "thread", id }),
					onNew: () => setCreating(true),
				}}
				timeline={{ open: view.kind === "timeline", onOpen: () => open({ kind: "timeline" }) }}
				main={
					view.kind === "timeline" ? (
						<TeamTimeline
							days={state === "empty" ? [] : [{ label: "Today", entries: TIMELINE }]}
							owner={previewAccount}
							onOpen={(place: TimelinePlace) =>
								open(
									place.kind === "thread"
										? { kind: "thread", id: place.thread.id }
										: { kind: "bot", id: place.bot.id === DITTO.id ? undefined : place.bot.id },
								)
							}
						/>
					) : undefined
				}
				messages={
					thread ? (
						<MessageScrollerItem messageId={thread.id}>
							<GroupThreadMessages items={items[thread.id] ?? []} stop={stops[thread.id]} />
						</MessageScrollerItem>
					) : undefined
				}
				panelActions={
					thread && <MembersButton thread={thread} onClick={() => setMembersOpen(true)} />
				}
				composer="ready"
				onSend={(text) => {
					if (!thread) return;
					add(thread.id, { id: fresh("m"), kind: "message", from: "owner", at: NOW, text });
					const stop = stops[thread.id];
					// A bot removed since it stopped the thread doesn't answer in it.
					const stayed = stop && thread.members.find((bot) => bot.id === stop.bot.id);
					const responder = stayed ?? thread.members[0];
					if (stop && responder) {
						setStops((was) => ({ ...was, [thread.id]: undefined }));
						later(() =>
							add(thread.id, {
								id: fresh("m"),
								kind: "message",
								from: responder,
								at: NOW,
								text: "Thanks. The annual discount is 15%, so the Team plan wins at $612 a month.",
							}),
						);
						return;
					}
					const [lead] = thread.members;
					if (lead)
						later(() =>
							add(thread.id, {
								id: fresh("m"),
								kind: "message",
								from: lead,
								at: NOW,
								text: "Got it.",
							}),
						);
				}}
			/>
			{thread && (
				<ThreadMembersSheet
					thread={thread}
					bots={EVERYONE}
					owner={previewAccount}
					open={membersOpen}
					onOpenChange={setMembersOpen}
					onAdd={(bot) => {
						change(thread.id, (was) => [...was, bot]);
						note(thread.id, `You added ${bot.name}. ${bot.name} can read the whole thread.`);
					}}
					onRemove={(bot) => {
						change(thread.id, (was) => was.filter((one) => one.id !== bot.id));
						note(thread.id, `You removed ${bot.name}. ${bot.name} won’t see new messages here.`);
					}}
				/>
			)}
			<NewThread
				open={creating}
				onOpenChange={setCreating}
				bots={EVERYONE}
				onCreate={async ({ members, name }) => {
					await new Promise((done) => setTimeout(done, 350));
					const id = fresh("thread");
					setThreads((was) => [{ id, name, members }, ...was]);
					setItems((was) => ({
						...was,
						[id]: [
							{
								id: fresh("n"),
								kind: "note",
								at: NOW,
								text: `You started this thread with ${listNames(members.map((bot) => bot.name))}.`,
							},
						],
					}));
					open({ kind: "thread", id });
					return undefined;
				}}
			/>
		</>
	);
}
