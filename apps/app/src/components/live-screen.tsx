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
import type { ComputerPower, PowerMove } from "#/components/computer-power.tsx";
import { Button } from "#/components/ui/button.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { teamBotOf, type TeamBot } from "#/components/workspace.tsx";
import { useNow } from "#/hooks/use-now.ts";
import { usePolling } from "#/hooks/use-polling.ts";
import type { HeldScreen, ScreenWait, StopLoss } from "#/workspace-rpc.ts";

const RECONNECT_MS = 3_000;

interface Seats {
	screens: readonly HeldScreen[];
	waiting: readonly (ScreenWait & { since: number })[];
}
const NO_SEATS: Seats = { screens: [], waiting: [] };

type Notice =
	| { bot: Holder; by: HeldScreen; why: "idle" | "released" }
	| { bot: Holder; by?: undefined };
type Holder = HeldScreen["bot"];

interface Watching {
	place: string;
	seats: Seats;
	bot?: string;
	shared: boolean;
	notice?: Notice;
}

const inView = (seats: Seats, bots: readonly string[]) => ({
	screens: seats.screens.filter(({ bot }) => bots.includes(bot.id)),
	waits: seats.waiting.filter(({ bot, gaveUp }) => bots.includes(bot.id) && !gaveUp),
});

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

export function LiveScreen({
	workspaceId,
	place,
	bots,
	team,
	onOpenBot,
	seats,
	filesLost,
	moving,
	onRestart,
}: {
	workspaceId: string;
	place: string;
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
		const alone = screens.length + waits.length < 2;
		caption = (
			<ScreenCaption busy={!viewing}>
				{!viewing ? "Connecting…" : alone ? `${whose} · watching only` : "Watching only"}
			</ScreenCaption>
		);
	}
	return (
		<>
			{filesLost && <FilesNotBack moving={moving} onRestart={onRestart} />}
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

function LiveWait({
	since,
	...wait
}: { since: number } & Omit<React.ComponentProps<typeof ScreenWaiting>, "waited">) {
	const now = useNow(1_000);
	const waited = Math.min(Math.max(Math.floor((now - since) / 1000), 0), 300);
	return <ScreenWaiting {...wait} waited={waited} />;
}

function LiveView({
	workspaceId,
	screen,
	onViewing,
}: {
	workspaceId: string;
	screen: number;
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
	const filesLost = "filesRestore" in answer && answer.filesRestore === "failed";
	const screens = "screens" in answer ? (answer.screens as HeldScreen[]) : [];
	const waiting = "waiting" in answer ? (answer.waiting as ScreenWait[]) : [];
	const now = Date.now();
	const seats: Seats = {
		screens,
		waiting: waiting.map((wait) => ({ ...wait, since: now - wait.waited * 1000 })),
	};
	const starting = "starting" in answer && answer.starting === true;
	return { running: answer.computer === "running", starting, filesLost, seats };
}

const LOSSES: readonly StopLoss[] = ["work", "files"];

function readLosing(answer: unknown): StopLoss[] | null {
	if (typeof answer !== "object" || answer === null || !("losing" in answer)) return null;
	const { losing } = answer;
	return Array.isArray(losing) ? LOSSES.filter((loss) => losing.includes(loss)) : null;
}

const MOVE_FAILED: Record<PowerMove, string> = {
	starting: "Couldn’t start the computer",
	stopping: "Couldn’t stop the computer",
	restarting: "Couldn’t restart the computer",
};

export function useLiveScreen(workspaceId: string, initial: boolean, watching: boolean) {
	const [running, setRunning] = React.useState(initial);
	const [filesLost, setFilesLost] = React.useState(false);
	const [seats, setSeats] = React.useState(NO_SEATS);
	const [startingElsewhere, setStartingElsewhere] = React.useState(false);
	const underWay = React.useRef(false);
	const [asked, setAsked] = React.useState<PowerMove>();
	const [losing, setLosing] = React.useState<readonly StopLoss[]>([]);
	const [confirming, setConfirming] = React.useState(false);
	const at = (path: string) => `/api/workspaces/${workspaceId}${path}`;

	if (confirming && !(watching && running)) setConfirming(false);
	const show = (status: NonNullable<ReturnType<typeof readStatus>>) => {
		setRunning(status.running);
		setStartingElsewhere(status.starting);
		setFilesLost(status.filesLost);
		setSeats(status.seats);
	};
	const { readNow, dropReadsUnderWay } = usePolling({
		read: async () => {
			const response = await fetch(at("/computer")).catch(() => null);
			if (!response?.ok) return null;
			return readStatus(await response.json().catch(() => null));
		},
		onAnswer: show,
		everyMs: STATUS_POLL_MS,
		enabled: watching,
		subject: workspaceId,
	});

	const moving = asked ?? (startingElsewhere ? "starting" : undefined);
	const move = async (how: PowerMove, steps: readonly string[]) => {
		if (underWay.current) return;
		underWay.current = true;
		let failed = false;
		setAsked(how);
		setConfirming(false);
		try {
			let answer: unknown;
			for (const step of steps) {
				const response = await fetch(at(`/computer/${step}`), { method: "POST" });
				answer = await response.json().catch(() => null);
				const kept = response.status === 409 ? readLosing(answer) : null;
				if (kept) {
					setLosing(kept);
					setConfirming(true);
					return;
				}
				if (!response.ok) throw new Error(step);
			}
			const status = readStatus(answer);
			if (!status) throw new Error("The computer answered without its status");
			dropReadsUnderWay();
			show(status);
		} catch {
			failed = true;
			await readNow();
		} finally {
			underWay.current = false;
			setAsked(undefined);
		}
		if (failed) {
			toast({
				id: "computer-power",
				state: "error",
				message: MOVE_FAILED[how],
				action: { label: "Try again", run: () => void move(how, steps) },
			});
		}
	};
	const power: ComputerPower = {
		moving,
		confirming,
		losing,
		onStart: () => void move("starting", ["start"]),
		onStop: () => void move("stopping", ["stop?unless=losing"]),
		onStopAnyway: () => void move("stopping", ["stop"]),
		onKeepRunning: () => setConfirming(false),
	};
	return {
		running,
		filesLost,
		seats,
		power,
		moving,
		onRestart: () => void move("restarting", ["stop", "start"]),
	};
}

function FilesNotBack({
	moving,
	onRestart,
}: {
	moving: PowerMove | undefined;
	onRestart: () => void;
}) {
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
			<Button
				variant="outline"
				size="sm"
				loading={moving === "restarting"}
				disabled={moving !== undefined}
				onClick={onRestart}
			>
				Restart
			</Button>
		</div>
	);
}
