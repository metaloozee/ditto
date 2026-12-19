import { createFileRoute } from "@tanstack/react-router";
import { LinearDots } from "loading-dev";
import { type ReactNode, useEffect, useState } from "react";

import {
	BotScreens,
	ScreenCaption,
	ScreenTaken,
	ScreenWait,
	ScreenWaitEnded,
} from "#/components/bot-screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { GroupThread, TeamBot } from "#/components/workspace.tsx";

import {
	ANALYST,
	botAt,
	DITTO,
	FULL_TEAM,
	Home,
	Messages,
	MockScreen,
	RESEARCHER,
	Said,
	StateNav,
	useHome,
	WRITER,
} from "./-sample.tsx";

const STATES = [
	"thread",
	"crowded",
	"passes",
	"nobody",
	"own",
	"taken",
	"released",
	"waiting",
	"ended",
] as const;
type State = (typeof STATES)[number];

export const Route = createFileRoute("/design_/screens")({
	head: () => ({ meta: [{ title: "Screens prototype · Ditto" }] }),
	validateSearch: (search): { state: State } => ({
		state: STATES.find((state) => state === search.state) ?? "thread",
	}),
	component: ScreenDesigns,
});

const PASSES_AFTER_MS = 1_800;

/** Whose screen the bot panel shows, and how it passes on or runs out, on sample data (#128). */
function ScreenDesigns() {
	const { state } = Route.useSearch();
	const inThread = state === "thread" || state === "crowded" || state === "passes";
	const [passes, setPasses] = useState(0);
	// By itself, as on a phone the open bot panel covers the button.
	useEffect(() => {
		if (state !== "passes") return;
		const timer = window.setTimeout(() => setPasses((was) => was + 1), PASSES_AFTER_MS);
		return () => window.clearTimeout(timer);
	}, [state]);
	return (
		<>
			<StateNav label="Screen states" to="/design/screens" states={STATES} state={state}>
				{inThread && (
					<Button
						variant="outline"
						size="xs"
						className="max-md:h-10"
						onClick={() => setPasses((was) => was + 1)}
					>
						Pass a screen on
					</Button>
				)}
			</StateNav>
			{inThread || state === "nobody" ? (
				<ThreadPreview key={state} state={state} passes={passes} />
			) : (
				<BotPreview key={state} state={state} />
			)}
		</>
	);
}

const PAGES = ["writer", "researcher", "analyst"] as const;

function Picture({ bot }: { bot?: TeamBot }) {
	return (
		<div
			role="img"
			aria-label={bot ? `${bot.name}’s screen, live` : "The shared browser, live"}
			className="size-full"
		>
			<MockScreen page={bot ? PAGES[FULL_TEAM.indexOf(bot) % PAGES.length]! : "shared"} />
		</div>
	);
}

/** Names the bot only where no dock does. */
const captionFor = (bot: TeamBot | undefined, alone: boolean) => (
	<ScreenCaption>
		{alone ? `${bot ? `${bot.name}’s screen` : "Shared browser"} · watching only` : "Watching only"}
	</ScreenCaption>
);

/** A thread with the whole team: the dock lists only bots on a screen or waiting for one. */
const THREAD: GroupThread = {
	id: "launch",
	name: "Launch week",
	members: [DITTO, ...FULL_TEAM],
};
const START = {
	thread: { on: 2, queue: 3 },
	crowded: { on: 6, queue: 4 },
	passes: { on: 2, queue: 1 },
	nobody: { on: 0, queue: 0 },
};

