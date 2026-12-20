/** The owner can watch a running desktop without sending input or extending its lifetime. */
import { Alert02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import * as React from "react";

import {
	BotScreens,
	ScreenCaption,
	ScreenTaken,
	ScreenWait as ScreenWaiting,
	ScreenWaitEnded,
} from "#/components/bot-screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { teamBotOf, type TeamBot } from "#/components/workspace.tsx";
import type { HeldScreen, ScreenWait } from "#/workspace-rpc.ts";

const RECONNECT_MS = 3_000;

/** Who holds the screens and who waits for one, as last read. */
interface Seats {
	screens: readonly HeldScreen[];
	waiting: readonly (ScreenWait & { since: number })[];
}
const NO_SEATS: Seats = { screens: [], waiting: [] };

/** The watched bot's screen went to another bot, or its wait ended without one. */
type Notice =
	| { bot: Holder; by: HeldScreen; why: "idle" | "released" }
	| { bot: Holder; by?: undefined };
type Holder = HeldScreen["bot"];

interface Watching {
	place: string;
	seats: Seats;
	/** The bot whose screen or wait the display shows. */
	bot?: string;
	/** The owner chose the shared browser, which stays while a bot here goes on using or awaiting a screen. */
	shared: boolean;
	notice?: Notice;
}

/** Those of `bots` on a screen, and those waiting for one. */
const inView = (seats: Seats, bots: readonly string[]) => ({
	screens: seats.screens.filter(({ bot }) => bots.includes(bot.id)),
	waits: seats.waiting.filter(({ bot, gaveUp }) => bots.includes(bot.id) && !gaveUp),
});

/** What to show once `place` or who holds the screens changed. `bots` are the ones in view. */
function watchNext(was: Watching, place: string, bots: readonly string[], seats: Seats): Watching {
	const { screens, waits } = inView(seats, bots);
	const listed = [...screens, ...waits].map(({ bot }) => bot.id);
	const same = was.place === place;
	const of = (id: string | undefined) => (seat: { bot: Holder }) => seat.bot.id === id;

	let notice = same ? was.notice : undefined;
	if (notice) {
		const { bot, by } = notice;
		const over =
			screens.some(of(bot.id)) ||
			(by
				? !seats.screens.some((held) => held.screen === by.screen && held.bot.id === by.bot.id)
				: waits.some(of(bot.id)));
		if (over) notice = undefined;
	} else if (same && was.bot) {
		const held = was.seats.screens.find(of(was.bot));
		const by = seats.screens.find(({ screen }) => screen === held?.screen);
		if (held && by?.after?.bot === was.bot && !screens.some(of(was.bot))) {
			notice = { bot: held.bot, by, why: by.after.why };
		}
		const waited = was.seats.waiting.find(of(was.bot));
		if (waited && !waited.gaveUp && seats.waiting.find(of(was.bot))?.gaveUp) {
			notice = { bot: waited.bot };
		}
	}
	// Alone in view, with no dock to say it, a bot that lost its screen and waits shows its wait.
	if (notice && bots.length === 1 && waits.length > 0) notice = undefined;

	const before = inView(was.seats, bots);
	const shared =
		same &&
		was.shared &&
		[...before.screens, ...before.waits].some(({ bot }) => listed.includes(bot.id));
	const stays = same && was.bot !== undefined && listed.includes(was.bot);
	const bot = notice || shared ? undefined : stays ? was.bot : listed[0];
	return { place, seats, bot, shared, notice };
}

/**
 * Whose screen the owner watches: the one held by the bot in view, or in a group thread by the
 * member they pick; or else the shared browser, where agent-browser works.
 */
export function LiveScreen({
	workspaceId,
	place,
	bots,
	team,
	onOpenBot,
	seats,
	filesLost,
	restarting,
	onRestart,
}: {
	workspaceId: string;
	/** The open conversation or group thread. */
	place: string;
	/** The conversation's bot, or the open group thread's members. */
	bots: readonly string[];
	team: readonly TeamBot[];
	onOpenBot: (id: string) => void;
	seats: Seats;
	filesLost: boolean;
} & React.ComponentProps<typeof FilesNotBack>) {
	const [connected, setConnected] = React.useState<number>();
	const members = bots.join();
	const [seenMembers, setSeenMembers] = React.useState(members);
	const [watching, setWatching] = React.useState(() =>
		watchNext({ place, seats: NO_SEATS, shared: false }, place, bots, seats),
	);
	if (watching.place !== place || watching.seats !== seats || seenMembers !== members) {
		setSeenMembers(members);
		setWatching(watchNext(watching, place, bots, seats));
	}
	const teamBot = teamBotOf(team);
	const watch = (bot: string) =>
		setWatching((was) => ({ ...was, bot, shared: false, notice: undefined }));
	const watchShared = () =>
		setWatching((was) => ({ ...was, bot: undefined, shared: true, notice: undefined }));

	const { notice } = watching;
	const { screens, waits } = inView(seats, bots);
	const held = seats.screens.find(({ bot }) => bot.id === watching.bot);
	const wait = waits.find(({ bot }) => bot.id === watching.bot);

	let view: string;
	let display: React.ReactNode;
	let caption: React.ReactNode;
	if (notice?.by) {
		const { bot, by, why } = notice;
		view = `taken-${bot.id}`;
		display = (
			<ScreenTaken
				bot={teamBot(bot)}
				by={teamBot(by.bot)}
				why={why}
				onWatch={() => (bots.includes(by.bot.id) ? watch(by.bot.id) : onOpenBot(by.bot.id))}
				onShared={watchShared}
			/>
		);
	} else if (notice) {
		view = `ended-${notice.bot.id}`;
		display = <ScreenWaitEnded bot={teamBot(notice.bot)} onShared={watchShared} />;
	} else if (wait && !held) {
		view = `wait-${wait.bot.id}`;
		display = (
			<LiveWait bot={teamBot(wait.bot)} holders={wait.holders.map(teamBot)} since={wait.since} />
		);
	} else {
		const screen = held?.screen ?? 0;
		const viewing = connected === screen;
		const whose = held ? `${held.bot.name}’s screen` : "Shared browser";
		view = held?.bot.id ?? "shared";
		display = (
			<div
				role="img"
				aria-label={held ? `${held.bot.name}’s screen, live` : "The shared browser, live"}
				className="size-full"
			>
				<LiveView workspaceId={workspaceId} screen={screen} onViewing={setConnected} />
			</div>
		);
		// Names the bot only where no dock does.
		const alone = screens.length + waits.length < 2;
		caption = (
			<ScreenCaption busy={!viewing}>
				{!viewing ? "Connecting…" : alone ? `${whose} · watching only` : "Watching only"}
			</ScreenCaption>
		);
	}
	return (
		<>
			{filesLost && <FilesNotBack restarting={restarting} onRestart={onRestart} />}
			<BotScreens
				screens={screens.map(({ bot }) => teamBot(bot))}
				waiting={waits.map(({ bot }) => teamBot(bot))}
				shown={watching.bot}
				onShow={watch}
				view={view}
				caption={caption}
			>
				{display}
			</BotScreens>
		</>
	);
}

/** The wait, counting on between status reads. */
function LiveWait({
	since,
	...wait
}: { since: number } & Omit<React.ComponentProps<typeof ScreenWaiting>, "waited">) {
	const read = () => Math.min(Math.max(Math.floor((Date.now() - since) / 1000), 0), 300);
	const [waited, setWaited] = React.useState(read);
	React.useEffect(() => {
		const timer = window.setInterval(() => setWaited(read()), 1_000);
		return () => window.clearInterval(timer);
	});
	return <ScreenWaiting {...wait} waited={waited} />;
}

function LiveView({
	workspaceId,
	screen,
	onViewing,
}: {
	workspaceId: string;
	screen: number;
	/** Told `screen` once it shows. A view leaving after the next one came takes back only its own. */
	onViewing: React.Dispatch<React.SetStateAction<number | undefined>>;
}) {
	const target = React.useRef<HTMLDivElement>(null);
	const [attempt, setAttempt] = React.useState(0);
	React.useEffect(() => {
		const element = target.current;
		if (!element) return;
		let rfb: { disconnect(): void } | undefined;
		let retry: number | undefined;
		let ended = false;
		const gone = () => onViewing((now) => (now === screen ? undefined : now));
		// Loaded on the client only: noVNC needs the DOM.
		void import("@novnc/novnc").then(({ default: RFB }) => {
			if (ended) return;
			const url = new URL(`/api/workspaces/${workspaceId}/computer/screen`, location.href);
			url.searchParams.set("screen", String(screen));
			url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
			const client = new RFB(element, url.href);
			client.viewOnly = true;
			client.scaleViewport = true;
			client.focusOnClick = false;
			client.background = "transparent";
			client.addEventListener("connect", () => onViewing(screen));
			client.addEventListener("disconnect", () => {
				if (ended) return;
				gone();
				retry = window.setTimeout(() => setAttempt((n) => n + 1), RECONNECT_MS);
			});
			rfb = client;
		});
		return () => {
			ended = true;
			window.clearTimeout(retry);
			rfb?.disconnect();
			gone();
		};
	}, [workspaceId, screen, attempt, onViewing]);
	return <div ref={target} className="size-full" />;
}

const STATUS_POLL_MS = 5_000;

function readStatus(answer: unknown) {
	if (typeof answer !== "object" || answer === null || !("computer" in answer)) return null;
	// The start didn't get the working files back, so this computer keeps nothing new (#90).
	const filesLost = "filesRestore" in answer && answer.filesRestore === "failed";
	const screens = "screens" in answer ? (answer.screens as HeldScreen[]) : [];
	const waiting = "waiting" in answer ? (answer.waiting as ScreenWait[]) : [];
	const now = Date.now();
	const seats: Seats = {
		screens,
		waiting: waiting.map((wait) => ({ ...wait, since: now - wait.waited * 1000 })),
	};
	return { running: answer.computer === "running", filesLost, seats };
}

/** Status reads only while the panel is open. A closed panel never starts a computer. */
export function useLiveScreen(workspaceId: string, initial: boolean, watching: boolean) {
	const [running, setRunning] = React.useState(initial);
	const [filesLost, setFilesLost] = React.useState(false);
	const [seats, setSeats] = React.useState(NO_SEATS);
	const [restarting, setRestarting] = React.useState(false);
	const [polls, setPolls] = React.useState(0);
	const at = (path: string) => `/api/workspaces/${workspaceId}${path}`;

	const read = React.useCallback(() => setPolls((n) => n + 1), []);
	React.useEffect(() => {
		if (!watching) return;
		let ended = false;
		const poll = async () => {
			try {
				const response = await fetch(`/api/workspaces/${workspaceId}/computer`);
				if (!response.ok || ended) return;
				const status = readStatus(await response.json());
				if (!status || ended) return;
				setRunning(status.running);
				setFilesLost(status.filesLost);
				setSeats(status.seats);
			} catch {
				// Kept as it was; the next read tries again.
			}
		};
		void poll();
		const timer = window.setInterval(() => void poll(), STATUS_POLL_MS);
		return () => {
			ended = true;
			window.clearInterval(timer);
		};
	}, [workspaceId, watching, polls]);

	/** A fresh computer, whose start tries the working files' backup again. */
	const restart = async () => {
		setRestarting(true);
		try {
			for (const step of ["stop", "start"]) {
				const response = await fetch(at(`/computer/${step}`), { method: "POST" });
				if (!response.ok) throw new Error(step);
			}
		} catch {
			toast({
				id: "restart",
				state: "error",
				message: "Couldn’t restart the computer",
				action: { label: "Try again", run: () => void restart() },
			});
		} finally {
			setRestarting(false);
			read();
		}
	};
	return { running, filesLost, seats, restarting, onRestart: () => void restart() };
}

function FilesNotBack({ restarting, onRestart }: { restarting: boolean; onRestart: () => void }) {
	return (
		<div role="status" className="flex min-h-7 items-center gap-2.5 px-1 pb-3">
			<span
				aria-hidden
				className="grid size-6 shrink-0 place-items-center rounded-full bg-destructive/15 text-destructive"
			>
				<HugeiconsIcon icon={Alert02Icon} className="size-3.5" />
			</span>
			<p className="min-w-0 flex-1 font-medium text-pretty">
				Your files didn’t come back, and new ones won’t be kept
			</p>
			<Button variant="outline" size="sm" loading={restarting} onClick={onRestart}>
				Restart
			</Button>
		</div>
	);
}
