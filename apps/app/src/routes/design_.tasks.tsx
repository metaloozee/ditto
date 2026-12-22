import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { previewAccount } from "#/components/account.tsx";
import { ApprovalRequest, type ApprovalState } from "#/components/approval-request.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import type { ComposerMode } from "#/components/model-access.tsx";
import { TaskNotice, TaskPill } from "#/components/tasks.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { type TeamBot, WorkspaceView } from "#/components/workspace.tsx";
import { isOver, type Task } from "#/lib/tasks.ts";
import type { Workspace } from "#/lib/workspace.ts";

const file = (name: string, bytes: number, text: string) => ({
	name,
	bytes,
	link: `data:text/plain,${encodeURIComponent(text)}`,
});
const PRICING = file("pricing.csv", 2140, "vendor,plan,price\nAcme,Team,40\n");
const INTRO = file("intro.md", 1830, "# Choosing a vendor\n");

const RESEARCH = { id: "research", title: "Compare vendor pricing", bot: "Researcher" };
const INTRO_TASK = { id: "intro", title: "Draft the report intro", bot: "Writer" };
const QUOTE = {
	command: 'curl -X POST https://forms.acme.example/quote -d "seats=40"',
	happened:
		"The quote request may already have reached Acme. It was sent at 2:14 PM and no reply came back.",
	risk: "Trying again could send Acme a second request.",
};

/** What happens in the live run: each change reaches the thread as its own notice. */
const RUN: readonly { after: number; id: string; change: Partial<Task> }[] = [
	{
		after: 2500,
		id: "research",
		change: { phase: "running", note: "Reading the first of five vendor sites." },
	},
	{ after: 4500, id: "intro", change: { phase: "running", note: "Outlining the intro." } },
	{ after: 8000, id: "research", change: { phase: "proposed", files: [PRICING], note: undefined } },
	{
		after: 11_000,
		id: "research",
		change: {
			phase: "returned",
			note: "The price column is missing from pricing.csv.",
		},
	},
	{ after: 14_000, id: "intro", change: { phase: "verified", files: [INTRO], note: undefined } },
	{ after: 17_000, id: "research", change: { phase: "verified", note: undefined } },
];

