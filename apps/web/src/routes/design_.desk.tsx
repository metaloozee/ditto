import { createFileRoute, Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useEffect, useRef, useState } from "react";

import { previewAccount } from "#/components/account.tsx";
import { type DeskDecision, type DeskRequest, Desk } from "#/components/desk.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import {
	type ComposerMode,
	QueuedBubble,
	SteeredBubble,
	UnsentNotice,
} from "#/components/model-access.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { MonogramFace, type TeamBot, WorkspaceView } from "#/components/workspace.tsx";
import type { Workspace } from "#/lib/workspace.ts";

const STATES = [
	"steer",
	"steered",
	"stopped",
	"too-long",
	"desk",
	"answered",
	"race",
	"empty",
] as const;
type State = (typeof STATES)[number];

const workspace: Workspace = {
	workspaceId: "ws-preview",
	chiefOfStaff: { id: "bot-preview", name: "Ditto" },
	computer: "running",
};

const teamBot = (name: string, role: string): TeamBot => ({
	id: name,
	name,
	role,
	face: <MonogramFace letter={name.charAt(0)} />,
});
const TEAM = [
	teamBot("Writer", "Drafts and ships posts"),
	teamBot("Researcher", "Reads vendor sites"),
	teamBot("Analyst", "Works the numbers"),
];
const face = (name: string) => ({
	id: name,
	name,
	face: TEAM.find((bot) => bot.name === name)?.face,
});
const DITTO = { id: workspace.chiefOfStaff.id, name: "Ditto", face: <DittoMark still /> };

const shell = (bot: string, command: string) => ({
	bot: `bot-${bot.toLowerCase()}`,
	action: { kind: "shell" as const, command },
	status: "pending" as const,
});

/** Five waiting, two of them the same command from Writer for different tasks, and four answered. */
const REQUESTS: readonly DeskRequest[] = [
	{
		id: "push",
		bot: DITTO,
		task: "Publish the pricing page",
		waited: 65,
		kind: "approval",
		approval: shell("Ditto", "git push origin feat/pricing-page"),
	},
	{
		id: "quote",
		bot: face("Analyst"),
		task: "Get Acme’s quote for 40 seats",
		conversation: { id: DITTO.id, name: DITTO.name },
		waited: 26,
		kind: "uncertain",
		uncertain: {
			command: 'curl -X POST https://forms.acme.example/quote -d "seats=40"',
			happened:
				"The quote request may already have reached Acme. It was sent at 1:51 PM and no reply came back.",
			risk: "Trying again could send Acme a second request.",
			status: "waiting",
		},
	},
	{
		id: "build-launch",
		bot: face("Writer"),
		task: "Ship the launch post",
		waited: 12,
		kind: "approval",
		approval: shell("Writer", "rm -rf dist && pnpm build"),
	},
	{
		id: "stripe",
		bot: face("Researcher"),
		task: "Compare vendor pricing",
		waited: 4,
		kind: "site",
		site: { host: "docs.stripe.com", status: "pending" },
	},
	{
		id: "build-changelog",
		bot: face("Writer"),
		task: "Fix the broken changelog link",
		waited: 2,
		kind: "approval",
		approval: shell("Writer", "rm -rf dist && pnpm build"),
	},
	{
		id: "hn",
		bot: face("Researcher"),
		task: "Summarise today’s Hacker News front page",
		waited: 3,
		kind: "site",
		site: { host: "news.ycombinator.com", status: "allowed", answer: { kind: "site" } },
		answered: { label: "news.ycombinator.com allowed", where: "conversation", at: "1:52 PM" },
	},
	{
		id: "tests",
		bot: face("Writer"),
		task: "Check the post builds",
		waited: 1,
		kind: "approval",
		approval: { ...shell("Writer", "pnpm test"), status: "used" },
		answered: { label: "Allowed once", where: "desk", at: "1:40 PM" },
	},
	{
		id: "slack",
		bot: DITTO,
		task: "Tell the team the post is up",
		waited: 9,
		kind: "approval",
		approval: {
			...shell("Ditto", "curl -X POST https://hooks.slack.example/T0/B0 -d @message.json"),
			status: "declined",
		},
		answered: { label: "Denied", where: "conversation", at: "12:58 PM" },
	},
	{
		id: "invoices",
		bot: face("Analyst"),
		task: "Pull last quarter’s invoices",
		conversation: { id: DITTO.id, name: DITTO.name },
		waited: 14,
		kind: "uncertain",
		uncertain: {
			command: "curl https://billing.example/api/invoices?quarter=Q3",
			happened: "The invoice export may already have started. No reply came back.",
			risk: "Trying again could start a second export.",
			status: "declined",
		},
		answered: { label: "Not tried again", where: "desk", at: "11:20 AM" },
	},
];

const NOW = "2:31 PM";

