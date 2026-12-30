import { createFileRoute } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";

import type { ScheduleView, TurnSchedule } from "#/bot-rpc.ts";
import { previewAccount, SettingsView } from "#/components/account.tsx";
import { ApprovalRequest, type ApprovalState } from "#/components/approval-request.tsx";
import { Desk, type DeskRequest } from "#/components/desk.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { PublishedFiles } from "#/components/published-files.tsx";
import { ScheduledRunCard, SkippedRunCard } from "#/components/scheduled-run.tsx";
import {
	AllSchedules,
	BotSchedules,
	type TeamSchedule,
	useScheduleDoors,
} from "#/components/schedules.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { useSidebar } from "#/components/ui/sidebar.tsx";
import { WorkThreadCard } from "#/components/work-threads.tsx";
import type { ShownActivity } from "#/lib/bot-activity.ts";
import { capitalised } from "#/lib/capitalised.ts";
import { isPastItsTime, momentInWords, newestRuns } from "#/lib/schedule-words.ts";

import { botAt, DITTO, Home, RESEARCHER, sampleTabs, StateNav, useHome } from "./-sample.tsx";
import {
	ALL,
	ANALYST,
	CHANGELOG,
	DONE_THREAD,
	EVERY_STATE,
	FAILED,
	FILES,
	INVOICES,
	LONDON,
	LONG_SUMMARY,
	NEW_YORK,
	NOW,
	onceMore,
	PASSED,
	PAUSED_ITSELF,
	PRIYA,
	RUNNING,
	SALES,
	SKIPPED,
	STATUS,
	SUMMARY,
	SUPPORT,
	THREAD,
	TODAY,
	TOO_CLOSE,
	YESTERDAY,
} from "./-schedules-sample.ts";

interface Turn {
	key: string;
	at: string;
	reply?: string;
	running?: true;
	failure?: string;
	schedule?: TurnSchedule;
	reportsOnSchedule?: TurnSchedule;
	inside?: ReactNode;
	below?: ReactNode;
}

const runOf = ({ id, zone, what, asked, rule }: TeamSchedule, due: string): TurnSchedule => ({
	id,
	due,
	zone,
	what,
	asked,
	...(rule && { rule }),
});

const today = (rest: Omit<Turn, "key" | "at" | "schedule">): Turn => ({
	key: "today",
	at: TODAY,
	schedule: runOf(SUPPORT, TODAY),
	...rest,
});

const BEFORE: Turn = {
	key: "yesterday",
	at: YESTERDAY,
	schedule: runOf(SUPPORT, YESTERDAY),
	reply: "Seven new emails, and none of them need you. All are answered.",
};