function ThreadPreview({ state, passes }: { state: keyof typeof START; passes: number }) {
	const { on, queue } = START[state];
	const home = useHome("launch");
	const [screens, setScreens] = useState<readonly TeamBot[]>(FULL_TEAM.slice(0, on));
	const [waiting, setWaiting] = useState<readonly TeamBot[]>(FULL_TEAM.slice(on, on + queue));
	const [shown, setShown] = useState<string | undefined>(screens[0]?.id);
	const [taken, setTaken] = useState<{ bot: TeamBot; by: TeamBot }>();
	const [seen, setSeen] = useState(passes);
	// The second screen passes on first, so the one being watched isn't always the one to go;
	// `passes` is about the one being watched.
	if (passes !== seen) {
		setSeen(passes);
		const slot = state === "passes" ? 0 : passes % screens.length;
		const [next, ...rest] = waiting;
		const leaves = screens[slot];
		if (next && leaves) {
			setScreens(screens.map((bot) => (bot === leaves ? next : bot)));
			setWaiting([...rest, leaves]);
			if (shown === leaves.id) {
				setTaken({ bot: leaves, by: next });
				setShown(undefined);
			}
		}
	}
	const show = (id: string) => {
		setTaken(undefined);
		setShown(id);
	};

	const inThread = home.place === "launch";
	const mine = (bots: readonly TeamBot[]) =>
		inThread ? bots : bots.filter((bot) => bot.id === home.place);
	const scoped = { screens: mine(screens), waiting: mine(waiting) };
	const bot = [...scoped.screens, ...scoped.waiting].find(
		({ id }) => id === (inThread ? shown : home.place),
	);
	const alone = scoped.screens.length + scoped.waiting.length < 2;
	let view = bot?.id ?? "shared";
	let display: ReactNode = <Picture bot={bot} />;
	let caption: ReactNode = captionFor(bot, alone);
	if (inThread && taken) {
		view = `taken-${taken.bot.id}`;
		caption = undefined;
		display = (
			<ScreenTaken
				{...taken}
				why="idle"
				onWatch={() => show(taken.by.id)}
				onShared={() => setTaken(undefined)}
			/>
		);
	} else if (bot && waiting.includes(bot)) {
		view = `wait-${bot.id}`;
		caption = undefined;
		display = <ScreenWait bot={bot} holders={screens} waited={80} />;
	}
	return (
		<Home
			home={home}
			bots={FULL_TEAM}
			threads={[THREAD]}
			screen={
				<BotScreens {...scoped} shown={bot?.id} onShow={show} view={view} caption={caption}>
					{display}
				</BotScreens>
			}
		/>
	);
}

/** One bot's own conversation: no dock, only its screen or why there is none. */
function BotPreview({ state }: { state: "own" | "taken" | "released" | "waiting" | "ended" }) {
	const home = useHome("writer");
	const [passed, setPassed] = useState(false);
	const [shared, setShared] = useState(false);
	const [waited, setWaited] = useState(80);
	useEffect(() => {
		const passing = window.setTimeout(() => setPassed(true), PASSES_AFTER_MS);
		const ticking = window.setInterval(() => setWaited((was) => Math.min(was + 1, 300)), 1_000);
		return () => {
			window.clearTimeout(passing);
			window.clearInterval(ticking);
		};
	}, []);
	const here = home.place === "writer";
	const waiting = here && state === "waiting";
	const passing = state === "taken" || state === "released";
	const holds =
		home.place === "researcher" ||
		home.place === "analyst" ||
		(here && (state === "own" || (passing && !passed)));

	let view = "shared";
	let display: ReactNode = <Picture />;
	let caption: ReactNode = captionFor(undefined, true);
	if (holds) {
		view = home.place;
		display = <Picture bot={botAt(home.place)} />;
		caption = captionFor(botAt(home.place), true);
	} else if (here && !shared && passing) {
		view = "taken";
		caption = undefined;
		display = (
			<ScreenTaken
				bot={WRITER}
				by={ANALYST}
				why={state === "taken" ? "idle" : "released"}
				onWatch={() => home.setPlace("analyst")}
				onShared={() => setShared(true)}
			/>
		);
	} else if (here && !shared) {
		view = state;
		caption = undefined;
		display = waiting ? (
			<ScreenWait bot={WRITER} holders={[RESEARCHER, ANALYST]} waited={waited} />
		) : (
			<ScreenWaitEnded bot={WRITER} onShared={() => setShared(true)} />
		);
	}
	return (
		<Home
			home={home}
			screen={
				<BotScreens screens={[]} waiting={[]} onShow={() => {}} view={view} caption={caption}>
					{display}
				</BotScreens>
			}
			composer={waiting ? "running" : "ready"}
			messages={
				here && (waiting || state === "ended") ? (
					<Messages>
						<Said you>Lay out the pricing table in the CMS.</Said>
						<Said>The copy is ready. I’ll open the CMS and lay out the table.</Said>
						{waiting ? (
							<span className="ps-1 text-muted-foreground">
								<LinearDots size={14} color="currentColor" />
							</span>
						) : (
							<Said>
								Every screen was busy, so I wrote the table as HTML instead. It’s in
								posts/pricing.html. Ask me again later and I’ll put it in the CMS.
							</Said>
						)}
					</Messages>
				) : undefined
			}
		/>
	);
}