/** Applies an answer to a request, as the Workspace would keep it. */
function settle(
	request: DeskRequest,
	decision: DeskDecision,
	where: "desk" | "conversation",
): DeskRequest {
	if (request.kind === "approval" && decision.kind === "approval") {
		const given = decision.decision;
		const label =
			given === "decline" ? "Denied" : given === "always" ? "Always allowed" : "Allowed once";
		return {
			...request,
			answered: { label, where, at: NOW },
			approval: {
				...request.approval,
				status: given === "decline" ? "declined" : "used",
				always: given === "always",
			},
		};
	}
	if (request.kind === "site" && decision.kind === "site") {
		const refused = decision.answer.kind === "not-now";
		return {
			...request,
			answered: { label: refused ? "Not now" : `${request.site.host} allowed`, where, at: NOW },
			site: { ...request.site, status: refused ? "declined" : "allowed", answer: decision.answer },
		};
	}
	if (request.kind === "site" && decision.kind === "undo-site") {
		return {
			...request,
			answered: undefined,
			site: { host: request.site.host, status: "pending" },
		};
	}
	if (request.kind === "uncertain" && decision.kind === "uncertain") {
		return {
			...request,
			answered: {
				label: decision.decision === "once" ? "One more try" : "Not tried again",
				where,
				at: NOW,
			},
			uncertain: { ...request.uncertain, status: decision.decision },
		};
	}
	return request;
}

/** The other answer, as if it had reached the Workspace a moment before the owner's. */
function rival(decision: DeskDecision): DeskDecision {
	if (decision.kind === "approval") {
		return { kind: "approval", decision: decision.decision === "decline" ? "approve" : "decline" };
	}
	if (decision.kind === "site") {
		return {
			kind: "site",
			answer: decision.answer.kind === "not-now" ? { kind: "site" } : { kind: "not-now" },
		};
	}
	if (decision.kind === "uncertain") {
		return { kind: "uncertain", decision: decision.decision === "once" ? "declined" : "once" };
	}
	return decision;
}

export const Route = createFileRoute("/design_/desk")({
	head: () => ({ meta: [{ title: "Steering and the Desk prototype · Ditto" }] }),
	validateSearch: (search): { state: State } => ({
		state: STATES.find((state) => state === search.state) ?? "desk",
	}),
	component: DeskDesigns,
});

