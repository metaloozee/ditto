/**
 * How the owner watches a bot's screen, takes it over, and hands it back, plus the sign-in request
 * and the published deliverable in the conversation (#84). /design/computer drives them through a
 * scripted scenario; `LiveScreen` is the real screen, watched live (#85).
 */
import {
	Alert02Icon,
	ArrowTurnBackwardIcon,
	ComputerIcon,
	ComputerTerminal01Icon,
	Cursor01Icon,
	Download04Icon,
	Folder01Icon,
	GitCompareIcon,
	KeyboardIcon,
	Login03Icon,
	SmartPhone01Icon,
	Tick02Icon,
	ViewIcon,
	WifiDisconnected01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { Ring } from "loading-dev";
import * as React from "react";

import { Actions, Morph } from "#/components/site-request.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConversationBubble, ConversationContent } from "#/components/ui/conversation.tsx";
import { Drawer, DrawerContent, DrawerTitle } from "#/components/ui/drawer.tsx";
import { ComputerBadge } from "#/components/workspace.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";

/**
 * Who has the screen. `waiting` is the owner asking for control while Ditto's screen work drains;
 * `control` is this device holding input. `held` and `elsewhere` both mean the owner keeps control
 * but this page can't type: no device has input, or another of the owner's devices does.
 */
export type Control =
	| "off"
	| "watching"
	| "asking"
	| "waiting"
	| "control"
	| "held"
	| "elsewhere"
	| "lost"
	| "checking";

/** Why control is on hold with no device typing. */
export type HeldBecause = "disconnected" | "restarted";

/** The page the screen shows: the stand-in site's sign-in, or the work behind it. */
export type Page = "login" | "work";

export interface ScreenModel {
	control: Control;
	held: HeldBecause;
	page: Page;
	/** The owner holds control through a restart, so the stage stays open. */
	ownerHolds: boolean;
}

export interface ScreenActions {
	onTakeOver: () => void;
	onCancel: () => void;
	onHandBack: () => void;
	onReclaim: () => void;
	/** The stand-in site's sign-in form was submitted on the screen. */
	onSignIn: () => void;
}

export const HOST = "app.acme.example";
const BOT = "Ditto";

/** Whether the owner, not the bot, is the one the screen is waiting on or belongs to. */
const OWNERS: readonly Control[] = ["waiting", "control", "held", "elsewhere"];
export const ownerHas = (screen: ScreenModel) =>
	OWNERS.includes(screen.control) || (screen.control === "lost" && screen.ownerHolds);

const running = (control: Control) => control !== "off";

/** Why this page can't use the screen, in the states that block it; the action says what's next. */
function blocked(screen: ScreenModel): string | undefined {
	switch (screen.control) {
		case "held":
			return screen.held === "disconnected"
				? "This page lost its connection"
				: "Our computer restarted";
		case "elsewhere":
			return "In control on another device";
		case "lost":
			return "Restarting our computer";
		default:
			return undefined;
	}
}

/** The badge at the start of the bot panel: says who has control, never by colour alone. */
export function ScreenBadge({ screen }: { screen: ScreenModel }) {
	switch (screen.control) {
		case "off":
		case "watching":
		case "asking":
		case "checking":
			return <ComputerBadge running={running(screen.control)} />;
		case "waiting":
		case "lost":
			return (
				<Badge variant="secondary">
					<Ring size={10} color="currentColor" />
					{screen.control === "waiting" ? "Getting control" : "Restarting"}
				</Badge>
			);
		case "control":
			return (
				<Badge>
					<HugeiconsIcon icon={KeyboardIcon} className="size-3" />
					You have control
				</Badge>
			);
		case "held":
		case "elsewhere":
			return (
				<Badge variant="outline">
					<HugeiconsIcon
						icon={screen.control === "held" ? WifiDisconnected01Icon : SmartPhone01Icon}
						className="size-3"
					/>
					{screen.control === "held" ? "Control on hold" : "On another device"}
				</Badge>
			);
	}
}

/* ------------------------------------------------------------------------------------------ */
/* The screen itself                                                                          */
/* ------------------------------------------------------------------------------------------ */

/** The size the stand-in site is drawn at; the display scales it down to fit, as a stream would. */
const NATIVE = { width: 960, height: 540 };

/**
 * A bot's screen in its bezel, showing `children`. The screen takes input only while this page
 * has control; otherwise it's inert, as the server would refuse the input anyway.
 */
function Display({
	screen,
	overlay,
	label,
	children,
}: {
	screen: ScreenModel;
	overlay?: React.ReactNode;
	/** Names the screen for assistive technology, when it shows something real. */
	label?: string;
	children: React.ReactNode;
}) {
	const live = screen.control === "control";
	const dim = !live && screen.control !== "watching" && screen.control !== "checking";
	return (
		<div
			className={cn(
				"bg-linear-to-b from-muted to-card p-1.5 ring-1 transition-[box-shadow] duration-200 ease-out rounded-2xl",
				// Having control is the one state that lights the frame, with the label in the badge.
				live ? "ring-2 ring-foreground/70" : "ring-foreground/10",
			)}
		>
			<div
				role={label ? "img" : undefined}
				aria-label={label}
				className="relative aspect-video overflow-hidden rounded-xl bg-sidebar [box-shadow:var(--screen-inset)]"
			>
				{screen.control === "off" ? (
					<div className="grid size-full place-items-center bg-[radial-gradient(circle,var(--color-border)_1px,transparent_1px)] bg-size-[14px_14px] text-muted-foreground">
						{/* The badge above says it's stopped; the screen only shows it's dark. */}
						<span className="grid size-10 place-items-center rounded-full bg-card ring-1 ring-foreground/10">
							<HugeiconsIcon icon={ComputerIcon} className="size-5" />
						</span>
					</div>
				) : (
					<div
						inert={!live}
						aria-hidden={!live}
						className={cn(
							"absolute inset-0 transition-[opacity,filter] duration-200 ease-out",
							dim && "opacity-40 blur-[1px]",
							screen.control === "lost" && "opacity-0",
						)}
					>
						{children}
					</div>
				)}
				{overlay}
			</div>
		</div>
	);
}

/** The stand-in site at its native size, scaled down to fit the screen, as the live view is. */
function ScaledStandIn({ screen, onSignIn }: { screen: ScreenModel; onSignIn: () => void }) {
	const frame = React.useRef<HTMLDivElement>(null);
	const [scale, setScale] = React.useState(0.36);
	React.useLayoutEffect(() => {
		const element = frame.current;
		if (!element) return;
		const observer = new ResizeObserver(() => setScale(element.clientWidth / NATIVE.width));
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	return (
		<div ref={frame} className="size-full">
			<div
				className="absolute start-0 top-0 origin-top-left rtl:origin-top-right"
				style={{ width: NATIVE.width, height: NATIVE.height, scale }}
			>
				<StandInSite page={screen.page} onSignIn={onSignIn} />
			</div>
			{(screen.control === "watching" || screen.control === "checking") && (
				<BotPointer page={screen.page} />
			)}
		</div>
	);
}

/**
 * Not Ditto's interface: a stand-in for whatever site the bot has open, drawn in fixed neutrals
 * so it reads as someone else's page inside the screen.
 */
function StandInSite({ page, onSignIn }: { page: Page; onSignIn: () => void }) {
	return (
		<div className="flex size-full flex-col bg-zinc-100 text-[15px] text-zinc-900">
			<div className="flex h-10 items-center gap-3 border-b border-zinc-300 bg-zinc-200 px-4">
				<span className="flex gap-1.5">
					<span className="size-3 rounded-full bg-zinc-400" />
					<span className="size-3 rounded-full bg-zinc-400" />
					<span className="size-3 rounded-full bg-zinc-400" />
				</span>
				<span className="flex-1 rounded-md bg-white px-3 py-1 font-mono text-[13px] text-zinc-600">
					{HOST}/{page === "login" ? "login" : "pipeline"}
				</span>
			</div>
			{page === "login" ? (
				<div className="grid flex-1 place-items-center">
					<form
						className="flex w-80 flex-col gap-3 rounded-lg bg-white p-6 shadow-sm ring-1 ring-zinc-200"
						onSubmit={(event) => {
							event.preventDefault();
							onSignIn();
						}}
					>
						<p className="text-lg font-semibold">Sign in to Acme</p>
						<p className="text-[13px] text-zinc-500">Your session expired. Sign in again.</p>
						<label className="flex flex-col gap-1 text-[13px]">
							Email
							<input
								type="email"
								defaultValue="sam@northwind.example"
								className="rounded-md border border-zinc-300 px-2 py-1.5 text-[15px]"
							/>
						</label>
						<label className="flex flex-col gap-1 text-[13px]">
							Password
							<input
								type="password"
								className="rounded-md border border-zinc-300 px-2 py-1.5 text-[15px]"
							/>
						</label>
						<button
							type="submit"
							className="mt-1 rounded-md bg-zinc-900 py-2 text-[14px] font-medium text-white"
						>
							Sign in
						</button>
					</form>
				</div>
			) : (
				<div className="flex flex-1 flex-col gap-3 p-6">
					<p className="text-lg font-semibold">Pipeline · Q3</p>
					<div className="flex flex-col overflow-hidden rounded-lg bg-white ring-1 ring-zinc-200">
						{[
							"Globex renewal",
							"Initech seats",
							"Umbrella pilot",
							"Hooli expansion",
							"Stark audit",
						].map((deal, index) => (
							<div
								key={deal}
								className="flex justify-between border-b border-zinc-100 px-4 py-2.5 last:border-0"
							>
								<span>{deal}</span>
								<span className="text-zinc-500 tabular-nums">${(index + 2) * 17}k</span>
							</div>
						))}
					</div>
				</div>
			)}
		</div>
	);
}

/** Where the bot is pointing while it works; hidden whenever the owner has the screen. */
function BotPointer({ page }: { page: Page }) {
	return (
		<span
			aria-hidden
			className="absolute text-foreground drop-shadow transition-[inset] duration-700 ease-out-strong motion-reduce:transition-none"
			style={
				page === "login"
					? { insetInlineStart: "52%", top: "64%" }
					: { insetInlineStart: "40%", top: "44%" }
			}
		>
			<HugeiconsIcon icon={Cursor01Icon} className="size-4 fill-background" />
		</span>
	);
}

/** The bot panel's tiles, unchanged by take-over. */
function Tiles() {
	return (
		<div className="grid grid-cols-3 gap-2">
			{[
				{ label: "Terminal", icon: ComputerTerminal01Icon },
				{ label: "Files", icon: Folder01Icon },
				{ label: "Changes", icon: GitCompareIcon },
			].map(({ label, icon }) => (
				<Button key={label} variant="outline" className="h-auto flex-col gap-1.5 py-3" disabled>
					<HugeiconsIcon icon={icon} className="size-5" />
					<span className="text-caption">{label}</span>
				</Button>
			))}
		</div>
	);
}

/**
 * The one action each state offers, as a pill so its corners stay concentric with the bar and
 * the card it sits in. Take over is never primary: while the bot works it's a choice, and when a
 * site asks, the request card in the conversation holds the view's one primary Take over.
 */
function ScreenAction({ screen, actions }: { screen: ScreenModel; actions: ScreenActions }) {
	const pill = { size: "sm", className: "rounded-full" } as const;
	switch (screen.control) {
		// Asked, the chat holds Take over, so the owner reads who shares the login before signing in.
		case "watching":
			return (
				<Button variant="secondary" {...pill} onClick={actions.onTakeOver}>
					Take over
				</Button>
			);
		case "waiting":
			return (
				<Button variant="ghost" {...pill} onClick={actions.onCancel}>
					Cancel
				</Button>
			);
		case "control":
			return (
				<Button {...pill} onClick={actions.onHandBack}>
					<HugeiconsIcon icon={ArrowTurnBackwardIcon} data-icon="inline-start" />
					Hand back
				</Button>
			);
		case "held":
		case "elsewhere":
			return (
				<Button {...pill} onClick={actions.onReclaim}>
					Take control here
				</Button>
			);
		default:
			return null;
	}
}

/** A spinner beside the states that are on their way somewhere. */
const pending = (control: Control) =>
	control === "waiting" || control === "lost" || control === "checking";

/**
 * The screen in the bot panel with its controls on it, like a video player's: a pill bar along the
 * bottom while the screen works, and a card in the centre when this page can't use it.
 */
export function ComputerScreen({ screen, ...actions }: { screen: ScreenModel } & ScreenActions) {
	const blocking = blocked(screen);
	const overlay =
		screen.control === "off" ? null : blocking ? (
			<div className="absolute inset-0 grid place-items-center p-3">
				{/* 12px around a pill button: the card's 22px corners stay concentric with it. */}
				<div
					role="status"
					className="flex max-w-64 flex-col items-center gap-3 rounded-[1.375rem] bg-popover/95 p-3 text-center shadow-md ring-1 ring-foreground/10"
				>
					<p className="px-1 pt-1 text-caption font-medium text-pretty">{blocking}</p>
					<ScreenAction screen={screen} actions={actions} />
				</div>
			</div>
		) : (
			<div className="absolute inset-x-2 bottom-2 flex items-center gap-2 rounded-full bg-popover/95 p-1 ps-3 shadow-md ring-1 ring-foreground/10">
				<span
					role="status"
					className="flex min-h-7 min-w-0 flex-1 items-center gap-1.5 text-caption"
				>
					{pending(screen.control) ? (
						<Ring size={12} color="currentColor" />
					) : (
						<HugeiconsIcon
							icon={
								screen.control === "control"
									? KeyboardIcon
									: screen.control === "asking"
										? Login03Icon
										: ViewIcon
							}
							className="size-3.5 shrink-0 text-muted-foreground"
						/>
					)}
					<span className="truncate">{BAR[screen.control]}</span>
				</span>
				<ScreenAction screen={screen} actions={actions} />
			</div>
		);
	return (
		<>
			<Display screen={screen} overlay={overlay}>
				<ScaledStandIn screen={screen} onSignIn={actions.onSignIn} />
			</Display>
			<Tiles />
		</>
	);
}

/** How long a dropped live view waits before it connects again. */
const RECONNECT_MS = 3_000;

/**
 * The bot's real screen in the bot panel (#85): its display, watched live and view-only while the
 * computer runs, the stopped screen otherwise. Watching never changes the screen: the client sends
 * no input, and the server's view drops any it is sent.
 */
export function LiveScreen({ workspaceId, running }: { workspaceId: string; running: boolean }) {
	const [viewing, setViewing] = React.useState(false);
	const screen: ScreenModel = { ...WATCHING, control: running ? "watching" : "off" };
	return (
		<>
			<Display
				screen={screen}
				label={running ? `${BOT}’s screen, live` : undefined}
				overlay={
					running && (
						<div className="absolute inset-x-2 bottom-2 flex items-center gap-2 rounded-full bg-popover/95 p-1 ps-3 shadow-md ring-1 ring-foreground/10">
							<span
								role="status"
								className="flex min-h-7 min-w-0 flex-1 items-center gap-1.5 text-caption"
							>
								{viewing ? (
									<HugeiconsIcon
										icon={ViewIcon}
										className="size-3.5 shrink-0 text-muted-foreground"
									/>
								) : (
									<Ring size={12} color="currentColor" />
								)}
								<span className="truncate">{BAR.watching}</span>
							</span>
						</div>
					)
				}
			>
				{running && <LiveView workspaceId={workspaceId} onViewing={setViewing} />}
			</Display>
			<Tiles />
		</>
	);
}

const WATCHING: ScreenModel = {
	control: "watching",
	held: "disconnected",
	page: "work",
	ownerHolds: false,
};

/** noVNC drawing the workspace's screen socket into this element, scaled to fit, input off. */
function LiveView({
	workspaceId,
	onViewing,
}: {
	workspaceId: string;
	onViewing: (viewing: boolean) => void;
}) {
	const target = React.useRef<HTMLDivElement>(null);
	const [attempt, setAttempt] = React.useState(0);
	React.useEffect(() => {
		const element = target.current;
		if (!element) return;
		let rfb: { disconnect(): void } | undefined;
		let retry: number | undefined;
		let ended = false;
		// Loaded on the client only: noVNC needs the DOM.
		void import("@novnc/novnc").then(({ default: RFB }) => {
			if (ended) return;
			const url = new URL(`/api/workspaces/${workspaceId}/computer/screen`, location.href);
			url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
			const client = new RFB(element, url.href);
			client.viewOnly = true;
			client.scaleViewport = true;
			client.focusOnClick = false;
			client.background = "transparent";
			client.addEventListener("connect", () => onViewing(true));
			client.addEventListener("disconnect", () => {
				onViewing(false);
				if (!ended) retry = window.setTimeout(() => setAttempt((n) => n + 1), RECONNECT_MS);
			});
			rfb = client;
		});
		return () => {
			ended = true;
			window.clearTimeout(retry);
			rfb?.disconnect();
			onViewing(false);
		};
	}, [workspaceId, attempt, onViewing]);
	return <div ref={target} className="size-full" />;
}

/** How often the panel reads whether the computer runs. Reading never starts or holds it. */
const STATUS_POLL_MS = 5_000;

/** Whether the workspace's computer runs, read from its status while `watching`. */
export function useComputerRunning(workspaceId: string, initial: boolean, watching: boolean) {
	const [running, setRunning] = React.useState(initial);
	React.useEffect(() => {
		if (!watching) return;
		let ended = false;
		const read = async () => {
			try {
				const response = await fetch(`/api/workspaces/${workspaceId}/computer`);
				if (!response.ok || ended) return;
				const status: unknown = await response.json();
				setRunning(
					typeof status === "object" &&
						status !== null &&
						"computer" in status &&
						status.computer === "running",
				);
			} catch {
				// Kept as it was; the next read tries again.
			}
		};
		void read();
		const timer = window.setInterval(() => void read(), STATUS_POLL_MS);
		return () => {
			ended = true;
			window.clearInterval(timer);
		};
	}, [workspaceId, watching]);
	return running;
}

/** What the bar says in the states that don't block the screen. */
const BAR: Record<Control, string> = {
	off: "",
	watching: "Watching only",
	asking: "Sign-in needed",
	waiting: "Getting control…",
	control: "You have control",
	held: "",
	elsewhere: "",
	lost: "",
	checking: `${BOT} is checking the screen`,
};

/* ------------------------------------------------------------------------------------------ */
/* The sign-in request in the conversation                                                    */
/* ------------------------------------------------------------------------------------------ */

/** Where the request stands: asked, answered with Not now, or finished with a hand-back. */
export type RequestStatus = "pending" | "declined" | "done";

const AUTHORITY = `Any bot that can use the terminal can act on ${HOST} as you, until you sign out there.`;

/**
 * The bot asking the owner to sign in, as one message: what it needs, then the answer under it.
 * Take over first shows who shares the login, in the bubble on a wide screen and in the bottom
 * drawer on a phone.
 */
export function SignInRequest({
	status,
	screen,
	actions,
	onNotNow,
	onAskAgain,
}: {
	status: RequestStatus;
	screen: ScreenModel;
	actions: ScreenActions;
	onNotNow: () => void;
	onAskAgain: () => void;
}) {
	const narrow = useIsMobile();
	const [confirming, setConfirming] = React.useState(false);
	const taken = status === "pending" && screen.control !== "asking";
	const asking = status === "pending" && !taken;
	const id =
		status !== "pending" ? status : taken ? screen.control : confirming ? "confirm" : "ask";
	const takeOver = () => {
		setConfirming(false);
		actions.onTakeOver();
	};

	const confirm = (inDrawer: boolean) => (
		<div className="flex flex-col gap-3">
			{inDrawer ? (
				<DrawerTitle className="text-heading">Logins here are shared</DrawerTitle>
			) : (
				<p className="font-semibold">Logins here are shared</p>
			)}
			<p className="text-pretty">{AUTHORITY}</p>
			<Actions narrow={narrow}>
				<Button onClick={takeOver}>Take over</Button>
				<Button variant="ghost" onClick={() => setConfirming(false)}>
					Back
				</Button>
			</Actions>
		</div>
	);

	return (
		<>
			<ConversationBubble className="max-w-md">
				<ConversationContent
					role="region"
					aria-label={`Sign-in request for ${HOST}`}
					className="p-0"
				>
					{/* Only the question needs the reason; once answered, the outcome stands alone. */}
					{asking && (
						<p className="px-4 pt-2.5">
							<span className="font-mono text-[0.75rem]">{HOST}</span> wants me to sign in again.
						</p>
					)}
					<Morph id={id}>
						<div className={cn("px-4", asking ? "pt-3 pb-3" : "py-2")}>
							{status === "declined" ? (
								<Outcome tone="muted" title="Not signed in">
									<Button variant="outline" size="sm" onClick={onAskAgain}>
										Sign in
									</Button>
								</Outcome>
							) : status === "done" ? (
								<Outcome tone="success" title="Handed back" />
							) : taken ? (
								<Taken screen={screen} actions={actions} />
							) : confirming && !narrow ? (
								confirm(false)
							) : (
								<Actions narrow={narrow}>
									<Button onClick={() => setConfirming(true)}>Take over</Button>
									<Button variant="ghost" onClick={onNotNow}>
										Not now
									</Button>
								</Actions>
							)}
						</div>
					</Morph>
				</ConversationContent>
			</ConversationBubble>
			{narrow && (
				<Drawer open={confirming && !taken} onOpenChange={(open) => !open && setConfirming(false)}>
					<DrawerContent>{confirm(true)}</DrawerContent>
				</Drawer>
			)}
		</>
	);
}

/** The answer while the owner holds the screen: the same state as the panel, from the chat. */
function Taken({ screen, actions }: { screen: ScreenModel; actions: ScreenActions }) {
	switch (screen.control) {
		case "checking":
			return <Outcome tone="pending" title="Handed back" />;
		case "waiting":
			return (
				<Outcome tone="pending" title="Getting control">
					<Button variant="ghost" size="sm" onClick={actions.onCancel}>
						Cancel
					</Button>
				</Outcome>
			);
		case "control":
			return (
				<Outcome tone="control" title="You have control">
					<Button variant="outline" size="sm" onClick={actions.onHandBack}>
						Hand back
					</Button>
				</Outcome>
			);
		case "held":
		case "elsewhere":
			return (
				<Outcome tone="muted" title={blocked(screen) ?? ""}>
					<Button variant="outline" size="sm" onClick={actions.onReclaim}>
						Take control here
					</Button>
				</Outcome>
			);
		default:
			return <Outcome tone="pending" title={blocked(screen) ?? ""} />;
	}
}

/** One line: a mark, what happened, and at most one action. */
function Outcome({
	tone,
	title,
	children,
}: {
	tone: "success" | "muted" | "control" | "pending";
	title: string;
	children?: React.ReactNode;
}) {
	return (
		<div className="flex min-h-7 items-center gap-2.5">
			<span
				aria-hidden
				className={cn(
					"grid size-6 shrink-0 place-items-center rounded-full",
					tone === "success" && "bg-success/15 text-success",
					(tone === "muted" || tone === "pending") && "bg-muted text-muted-foreground",
					tone === "control" && "bg-primary text-primary-foreground",
				)}
			>
				{tone === "pending" ? (
					<Ring size={12} color="currentColor" />
				) : (
					<HugeiconsIcon
						icon={tone === "success" ? Tick02Icon : tone === "control" ? KeyboardIcon : Alert02Icon}
						className="size-3.5"
					/>
				)}
			</span>
			<p role="status" className="min-w-0 flex-1 font-medium text-balance">
				{title}
			</p>
			{children}
		</div>
	);
}

/* ------------------------------------------------------------------------------------------ */
/* The published deliverable                                                                  */
/* ------------------------------------------------------------------------------------------ */

export interface PublishedFile {
	name: string;
}

/**
 * A file the bot published, as its next message: the first page on top, then the file's name
 * and the ways to open it.
 */
export function Deliverable({ file, onOpen }: { file: PublishedFile; onOpen: () => void }) {
	return (
		<ConversationBubble className="w-full max-w-md">
			<ConversationContent
				role="region"
				aria-label={`Published file ${file.name}`}
				className="flex w-full flex-col overflow-hidden p-0"
			>
				<button
					type="button"
					onClick={onOpen}
					aria-label={`Open ${file.name}`}
					className="flex h-36 flex-col gap-2 overflow-hidden border-b border-panel-border bg-sidebar px-6 pt-5 text-start [box-shadow:var(--screen-inset)] transition-[filter] duration-200 ease-out hover:brightness-110 touch-manipulation"
				>
					<span className="h-3 w-2/5 shrink-0 rounded-full bg-muted-foreground/40" />
					{[92, 84, 88, 60].map((width) => (
						<span
							key={width}
							className="h-2 shrink-0 rounded-full bg-muted-foreground/20"
							style={{ width: `${width}%` }}
						/>
					))}
					<span className="mt-1 grid w-full grid-cols-4 gap-1.5">
						{Array.from({ length: 8 }, (_, cell) => (
							<span key={cell} className="h-2 rounded-full bg-muted-foreground/15" />
						))}
					</span>
				</button>
				<div className="flex items-center gap-3 py-2 ps-4 pe-2">
					<span className="min-w-0 flex-1 truncate font-medium" title={file.name}>
						{file.name}
					</span>
					<Button variant="outline" size="sm" onClick={onOpen}>
						Open
					</Button>
					<Button
						variant="ghost"
						size="icon-sm"
						aria-label={`Download ${file.name}`}
						onClick={onOpen}
					>
						<HugeiconsIcon icon={Download04Icon} />
					</Button>
				</div>
			</ConversationContent>
		</ConversationBubble>
	);
}