const STATES = {
	live: [
		{ ...RESEARCH, phase: "assigned", note: "Researcher has it and hasn’t started." },
		{ ...INTRO_TASK, phase: "assigned", note: "Writer has it and hasn’t started." },
	],
	starting: [
		{ ...RESEARCH, phase: "pending", note: "Ditto is handing it over." },
		{ ...INTRO_TASK, phase: "assigned", note: "Writer has it and hasn’t started." },
	],
	working: [
		{
			...RESEARCH,
			phase: "running",
			note: "Reading the third of five vendor sites.",
			files: [PRICING],
			subtasks: [
				{ id: "vendors", title: "List the vendors", bot: "Researcher", phase: "verified" },
				{
					id: "currency",
					title: "Check the currency conversions",
					bot: "Analyst",
					phase: "running",
				},
			],
			confirmed: ["Signed up for Beta’s price list at 2:09 PM"],
			unknown: ["The quote request to Acme, sent at 2:14 PM"],
		},
		{ ...INTRO_TASK, phase: "waiting", note: "Needs Researcher’s pricing table first." },
	],
	checking: [
		{
			...RESEARCH,
			phase: "returned",
			note: "The price column is missing from pricing.csv. Researcher is adding it.",
			files: [PRICING],
		},
		{
			...INTRO_TASK,
			phase: "verifying",
			note: "Ditto is checking it against what you asked for.",
			files: [INTRO],
		},
	],
	proposed: [
		{
			...RESEARCH,
			phase: "proposed",
			note: "Researcher sent a result. Ditto hasn’t checked it yet.",
			files: [PRICING],
		},
		{ ...INTRO_TASK, phase: "running", note: "Writing the second paragraph." },
	],
	trouble: [
		{
			...RESEARCH,
			phase: "stalled",
			note: "Nothing from Researcher for 12 minutes. Ditto is following up, so there’s nothing for you to do.",
			files: [PRICING],
		},
		{
			...INTRO_TASK,
			phase: "failed",
			note: "Writer couldn’t open the brief. The file is password protected.",
			next: "Send Ditto an unlocked copy to start again.",
		},
	],
	uncertain: [
		{
			id: "quote",
			title: "Request a quote from Acme",
			bot: "Researcher",
			phase: "uncertain",
			action: { ...QUOTE, status: "waiting" },
			unknown: ["The quote request to Acme, sent at 2:14 PM"],
		},
		{ ...INTRO_TASK, phase: "running", note: "Writing the second paragraph." },
	],
	approval: [
		{ ...RESEARCH, phase: "running", note: "Reading the third of five vendor sites." },
		{
			...INTRO_TASK,
			phase: "approval",
			note: "Writer can’t go on until you answer the approval request in this conversation.",
		},
	],
	expired: [
		{
			id: "quote",
			title: "Request a quote from Acme",
			bot: "Researcher",
			phase: "failed",
			action: { ...QUOTE, status: "expired" },
			next: "Check with Acme before asking Ditto to send it again.",
		},
	],
	done: [
		{
			...RESEARCH,
			phase: "verified",
			note: "Ditto checked all ten vendors have a price.",
			files: [PRICING],
		},
		{
			...INTRO_TASK,
			phase: "verified",
			note: "Ditto checked it against your brief.",
			files: [INTRO],
		},
	],
	cancelled: [
		{
			...RESEARCH,
			phase: "cancelled",
			files: [PRICING],
			subtasks: [
				{ id: "vendors", title: "List the vendors", bot: "Researcher", phase: "verified" },
				{ id: "acme", title: "Request a quote from Acme", bot: "Analyst", phase: "cancelled" },
			],
			confirmed: ["Signed up for Beta’s price list at 2:09 PM"],
			unknown: ["The quote request to Acme, sent at 2:14 PM"],
		},
		{ ...INTRO_TASK, phase: "running", note: "Writing the second paragraph." },
	],
} satisfies Record<string, readonly Task[]>;
type State = keyof typeof STATES;
const STATE_NAMES = Object.keys(STATES) as State[];

const APPROVAL: ApprovalState = {
	bot: "writer",
	action: { kind: "shell", command: "rm -rf drafts && pandoc intro.md -o intro.docx" },
	status: "pending",
};

const BOTS: readonly TeamBot[] = ["Researcher", "Writer", "Analyst"].map((name) => ({
	id: name.toLowerCase(),
	name,
	role: "Specialist",
	face: <DittoMark bot={name} still />,
}));

const workspace: Workspace = {
	workspaceId: "ws-preview",
	chiefOfStaff: { id: "bot-preview", name: "Ditto" },
	computer: "running",
};
const noop = () => {};
/** Long enough to see a decision being sent, and to close the panel on it. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 2000));

export const Route = createFileRoute("/design_/tasks")({
	head: () => ({ meta: [{ title: "Delegated tasks prototype · Ditto" }] }),
	validateSearch: (search): { state: State } => ({
		state: STATE_NAMES.find((state) => state === search.state) ?? "live",
	}),
	component: TaskDesigns,
});

/** Delegated tasks in the real workspace, on sample data. `live` plays a run from start to end. */
function TaskDesigns() {
	const { state } = Route.useSearch();
	return (
		<>
			{/* Along the top, since the pill and its sheet are at the bottom. */}
			<nav
				aria-label="Task states"
				className="fixed end-3 top-3 z-40 flex max-w-[calc(100%-4.5rem)] gap-1 overflow-x-auto rounded-xl bg-popover p-1 shadow-md ring-1 ring-foreground/10 lg:flex-col"
			>
				{STATE_NAMES.map((name) => (
					<Link
						key={name}
						to="/design/tasks"
						search={{ state: name }}
						className="rounded-lg px-2.5 py-1 text-caption text-muted-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground"
						aria-current={name === state ? "page" : undefined}
						activeOptions={{ includeSearch: true }}
					>
						{name}
					</Link>
				))}
			</nav>
			<Preview key={state} state={state} />
		</>
	);
}