/** Steering and the Desk on sample data (#110), inside the real workspace. */
function DeskDesigns() {
	const { state } = Route.useSearch();
	return (
		<>
			<nav
				aria-label="Desk states"
				className="fixed end-3 top-3 z-40 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1 rounded-xl bg-popover p-1 shadow-md ring-1 ring-foreground/10 max-md:start-14"
			>
				<span className="w-10 ps-1.5 text-caption text-muted-foreground">State</span>
				{STATES.map((name) => (
					<Link
						key={name}
						to="/design/desk"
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

const ASK = "Build the launch post and publish it to the blog.";
const BEFORE = "On it. Installing the site’s dependencies with npm, then I’ll build it.";
const STEER = "Use pnpm, not npm. The lockfile is pnpm’s.";
const LATER = "Also add a link to the changelog at the end.";
/** The too-long state's limit, short enough that what Stop gave back runs past it. */
const TOO_LONG_LIMIT = 60;
const replyTo = (message: string) =>
	message === STEER
		? "Got it. Switching to pnpm: removing package-lock.json and running pnpm install."
		: "Got it. Doing that now.";

type Part = { kind: "reply" | "steer"; text: string };

const Received = ({ children }: { children: React.ReactNode }) => (
	<ConversationBubble>
		<ConversationContent>{children}</ConversationContent>
	</ConversationBubble>
);
const Sent = ({ children }: { children: React.ReactNode }) => (
	<ConversationBubble variant="sent">
		<ConversationContent>{children}</ConversationContent>
	</ConversationBubble>
);

/** Waits like a reply would, and stops waiting once the preview goes away. */
function useLater() {
	const timers = useRef<number[]>([]);
	useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);
	return (run: () => void, ms = 900) => {
		timers.current.push(window.setTimeout(run, ms));
	};
}

const ON_DESK: readonly State[] = ["desk", "answered", "race", "empty"];

function Preview({ state }: { state: State }) {
	const later = useLater();
	const [requests, setRequests] = useState<readonly DeskRequest[]>(
		state === "empty" ? REQUESTS.filter((request) => request.answered) : REQUESTS,
	);
	const [onDesk, setOnDesk] = useState(ON_DESK.includes(state));
	const [bot, setBot] = useState<string>();
	// The race state: the next answer from the Desk reaches the Workspace second.
	const raced = useRef(state === "race");

	// The answered state: Writer's launch build is answered in its conversation while the Desk is open.
	useEffect(() => {
		if (state !== "answered") return;
		const timer = window.setTimeout(
			() =>
				setRequests((was) =>
					was.map((request) =>
						// The Workspace takes the first answer: one from the Desk stands.
						request.id === "build-launch" && !request.answered
							? settle(request, { kind: "approval", decision: "always" }, "conversation")
							: request,
					),
				),
			1500,
		);
		return () => window.clearTimeout(timer);
	}, [state]);

	// The conversation: a running turn, the queue behind it, and where steers arrived.
	const [parts, setParts] = useState<readonly Part[]>(
		state === "steered"
			? [
					{ kind: "reply", text: BEFORE },
					{ kind: "steer", text: STEER },
					{ kind: "reply", text: replyTo(STEER) },
					{ kind: "reply", text: "Built. The post is live at /blog/launch." },
				]
			: [{ kind: "reply", text: BEFORE }],
	);
	const [queued, setQueued] = useState<readonly string[]>([]);
	const [mode, setMode] = useState<ComposerMode>(state === "steer" ? "running" : "ready");
	const backed = state === "stopped" || state === "too-long";
	const [stopped, setStopped] = useState(backed);
	const [draft, setDraft] = useState(backed ? `${STEER}\n${LATER}` : undefined);
	const [unsent, setUnsent] = useState(backed ? 2 : 0);
	// The too-long state: what Stop gave back runs past the field's limit, and the owner sends it.
	useEffect(() => {
		if (state !== "too-long") return;
		document.querySelector<HTMLTextAreaElement>("textarea[maxlength]")?.form?.requestSubmit();
	}, [state]);
	const [sent, setSent] = useState<readonly { message: string; reply?: string }[]>([]);

	const steer = (message: string) => {
		setParts((was) => [...was, { kind: "steer", text: message }]);
		later(() => setParts((was) => [...was, { kind: "reply", text: replyTo(message) }]));
	};
	const send = (message: string) => {
		setUnsent(0);
		// Sent, so it isn't put back in the field when the composer mounts again.
		setDraft(undefined);
		setSent((was) => [...was, { message }]);
		later(() =>
			setSent((was) =>
				was.map((one) => (one.message === message ? { message, reply: replyTo(message) } : one)),
			),
		);
	};

	const answer = async (id: string, decision: DeskDecision) => {
		await new Promise((done) => setTimeout(done, 350));
		const lost = raced.current && decision.kind !== "undo-site";
		raced.current = false;
		setRequests((was) =>
			was.map((request) => {
				if (request.id !== id) return request;
				// Answered in its conversation first: that answer stands, and the Desk's is reported.
				if (request.answered && decision.kind !== "undo-site") {
					const pressed = settle(request, decision, "desk").answered?.label;
					return { ...request, answered: { ...request.answered, lost: pressed } };
				}
				if (!lost) return settle(request, decision, "desk");
				const won = settle(request, rival(decision), "conversation");
				const pressed = settle(request, decision, "desk").answered?.label;
				return won.answered ? { ...won, answered: { ...won.answered, lost: pressed } } : won;
			}),
		);
		return undefined;
	};

	const pending = requests.filter((request) => !request.answered).length;
	const name = TEAM.find((one) => one.id === bot)?.name ?? "Ditto";
	return (
		<WorkspaceView
			account={previewAccount}
			workspace={workspace}
			sidebarPinned
			panelOpen={false}
			onPanelOpenChange={() => {}}
			onSignOut={() => {}}
			bots={TEAM}
			activeBot={bot}
			onSelectBot={(id) => {
				setBot(id);
				setOnDesk(false);
			}}
			desk={{ pending, open: onDesk, onOpen: () => setOnDesk(true) }}
			main={
				onDesk ? (
					<Desk
						requests={requests}
						onAnswer={answer}
						onReadList={async () => "Pasting a list isn’t in this preview."}
						onOpenConversation={(who) => {
							setOnDesk(false);
							setBot(TEAM.find((one) => one.id === who)?.id);
						}}
					/>
				) : undefined
			}
			composer={mode}
			onStop={() => {
				setMode("ready");
				setStopped(true);
				if (queued.length > 0) {
					setDraft(queued.join("\n"));
					setUnsent(queued.length);
					setQueued([]);
				}
			}}
			onSteer={steer}
			onSend={(message) => {
				if (mode === "running") setQueued((was) => [...was, message]);
				else send(message);
			}}
			draft={draft}
			maxLength={state === "too-long" ? TOO_LONG_LIMIT : undefined}
			dock={
				unsent > 0 ? (
					<UnsentNotice name={name} count={unsent} onDismiss={() => setUnsent(0)} />
				) : undefined
			}
			messages={
				<MessageScrollerItem messageId="turn">
					<Conversation>
						<Sent>{ASK}</Sent>
						{parts.map((part, index) =>
							part.kind === "reply" ? (
								<Received key={index}>{part.text}</Received>
							) : (
								<SteeredBubble key={index} name={name}>
									{part.text}
								</SteeredBubble>
							),
						)}
						{stopped && <span className="px-1 text-caption text-muted-foreground">Stopped</span>}
						{queued.map((message, index) => (
							<QueuedBubble
								key={index}
								onSteer={() => {
									setQueued((was) => was.filter((_, at) => at !== index));
									steer(message);
								}}
							>
								{message}
							</QueuedBubble>
						))}
						{sent.map(({ message, reply }) => (
							<div key={message} className="contents">
								<Sent>{message}</Sent>
								{reply && <Received>{reply}</Received>}
							</div>
						))}
					</Conversation>
				</MessageScrollerItem>
			}
		/>
	);
}