function Asks() {
	const [approval, setApproval] = useState<ApprovalState>({
		bot: "ditto",
		action: { kind: "shell", command: "node export-inbox.js --since yesterday" },
		status: "pending",
	});
	return (
		<ApprovalRequest
			approval={approval}
			task={SUPPORT.what}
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

const RUNS = {
	run: { schedule: SUPPORT, turns: [BEFORE, today({ reply: SUMMARY })] },
	"long answer": { schedule: SUPPORT, turns: [BEFORE, today({ reply: LONG_SUMMARY })] },
	files: {
		schedule: SUPPORT,
		turns: [BEFORE, today({ reply: SUMMARY, inside: <PublishedFiles files={FILES} /> })],
	},
	approval: { schedule: RUNNING, turns: [BEFORE, today({ below: <Asks /> })] },
	running: { schedule: RUNNING, turns: [BEFORE, today({ running: true })] },
	skipped: { schedule: SKIPPED, turns: [{ ...BEFORE, reply: undefined, below: <Asks /> }] },
	failed: { schedule: FAILED, turns: [BEFORE, today({ failure: "Gmail didn’t answer" })] },
	"paused itself": {
		schedule: PAUSED_ITSELF,
		turns: [
			BEFORE,
			today({
				reply: "Gmail didn’t answer, for the third run in a row. I’ve paused this schedule.",
			}),
		],
	},
	"one time": {
		schedule: undefined,
		turns: [
			{
				key: "today",
				at: TODAY,
				schedule: runOf(PRIYA, TODAY),
				reply: "It’s time to call Priya about the contract. She wants an answer by Monday.",
			},
		],
	},
	"thread started": {
		schedule: RUNNING,
		turns: [
			BEFORE,
			today({
				reply:
					"12 new emails overnight. Northwind’s export stops halfway, so I’ve started a thread to find out why.",
				below: <WorkThreadCard thread={THREAD} onOpen={() => {}} onStop={() => {}} />,
			}),
		],
	},
	"thread finished": {
		schedule: SUPPORT,
		turns: [
			today({
				reply:
					"12 new emails overnight. Northwind’s export stops halfway, so I’ve started a thread to find out why.",
			}),
			{
				key: "report",
				at: "2026-12-30T09:41:00Z",
				reportsOnSchedule: runOf(SUPPORT, TODAY),
				reply: "I found why Northwind’s export stops, and there’s a patch for you to look at.",
				below: <WorkThreadCard thread={DONE_THREAD} onOpen={() => {}} />,
			},
		],
	},
	deleted: { schedule: undefined, turns: [BEFORE, today({ reply: SUMMARY })] },
} satisfies Record<string, { schedule: TeamSchedule | undefined; turns: readonly Turn[] }>;

interface News {
	unread: readonly string[];
	isRail?: true;
	isClosed?: true;
	isBusy?: true;
}
const NEWS = {
	unread: { unread: ["bot-preview", "writer"] },
	"unread, collapsed": { unread: ["bot-preview", "writer"], isRail: true },
	"unread and busy": { unread: ["bot-preview", "writer", "researcher", "analyst"], isBusy: true },
	"unread and busy, collapsed": {
		unread: ["bot-preview", "writer", "researcher", "analyst"],
		isBusy: true,
		isRail: true,
	},
	"unread, bots closed": { unread: ["writer"], isClosed: true },
	"unread, bots closed, collapsed": { unread: ["writer"], isClosed: true, isRail: true },
	"all read": { unread: [] },
} satisfies Record<string, News>;

interface Listed {
	schedules: readonly TeamSchedule[] | null | undefined;
	here?: string;
	isMissing?: true;
}
const LISTS = {
	schedules: { schedules: ALL },
	"every state": { schedules: EVERY_STATE },
	"other time zone": { schedules: ALL, here: NEW_YORK },
	"no answer": { schedules: ALL, isMissing: true },
	empty: { schedules: [] },
	loading: { schedules: undefined },
	"not loaded": { schedules: null },
} satisfies Record<string, Listed>;

const FORMS = {
	"edit weekdays": SUPPORT,
	"edit days": CHANGELOG,
	"edit month": INVOICES,
	"edit times": SALES,
	"edit hourly": STATUS,
	"edit once": PRIYA,
	"edit running": RUNNING,
	"edit refused": TOO_CLOSE,
	"edit passed": PASSED,
	"edit in other time zone": SUPPORT,
	delete: SUPPORT,
	"delete running": RUNNING,
};

type RunState = keyof typeof RUNS;
type ListState = keyof typeof LISTS;
type FormState = keyof typeof FORMS;

const isIn = <Known extends object>(known: Known, name: string): name is keyof Known & string =>
	Object.hasOwn(known, name);

const PANEL = "panel: ";
const SETTINGS = "settings: ";
const STATES = [
	...Object.keys(RUNS),
	...Object.keys(NEWS),
	...Object.keys(LISTS).map((name) => `${PANEL}${name}`),
	...Object.keys(LISTS).map((name) => `${SETTINGS}${name}`),
	...Object.keys(FORMS),
	"desk",
	"desk with requests",
];

export const Route = createFileRoute("/design_/schedules")({
	head: () => ({ meta: [{ title: "Schedules prototype · Ditto" }] }),
	validateSearch: (search): { state: string } => ({
		state: STATES.find((name) => name === search.state) ?? "run",
	}),
	component: ScheduleDesigns,
});

function ScheduleDesigns() {
	const { state } = Route.useSearch();
	return (
		<>
			<StateNav
				label="Schedule states"
				to="/design/schedules"
				states={STATES}
				state={state}
				className={
					isIn(NEWS, state)
						? "max-md:max-h-11 md:max-h-60 md:max-w-80 md:overflow-y-auto"
						: "max-md:max-h-11 md:start-2 md:end-auto md:bottom-16 md:max-h-60 md:max-w-60 md:overflow-y-auto"
				}
			/>
			<Preview key={state} state={state} />
		</>
	);
}

function Preview({ state }: { state: string }) {
	if (isIn(RUNS, state)) return <RunPreview state={state} />;
	if (isIn(NEWS, state)) return <UnreadPreview state={state} />;
	if (isIn(FORMS, state)) return <SettingsPreview list="schedules" form={state} />;
	const inPanel = state.startsWith(PANEL) && state.slice(PANEL.length);
	if (inPanel && isIn(LISTS, inPanel)) return <PanelPreview list={inPanel} />;
	const inSettings = state.startsWith(SETTINGS) && state.slice(SETTINGS.length);
	if (inSettings && isIn(LISTS, inSettings)) return <SettingsPreview list={inSettings} />;
	return <DeskPreview hasRequests={state === "desk with requests"} />;
}

function useSampleSchedules(
	initial: readonly TeamSchedule[],
	here: string,
	startsWith?: { sheet: "edit" | "delete"; schedule: TeamSchedule },
) {
	const [schedules, setSchedules] = useState(initial);
	const change = (id: string, to: (was: TeamSchedule) => TeamSchedule) => {
		setSchedules((was) => was.map((each) => (each.id === id ? to(each) : each)));
		return Promise.resolve(undefined);
	};
	const { doors, sheets } = useScheduleDoors<ScheduleView>({
		here,
		now: NOW,
		startsWith,
		changes: {
			pause: ({ id }) =>
				change(id, (was) => ({
					...was,
					next: null,
					paused: { by: "owner", at: new Date(NOW).toISOString() },
				})),
			resume: ({ id }) => change(id, onceMore),
			run: ({ id }) =>
				change(id, (was) => ({
					...was,
					going: true,
					last: { turn: "now", due: new Date(NOW).toISOString() },
				})),
		},
		onSave: ({ id }, edit) =>
			change(id, (was) => ({
				...onceMore({ ...was, ...edit }),
				...(edit.what !== was.what && { asked: edit.what }),
				...(was.paused && !isPastItsTime(was, NOW) && { next: null, paused: was.paused }),
			})),
		onDelete: ({ id }) => {
			setSchedules((was) => was.filter((each) => each.id !== id));
			return Promise.resolve(undefined);
		},
	});
	return { schedules, doors, sheets };
}

const When = ({ at }: { at: string }) => (
	<p className="pt-4 pb-2 text-center text-caption text-ink/70 tabular-nums">
		{capitalised(momentInWords(at, LONDON, NOW))}
	</p>
);

const Sent = ({ children }: { children: string }) => (
	<ConversationBubble variant="sent">
		<ConversationContent>{children}</ConversationContent>
	</ConversationBubble>
);

function RunPreview({ state }: { state: RunState }) {
	const { schedule: initial, turns }: { schedule?: TeamSchedule; turns: readonly Turn[] } =
		RUNS[state];
	const home = useHome("ditto", false);
	const [said, setSaid] = useState<readonly string[]>([]);
	const { schedules, doors, sheets } = useSampleSchedules(initial ? [initial] : [], LONDON);
	const [schedule] = schedules;
	const newest = newestRuns(turns);
	const isSkipped = Boolean(schedule?.last?.skipped);
	const talk = (
		<MessageScrollerItem messageId="talk">
			{turns.map((turn) => {
				const run = turn.schedule ?? turn.reportsOnSchedule;
				return (
					run && (
						<div key={turn.key}>
							<When at={turn.at} />
							<Conversation className="gap-2">
								<ScheduledRunCard
									run={run}
									isReport={Boolean(turn.reportsOnSchedule)}
									reply={turn.reply ?? ""}
									running={Boolean(turn.running)}
									work="apps"
									failure={turn.failure}
									stillThere={newest.has(turn.key) && !isSkipped ? schedule : undefined}
									isNewestPaused
									doors={doors}
									now={NOW}
								>
									{turn.inside}
								</ScheduledRunCard>
								{turn.below}
							</Conversation>
							{turn.key === "yesterday" && turns.length > 1 && (
								<Conversation className="pt-3">
									<Sent>When is the release call tomorrow?</Sent>
									<ConversationBubble>
										<ConversationContent>At 10:30, with Priya and Sam.</ConversationContent>
									</ConversationBubble>
								</Conversation>
							)}
						</div>
					)
				);
			})}
			{schedule?.last?.skipped && isSkipped && (
				<>
					<When at={schedule.last.skipped.due} />
					<SkippedRunCard schedule={schedule} isNewestPaused doors={doors} now={NOW} />
				</>
			)}
			{said.map((text) => (
				<Conversation key={text} className="pt-3">
					<Sent>{text}</Sent>
				</Conversation>
			))}
		</MessageScrollerItem>
	);
	return (
		<>
			<Home
				home={home}
				composer={state === "running" ? "running" : "ready"}
				{...(home.place === "ditto" && {
					messages: talk,
					onSend: (text: string) => setSaid((was) => [...was, text]),
				})}
			/>
			{sheets}
		</>
	);
}

const BUSY: Record<string, ShownActivity> = {
	writer: { state: "working", about: "Put the launch post in the CMS" },
	researcher: { state: "waiting", about: "Check what Vercel charges per seat" },
	analyst: { state: "failed", about: "Add the day’s sales to Seats.xlsx" },
};

function OpensPhoneSidebar() {
	const { setOpenMobile } = useSidebar();
	return <span hidden ref={(shown) => (shown ? setOpenMobile(true) : undefined)} />;
}

function UnreadPreview({ state }: { state: keyof typeof NEWS }) {
	const { unread: first, isRail, isClosed, isBusy }: News = NEWS[state];
	const home = useHome("launch", false);
	const [unread, setUnread] = useState(first);
	return (
		<Home
			home={{
				...home,
				setPlace: (place) => {
					const read = place === "ditto" ? "bot-preview" : place;
					setUnread((was) => was.filter((each) => each !== read));
					home.setPlace(place);
				},
			}}
			unread={unread}
			sidebarPinned={!isRail}
			botsClosed={isClosed}
			activity={isBusy ? BUSY : undefined}
			desk={{ pending: isBusy ? 1 : 0, open: false, onOpen: () => {} }}
			overlay={!isRail && <OpensPhoneSidebar />}
		/>
	);
}

function PanelPreview({ list }: { list: ListState }) {
	const { schedules: listed, here = LONDON, isMissing }: Listed = LISTS[list];
	const home = useHome("ditto");
	const [failed, setFailed] = useState(Boolean(isMissing) || listed === null);
	const { schedules, doors, sheets } = useSampleSchedules(
		(listed ?? ALL).map((each) => (list === "every state" ? { ...each, bot: DITTO } : each)),
		here,
	);
	const [tab, setTab] = useState<"files" | "memory" | "schedules">("schedules");
	const { id, name } = botAt(home.place);
	const own = schedules.filter(({ bot }) => bot.id === id);
	const read = failed ? null : listed === undefined ? undefined : own;
	return (
		<>
			<Home
				home={home}
				panelTab={tab}
				onPanelTabChange={setTab}
				panelTabs={[
					...sampleTabs(name),
					{
						id: "schedules",
						label: "Schedules",
						count: read?.length,
						content: (
							<BotSchedules
								bot={name}
								schedules={read}
								here={here}
								now={NOW}
								doors={doors}
								onRetry={() => setFailed(false)}
							/>
						),
					},
				]}
			/>
			{sheets}
		</>
	);
}

function SettingsPreview({ list, form }: { list: ListState; form?: FormState }) {
	const listing: Listed = LISTS[list];
	const here = form === "edit in other time zone" ? NEW_YORK : (listing.here ?? LONDON);
	const edited = form && FORMS[form];
	const all = (listing.schedules ?? ALL).map((each) => (each.id === edited?.id ? edited : each));
	const { schedules, doors, sheets } = useSampleSchedules(
		all,
		here,
		edited && { sheet: form.startsWith("delete") ? "delete" : "edit", schedule: edited },
	);
	const [missing, setMissing] = useState(listing.isMissing ? [ANALYST] : []);
	const [failed, setFailed] = useState(listing.schedules === null);
	const [section, setSection] =
		useState<React.ComponentProps<typeof SettingsView>["section"]>("schedules");
	const read = {
		schedules: schedules.filter(({ bot }) => !missing.some(({ id }) => id === bot.id)),
		missing,
	};
	return (
		<>
			<SettingsView
				account={previewAccount}
				section={section}
				onOpen={setSection}
				onLink={() => {}}
				onSignOut={() => {}}
				panels={{
					schedules: (
						<>
							<PageHeader title="Schedules" />
							<AllSchedules
								read={failed ? null : listing.schedules === undefined ? undefined : read}
								here={here}
								now={NOW}
								doors={doors}
								onRetry={() => {
									setMissing([]);
									setFailed(false);
								}}
							/>
						</>
					),
				}}
			/>
			{sheets}
		</>
	);
}

function DeskPreview({ hasRequests }: { hasRequests: boolean }) {
	const home = useHome("ditto", false);
	const [open, setOpen] = useState(true);
	const { schedules, doors, sheets } = useSampleSchedules([PAUSED_ITSELF], LONDON);
	const [schedule] = schedules;
	const settled = !schedule
		? "Deleted"
		: !schedule.paused && schedule.next
			? `Resumed. The next run is ${momentInWords(schedule.next, schedule.zone, NOW)}.`
			: undefined;
	const requests: DeskRequest[] = [
		{
			id: SUPPORT.id,
			bot: DITTO,
			task: (schedule ?? SUPPORT).what,
			waited: 72,
			kind: "schedule",
			schedule: schedule ?? PAUSED_ITSELF,
			since: momentInWords(TODAY, LONDON, NOW),
			now: NOW,
			doors,
			answered: settled ? { label: settled, where: "desk", at: "10:12 AM" } : undefined,
		},
		...(hasRequests
			? [
					{
						id: "site",
						bot: RESEARCHER,
						task: "Check Northwind’s new plans",
						waited: 12,
						kind: "site" as const,
						site: { host: "northwind.example", status: "pending" as const },
					},
				]
			: []),
	];
	return (
		<>
			<Home
				home={{
					...home,
					setPlace: (place) => {
						setOpen(false);
						home.setPlace(place);
					},
				}}
				desk={{
					pending: requests.filter(({ answered, kind }) => !answered && kind !== "schedule").length,
					paused: settled ? 0 : 1,
					open,
					onOpen: () => setOpen(true),
				}}
				main={
					open && (
						<Desk
							requests={requests}
							onAnswer={async () => "Answering isn’t in this preview."}
							onReadList={async () => "Pasting a list isn’t in this preview."}
							onOpenConversation={(bot) => {
								setOpen(false);
								home.setPlace(bot);
							}}
						/>
					)
				}
			/>
			{sheets}
		</>
	);
}