type Entry =
	| { kind: "turn"; key: string; text: string; reply?: string }
	| { kind: "notice"; key: string; task: Task; time: string };

/** Phases the thread hears about; the rest only move the strip. */
const REPORTED: readonly Task["phase"][] = [
	"proposed",
	"verifying",
	"returned",
	"verified",
	"stalled",
	"failed",
	"approval",
	"uncertain",
	"cancelled",
];

/** The thread as each moment finds it: the hand-overs, some chat, then what came back. */
function opening(tasks: readonly Task[], live: boolean): Entry[] {
	const notice = (task: Task, time: string): Entry => ({
		kind: "notice",
		key: `${task.id}-${task.phase}`,
		task,
		time,
	});
	const handed = tasks.map((task) =>
		notice(
			{ ...task, phase: task.phase === "pending" ? "pending" : "assigned", action: undefined },
			"2:05 PM",
		),
	);
	if (live) return handed;
	return [
		...handed,
		{
			kind: "turn",
			key: "follow-up",
			text: "Use annual prices where there’s a choice.",
			reply: "Will do. I’ve passed that on.",
		},
		...tasks.filter(({ phase }) => REPORTED.includes(phase)).map((task) => notice(task, "2:16 PM")),
	];
}

function Preview({ state }: { state: State }) {
	const live = state === "live";
	const starting: readonly Task[] = STATES[state];
	const [approval, setApproval] = useState(APPROVAL);
	const [tasks, setTasks] = useState(starting);
	const [feed, setFeed] = useState(() => opening(starting, live));
	const [open, setOpen] = useState<boolean | string>(false);
	const [panelOpen, setPanelOpen] = useState(false);
	const [composer, setComposer] = useState<ComposerMode>("ready");
	const replying = useRef<ReturnType<typeof setTimeout>>(undefined);
	const retrying = useRef<ReturnType<typeof setTimeout>>(undefined);
	const now = useRef(starting);
	const count = useRef(0);

	/** Moves a task on, unless it has already settled, and reports it to the thread. */
	const advance = useCallback((id: string, next: (task: Task) => Task | undefined) => {
		const task = now.current.find((each) => each.id === id);
		const changed = task && task.phase !== "cancelled" && task.phase !== "verified" && next(task);
		if (!changed) return;
		now.current = now.current.map((each) => (each.id === id ? changed : each));
		setTasks(now.current);
		const started = task.phase !== "running" && changed.action?.status === "once";
		if (!REPORTED.includes(changed.phase) && !started) return;
		const time = new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
		const key = `${id}-${count.current++}`;
		setFeed((all) => [...all, { kind: "notice", key, task: changed, time }]);
	}, []);

	useEffect(
		() => () => {
			clearTimeout(replying.current);
			clearTimeout(retrying.current);
		},
		[],
	);
	useEffect(() => {
		if (!live) return;
		const timers = RUN.map(({ after, id, change }) =>
			setTimeout(() => advance(id, (task) => ({ ...task, ...change })), after),
		);
		return () => timers.forEach(clearTimeout);
	}, [live, advance]);

	const finish = (reply: string) => {
		clearTimeout(replying.current);
		setFeed((all) =>
			all.map((entry) => (entry.kind === "turn" && !entry.reply ? { ...entry, reply } : entry)),
		);
		setComposer("ready");
	};
	const asking = (id: string) => tasks.some((task) => task.id === id && needsAnswer(task));
	return (
		<WorkspaceView
			account={previewAccount}
			workspace={workspace}
			sidebarPinned
			bots={BOTS}
			panelOpen={panelOpen}
			onPanelOpenChange={setPanelOpen}
			onSignOut={noop}
			composer={composer}
			onSend={(text) => {
				setFeed((all) => [...all, { kind: "turn", key: `turn-${count.current++}`, text }]);
				setComposer("running");
				replying.current = setTimeout(
					() => finish("Noted. I’ll use that when I check the results."),
					4000,
				);
			}}
			onStop={() => finish("Stopped")}
			dock={
				<TaskPill
					tasks={tasks}
					open={open}
					onOpenChange={setOpen}
					onCancel={async (id) => {
						await pause();
						advance(id, (task) => ({
							...task,
							phase: "cancelled",
							note: undefined,
							action: undefined,
							subtasks: task.subtasks?.map((subtask) =>
								isOver(subtask) ? subtask : { ...subtask, phase: "cancelled" },
							),
						}));
						if (id === INTRO_TASK.id) {
							setApproval((was) =>
								was.status === "pending" ? { ...was, status: "withdrawn" } : was,
							);
						}
						return undefined;
					}}
					onAnswer={async (id, answer) => {
						await pause();
						advance(id, (task) =>
							task.action?.status === "waiting"
								? {
										...task,
										phase: answer === "once" ? "running" : "failed",
										next:
											answer === "once"
												? undefined
												: "Check with Acme before asking Ditto to send it again.",
										action: { ...task.action, status: answer },
									}
								: undefined,
						);
						if (answer === "once") {
							retrying.current = setTimeout(
								() => advance(id, (task) => ({ ...task, phase: "verified" })),
								3000,
							);
						}
						return undefined;
					}}
				/>
			}
			messages={
				<>
					<MessageScrollerItem messageId="request">
						<Conversation>
							<ConversationBubble variant="sent">
								<ConversationContent>
									Compare pricing for our ten vendors, and draft an intro for the report. I need
									both today.
								</ConversationContent>
							</ConversationBubble>
							<ConversationBubble>
								<ConversationContent>
									I’ve split this up. I’ll check each result before I call it done, and you can keep
									talking to me meanwhile.
								</ConversationContent>
							</ConversationBubble>
						</Conversation>
					</MessageScrollerItem>
					{feed.map((entry) =>
						entry.kind === "notice" ? (
							<MessageScrollerItem key={entry.key} messageId={entry.key}>
								<TaskNotice
									task={entry.task}
									time={entry.time}
									onAnswer={
										needsAnswer(entry.task) && asking(entry.task.id)
											? () => setOpen(entry.task.id)
											: undefined
									}
								/>
							</MessageScrollerItem>
						) : (
							<MessageScrollerItem
								key={entry.key}
								messageId={entry.key}
								scrollAnchor={entry.key !== "follow-up"}
							>
								<Conversation>
									<ConversationBubble variant="sent">
										<ConversationContent>{entry.text}</ConversationContent>
									</ConversationBubble>
									<ConversationBubble>
										{entry.reply === "Stopped" ? (
											<span className="text-caption text-muted-foreground">Stopped</span>
										) : (
											<ConversationContent>
												{entry.reply ?? "Thinking it over…"}
											</ConversationContent>
										)}
									</ConversationBubble>
								</Conversation>
							</MessageScrollerItem>
						),
					)}
					{state === "approval" && (
						<MessageScrollerItem messageId="approval">
							<Conversation>
								<ApprovalRequest
									approval={approval}
									task={INTRO_TASK.title}
									onAnswer={async (decision) => {
										await pause();
										const declined = decision === "decline";
										setApproval((was) =>
											was.status === "pending"
												? {
														...was,
														status: declined ? "declined" : "used",
														always: decision === "always",
													}
												: was,
										);
										advance(INTRO_TASK.id, (task) => ({
											...task,
											phase: "running",
											note: declined
												? "Carrying on without the command you denied."
												: "Formatting the intro.",
										}));
										return undefined;
									}}
								/>
							</Conversation>
						</MessageScrollerItem>
					)}
				</>
			}
		/>
	);
}

const needsAnswer = ({ phase }: Task) => phase === "uncertain";
