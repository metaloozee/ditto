import { createFileRoute, Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";

import { AppUseChip } from "#/components/app-use.tsx";
import { ApprovalRequest } from "#/components/approval-request.tsx";
import { Desk, type DeskDecision, type DeskRequest } from "#/components/desk.tsx";
import { QueuedBubble, SteeredBubble } from "#/components/model-access.tsx";
import { SITE_SET_CHOICES, SiteRequest } from "#/components/site-request.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { ReplyEnded, WorkStatus } from "#/components/work-status.tsx";
import {
	EarlierWorkThreads,
	type LeftFor,
	useStopWorkThread,
	WorkThreadBrief,
	WorkThreadCards,
	WorkThreadNotice,
	WorkThreadPane,
	WorkThreadReply,
} from "#/components/work-threads.tsx";
import { useThreadFocus } from "#/hooks/use-work-threads.tsx";
import { cn } from "#/lib/cn.ts";
import { isOpenThread, workThreadPhase } from "#/lib/work-threads.ts";

import { settle } from "./-desk-sample.ts";
import { Home, StateNav, useHome } from "./-sample.tsx";
import {
	ASKS,
	EARLIER,
	type SampleThread,
	type Scenario,
	SCENARIO_NAMES,
	type ScenarioName,
	SCENARIOS,
	STEER,
} from "./-work-threads-sample.ts";

export const Route = createFileRoute("/design_/work-threads")({
	head: () => ({ meta: [{ title: "Work threads prototype · Ditto" }] }),
	validateSearch: (search): { state: ScenarioName; opened?: true } => ({
		state: SCENARIO_NAMES.find((name) => name === search.state) ?? "working",
		...(search.opened ? { opened: true } : {}),
	}),
	component: WorkThreadDesigns,
});

function WorkThreadDesigns() {
	const { state, opened } = Route.useSearch();
	return (
		<>
			<StateNav
				label="Work thread states"
				to="/design/work-threads"
				states={SCENARIO_NAMES}
				state={state}
				className="max-md:start-32 max-md:max-h-11 md:start-2 md:end-auto md:bottom-16 md:max-w-60"
			>
				<Link
					to="/design/work-threads"
					search={{ state, ...(opened ? {} : { opened: true }) }}
					aria-pressed={Boolean(opened)}
					className={cn(
						"rounded-lg px-2 py-1 text-caption text-ink/70",
						opened && "bg-ink/6 text-ink",
					)}
				>
					opened
				</Link>
			</StateNav>
			<Preview key={`${state} ${opened}`} state={state} startsOpened={Boolean(opened)} />
		</>
	);
}

const Received = ({ children }: { children: ReactNode }) => (
	<ConversationBubble>
		<ConversationContent>{children}</ConversationContent>
	</ConversationBubble>
);
const Sent = ({ children }: { children: ReactNode }) => (
	<ConversationBubble variant="sent">
		<ConversationContent>{children}</ConversationContent>
	</ConversationBubble>
);

const readList = async () => "Pasting a list isn’t in this preview.";

function ThreadRequest({
	request,
	onAnswer,
}: {
	request: DeskRequest;
	onAnswer: (decision: DeskDecision) => Promise<undefined>;
}) {
	if (request.kind === "approval") {
		return (
			<ApprovalRequest
				approval={request.approval}
				task={request.task}
				onAnswer={(decision) => onAnswer({ kind: "approval", decision })}
			/>
		);
	}
	return (
		request.kind === "site" && (
			<SiteRequest
				request={request.site}
				task={request.task}
				sets={SITE_SET_CHOICES}
				onAnswer={(answer) => onAnswer({ kind: "site", answer })}
				onUndo={() => onAnswer({ kind: "undo-site" })}
				onReadList={readList}
			/>
		)
	);
}

function Talk({
	thread,
	request,
	queued,
	steered,
	onAnswer,
}: {
	thread: SampleThread;
	request?: DeskRequest;
	queued: readonly string[];
	steered: readonly string[];
	onAnswer: (request: DeskRequest, decision: DeskDecision) => Promise<undefined>;
}) {
	const phase = workThreadPhase(thread);
	const [first, ...later] = thread.steps;
	return (
		<Conversation>
			<WorkThreadBrief>{thread.brief}</WorkThreadBrief>
			{thread.uses?.map((use) => (
				<AppUseChip key={use.app.id} use={use} />
			))}
			{first && <Received>{first}</Received>}
			{steered.map((message) => (
				<SteeredBubble key={message} name="the thread">
					{message}
				</SteeredBubble>
			))}
			{steered.length > 0 && (
				<Received>Understood. The provider stays as it is, and only the test changes.</Received>
			)}
			{later.map((step) => (
				<Received key={step}>{step}</Received>
			))}
			{request && (
				<ThreadRequest request={request} onAnswer={(decision) => onAnswer(request, decision)} />
			)}
			<WorkThreadNotice thread={thread} />
			{phase === "working" && <WorkStatus work={thread.work} />}
			{phase === "stopped" && <ReplyEnded>Stopped</ReplyEnded>}
			{thread.result && <WorkThreadReply result={thread.result} />}
			{isOpenThread(thread) &&
				queued.map((message) => <QueuedBubble key={message}>{message}</QueuedBubble>)}
		</Conversation>
	);
}

type Mail = Readonly<Record<string, readonly string[]>>;

const add = (mail: Mail, id: string, message: string): Mail => ({
	...mail,
	[id]: [...(mail[id] ?? []), message],
});

function Preview({ state, startsOpened }: { state: ScenarioName; startsOpened: boolean }) {
	const scenario: Scenario = SCENARIOS[state];
	const [focus] = scenario.threads;
	const home = useHome("ditto", false);
	const [threads, setThreads] = useState<readonly SampleThread[]>(scenario.threads);
	const [requests, setRequests] = useState(scenario.desk ?? []);
	const [onDesk, setOnDesk] = useState(state === "desk" && !startsOpened);
	const [said, setSaid] = useState<readonly string[]>([]);
	const [steered, setSteered] = useState<Mail>(
		scenario.sent === "read" ? { [focus.id]: [STEER] } : {},
	);
	const [queued, setQueued] = useState<Mail>(
		scenario.sent && scenario.sent !== "read" ? { [focus.id]: [STEER] } : {},
	);
	const [openedId, setOpenedId] = useState(startsOpened ? focus.id : undefined);
	const threadFocus = useThreadFocus(openedId);
	const closeThread = () => setOpenedId(undefined);
	const leaveThread = (to: LeftFor = "card") => {
		threadFocus.leavesFor(to);
		closeThread();
	};
	const update = (id: string, change: Partial<SampleThread>) =>
		setThreads((was) => was.map((each) => (each.id === id ? { ...each, ...change } : each)));
	const stopping = useStopWorkThread((id) => {
		update(id, { state: "cancelled", waitsFor: undefined, filesUnsaved: undefined });
		setRequests((was) => was.filter((each) => each.workThread !== id || each.answered));
	});

	const answer = (where: "desk" | "conversation") => async (id: string, decision: DeskDecision) => {
		const asked = requests.find((each) => each.id === id);
		if (!asked) return undefined;
		const now = settle(asked, decision, where);
		setRequests((was) => was.map((each) => (each.id === id ? now : each)));
		if (asked.workThread && now.answered) {
			update(asked.workThread, { state: "running", waitsFor: undefined });
		}
		if (asked.workThread && asked.kind === "site" && !now.answered) {
			const waitsFor = { kind: "site" as const, host: asked.site.host };
			update(asked.workThread, { state: "waiting", waitsFor });
		}
		return undefined;
	};
	const steer = (id: string, message: string) => {
		setQueued((was) => ({ ...was, [id]: (was[id] ?? []).filter((each) => each !== message) }));
		setSteered((was) => add(was, id, message));
	};

	const doors = {
		onOpen: (id: string) => {
			setOnDesk(false);
			threadFocus.opensByOwner(id);
			setOpenedId(id);
		},
		onStop: stopping.ask,
	};
	const cards = (some: readonly SampleThread[]) => (
		<div className="mt-2">
			<WorkThreadCards threads={some} {...doors} />
		</div>
	);
	const lead = threads.find(({ id }) => id === focus.id) ?? focus;
	const others = threads.filter(({ id }) => id !== focus.id);
	const waits = focus.waitsFor?.kind === "place" || focus.waitsFor?.kind === "computer";
	const alongside = others.length > 0 && (
		<MessageScrollerItem messageId="alongside">
			<Conversation>
				<Sent>
					{others.length === 1
						? ASKS[others[0]?.id ?? "checkout"]
						: waits
							? "Fix the checkout test, compare the vendor prices and sort the support mail."
							: "Take care of the vendor prices, the support mail and the invoices too."}
				</Sent>
				<Received>
					{others.length > 1
						? "Each has a thread of its own now."
						: "It has a thread of its own now."}
				</Received>
			</Conversation>
			{cards(others)}
		</MessageScrollerItem>
	);
	const messages = (
		<>
			{scenario.earlier && (
				<MessageScrollerItem messageId="earlier">
					<EarlierWorkThreads
						threads={EARLIER}
						startsOpen={scenario.earlier === "open"}
						{...doors}
					/>
				</MessageScrollerItem>
			)}
			{waits && alongside}
			<MessageScrollerItem messageId="ask">
				<Conversation>
					<Sent>{ASKS[focus.id]}</Sent>
					<Received>I’ve started a thread for it. I’ll tell you when it’s done.</Received>
				</Conversation>
				{!lead.result && cards([lead])}
			</MessageScrollerItem>
			{!waits && alongside}
			<MessageScrollerItem messageId="meanwhile">
				<Conversation>
					<Sent>When is the release call tomorrow?</Sent>
					<Received>At 10:30, with Priya and Sam.</Received>
				</Conversation>
			</MessageScrollerItem>
			{lead.result && (
				<MessageScrollerItem messageId="report">
					<Conversation>
						<Received>
							{lead.state === "failed"
								? `I couldn’t finish “${lead.title}”.`
								: `“${lead.title}” is done.`}
						</Received>
					</Conversation>
					{cards([lead])}
				</MessageScrollerItem>
			)}
			{said.map((text) => (
				<MessageScrollerItem key={text} messageId={text}>
					<Conversation>
						<Sent>{text}</Sent>
					</Conversation>
				</MessageScrollerItem>
			))}
		</>
	);

	const thread = [...threads, ...EARLIER].find(({ id }) => id === openedId);
	const pane = thread && (
		<WorkThreadPane
			thread={thread}
			bot="Ditto"
			takesFocus={threadFocus.takesFocus}
			messages={
				<MessageScrollerItem messageId="thread">
					<Talk
						thread={thread}
						request={requests.find((each) => each.workThread === thread.id)}
						queued={queued[thread.id] ?? []}
						steered={steered[thread.id] ?? []}
						onAnswer={(request, decision) => answer("conversation")(request.id, decision)}
					/>
				</MessageScrollerItem>
			}
			unsent={
				isOpenThread(thread)
					? []
					: (queued[thread.id] ?? []).map((message) => ({ id: message, message }))
			}
			onDiscard={(gone) =>
				setQueued((was) => ({
					...was,
					[thread.id]: (was[thread.id] ?? []).filter((message) => !gone.includes(message)),
				}))
			}
			onSend={(message) => setQueued((was) => add(was, thread.id, message))}
			onSteer={(message) => steer(thread.id, message)}
			onAskBot={(message) => {
				setQueued((was) => ({ ...was, [thread.id]: [] }));
				setSaid((was) => [...was, message]);
				leaveThread();
			}}
			onStop={stopping.ask}
			onLeave={leaveThread}
		/>
	);
	const isWithDitto = home.place === "ditto";
	return (
		<>
			<Home
				home={{
					...home,
					setPlace: (place) => {
						setOnDesk(false);
						closeThread();
						home.setPlace(place);
					},
				}}
				threads={[]}
				desk={{
					pending: requests.filter((each) => !each.answered).length,
					open: onDesk,
					onOpen: () => {
						closeThread();
						setOnDesk(true);
					},
				}}
				main={
					onDesk ? (
						<Desk
							requests={requests}
							onAnswer={answer("desk")}
							onReadList={readList}
							onOpenConversation={(bot) => {
								setOnDesk(false);
								home.setPlace(bot);
							}}
							onOpenWorkThread={(id) => {
								home.setPlace("ditto");
								doors.onOpen(id);
							}}
						/>
					) : undefined
				}
				openedThread={pane && { pane, onLeave: closeThread }}
				{...(isWithDitto
					? { messages, onSend: (text: string) => setSaid((was) => [...was, text]) }
					: {})}
			/>
			{stopping.sheet}
		</>
	);
}
