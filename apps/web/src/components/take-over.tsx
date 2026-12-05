/**
 * Prototype for #84: how the owner watches a bot's screen, takes it over, and hands it back, plus
 * the sign-in request and the published deliverable in the conversation. Each piece has variants
 * behind the picker on /design/computer; the chosen ones are promoted and the rest deleted.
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
	Pdf01Icon,
	SmartPhone01Icon,
	Tick02Icon,
	UserGroupIcon,
	ViewOffSlashIcon,
	WifiDisconnected01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { Ring } from "loading-dev";
import * as React from "react";
import { createPortal } from "react-dom";

import { DittoMark } from "#/components/ditto-mark.tsx";
import { Actions, Morph, Step } from "#/components/site-request.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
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
	/** What the bot is doing, while it works. */
	doing: string;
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

/** One sentence on who has the screen and what happens next, in every state. */
function sentence(screen: ScreenModel): string {
	switch (screen.control) {
		case "off":
			return "It’s off. It starts when a bot needs it.";
		case "watching":
			return `${BOT} is ${screen.doing}. You’re watching; take over to use the screen.`;
		case "asking":
			return `${HOST} wants you to sign in. ${BOT} is waiting for you.`;
		case "waiting":
			return `Pausing ${BOT}’s work on this screen. You’ll have control in a moment.`;
		case "control":
			return `You have control. ${BOT} can’t see or use this screen until you hand it back.`;
		case "held":
			return screen.held === "disconnected"
				? `This page lost its connection, so it can’t type here. The screen is still yours and ${BOT} is waiting.`
				: `Our computer restarted and the page may have reloaded. The screen is still yours and ${BOT} is waiting.`;
		case "elsewhere":
			return "You’re in control on another device. Taking control here ends it there.";
		case "lost":
			return "Our computer stopped unexpectedly. Starting it again; your task is saved.";
		case "checking":
			return `Handed back. ${BOT} is looking at the screen before it carries on.`;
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
 * A bot's screen in its bezel. The stand-in site takes input only while this page has control;
 * otherwise it's inert, as the server would refuse the input anyway.
 */
function Display({
	screen,
	onSignIn,
	overlay,
	large = false,
}: {
	screen: ScreenModel;
	onSignIn: () => void;
	overlay?: React.ReactNode;
	large?: boolean;
}) {
	const frame = React.useRef<HTMLDivElement>(null);
	const [scale, setScale] = React.useState(0.36);
	React.useLayoutEffect(() => {
		const element = frame.current;
		if (!element) return;
		const observer = new ResizeObserver(() => setScale(element.clientWidth / NATIVE.width));
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	const live = screen.control === "control";
	const dim = !live && screen.control !== "watching" && screen.control !== "checking";
	return (
		<div
			className={cn(
				"bg-linear-to-b from-muted to-card p-1.5 ring-1 transition-[box-shadow] duration-200 ease-out",
				large ? "rounded-[1.25rem]" : "rounded-2xl",
				// Having control is the one state that lights the frame, with the label in the badge.
				live ? "ring-2 ring-foreground/70" : "ring-foreground/10",
			)}
		>
			<div
				ref={frame}
				className={cn(
					"relative aspect-video overflow-hidden bg-sidebar [box-shadow:var(--screen-inset)]",
					large ? "rounded-[0.875rem]" : "rounded-xl",
				)}
			>
				{screen.control === "off" ? (
					<div className="grid size-full place-items-center bg-[radial-gradient(circle,var(--color-border)_1px,transparent_1px)] bg-size-[14px_14px] text-muted-foreground">
						<div className="flex flex-col items-center gap-2 px-6 text-center">
							<span className="grid size-10 place-items-center rounded-full bg-card ring-1 ring-foreground/10">
								<HugeiconsIcon icon={ComputerIcon} className="size-5" />
							</span>
							<p className="text-caption text-pretty">{sentence(screen)}</p>
						</div>
					</div>
				) : (
					<>
						<div
							inert={!live}
							aria-hidden={!live}
							className={cn(
								"absolute start-0 top-0 origin-top-left transition-[opacity,filter] duration-200 ease-out rtl:origin-top-right",
								dim && "opacity-40 blur-[1px]",
								screen.control === "lost" && "opacity-0",
							)}
							style={{ width: NATIVE.width, height: NATIVE.height, scale }}
						>
							<StandInSite page={screen.page} onSignIn={onSignIn} />
						</div>
						{(screen.control === "watching" || screen.control === "checking") && (
							<BotPointer page={screen.page} />
						)}
					</>
				)}
				{overlay}
			</div>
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

/** The one action each state offers, and its weight. */
function ScreenAction({
	screen,
	actions,
	size = "default",
	watchingAs = "outline",
}: {
	screen: ScreenModel;
	actions: ScreenActions;
	size?: "sm" | "default";
	/**
	 * Never primary: while the bot works taking over is a choice, and when a site asks, the
	 * request card in the conversation holds the view's one primary Take over.
	 */
	watchingAs?: "outline" | "secondary";
}) {
	switch (screen.control) {
		case "watching":
		case "asking":
			return (
				<Button variant={watchingAs} size={size} onClick={actions.onTakeOver}>
					Take over
				</Button>
			);
		case "waiting":
			return (
				<Button variant="ghost" size={size} onClick={actions.onCancel}>
					Cancel
				</Button>
			);
		case "control":
			return (
				<Button size={size} onClick={actions.onHandBack}>
					<HugeiconsIcon icon={ArrowTurnBackwardIcon} data-icon="inline-start" />
					Hand back
				</Button>
			);
		case "held":
		case "elsewhere":
			return (
				<Button size={size} onClick={actions.onReclaim}>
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

/* Variant: Docked. Status and action in a row under the screen; the screen shows only the picture. */
export function DockedScreen({ screen, ...actions }: { screen: ScreenModel } & ScreenActions) {
	return (
		<>
			<Display screen={screen} onSignIn={actions.onSignIn} />
			{screen.control !== "off" && (
				<div className="flex flex-wrap items-center gap-x-3 gap-y-2">
					<p
						role="status"
						className="flex min-w-48 flex-1 items-start gap-2 text-caption text-pretty text-muted-foreground"
					>
						{pending(screen.control) && (
							<span className="mt-0.5 shrink-0">
								<Ring size={12} color="currentColor" />
							</span>
						)}
						{sentence(screen)}
					</p>
					<ScreenAction screen={screen} actions={actions} size="sm" />
				</div>
			)}
			<Tiles />
		</>
	);
}

/* Variant: On screen. A control bar floats on the display, like a video player's; blocking states
 * take the display's centre. */
export function OverlayScreen({ screen, ...actions }: { screen: ScreenModel } & ScreenActions) {
	const blocking =
		screen.control === "held" || screen.control === "elsewhere" || screen.control === "lost";
	const overlay =
		screen.control === "off" ? null : blocking ? (
			<div className="absolute inset-0 grid place-items-center p-3">
				<div
					role="status"
					className="flex max-w-64 flex-col items-center gap-3 rounded-xl bg-popover/95 p-3 text-center shadow-md ring-1 ring-foreground/10"
				>
					<p className="text-caption text-pretty">{sentence(screen)}</p>
					<ScreenAction screen={screen} actions={actions} size="sm" />
				</div>
			</div>
		) : (
			<div className="absolute inset-x-2 bottom-2 flex items-center gap-2 rounded-full bg-popover/95 py-1 ps-3 pe-1 shadow-md ring-1 ring-foreground/10">
				<span role="status" className="flex min-w-0 flex-1 items-center gap-1.5 text-caption">
					{pending(screen.control) ? (
						<Ring size={12} color="currentColor" />
					) : (
						<HugeiconsIcon
							icon={screen.control === "control" ? KeyboardIcon : ViewOffSlashIcon}
							className="size-3.5 shrink-0 text-muted-foreground"
						/>
					)}
					<span className="truncate" title={sentence(screen)}>
						{BAR[screen.control]}
					</span>
					<span className="sr-only">{sentence(screen)}</span>
				</span>
				<ScreenAction screen={screen} actions={actions} size="sm" watchingAs="secondary" />
			</div>
		);
	return (
		<>
			<Display screen={screen} onSignIn={actions.onSignIn} overlay={overlay} />
			<Tiles />
		</>
	);
}

/** The bar's short labels; the full sentence goes to screen readers and the tooltip. */
const BAR: Record<Control, string> = {
	off: "",
	watching: "Watching only",
	asking: "Waiting for you",
	waiting: "Getting control…",
	control: "You have control",
	held: "",
	elsewhere: "",
	lost: "",
	checking: `${BOT} is checking the screen`,
};

/* Variant: Stage. Watching stays in the panel; taking over opens the screen full size over the
 * workspace until it's handed back, so a sign-in form is big enough to use on any screen. */
export function StageScreen({ screen, ...actions }: { screen: ScreenModel } & ScreenActions) {
	const open = ownerHas(screen);
	return (
		<>
			<Display screen={screen} onSignIn={actions.onSignIn} />
			{screen.control !== "off" && (
				<div className="flex flex-col gap-3">
					<p role="status" className="text-caption text-pretty text-muted-foreground">
						{open ? "You have the screen. It’s open full size." : sentence(screen)}
					</p>
					{!open && (
						<span className="*:w-full">
							<ScreenAction screen={screen} actions={actions} />
						</span>
					)}
				</div>
			)}
			<Tiles />
		</>
	);
}

/**
 * The stage itself, rendered by the page rather than the panel, so it opens whether or not the
 * panel is: on a phone the panel is a closed drawer. It portals to the body, so it waits for one.
 */
export function StageLayer({ screen, ...actions }: { screen: ScreenModel } & ScreenActions) {
	const [mounted, setMounted] = React.useState(false);
	React.useEffect(() => setMounted(true), []);
	if (!mounted || !ownerHas(screen)) return null;
	return createPortal(<Stage screen={screen} actions={actions} />, document.body);
}

function Stage({ screen, actions }: { screen: ScreenModel; actions: ScreenActions }) {
	const region = React.useRef<HTMLElement>(null);
	React.useEffect(() => region.current?.focus(), []);
	return (
		<section
			ref={region}
			tabIndex={-1}
			aria-label={`${BOT}’s screen`}
			className="fixed inset-0 z-50 flex flex-col gap-4 bg-sidebar px-[max(1rem,env(safe-area-inset-left))] pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] outline-none transition-[opacity,scale,filter] duration-300 ease-out-strong starting:scale-[0.98] starting:opacity-0 starting:blur-[4px] motion-reduce:starting:scale-100 motion-reduce:starting:blur-none md:px-6"
		>
			<header className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
				<DittoMark still className="size-8 shrink-0 *:size-full!" />
				<span className="font-medium">{BOT}’s screen</span>
				<ScreenBadge screen={screen} />
			</header>
			<div className="grid min-h-0 flex-1 place-items-center">
				<div className="w-full max-w-[calc((100dvh-10rem)*16/9)]">
					<Display
						large
						screen={screen}
						onSignIn={actions.onSignIn}
						overlay={
							screen.control === "control" ? null : (
								<div className="absolute inset-0 grid place-items-center p-4">
									<p
										role="status"
										className="flex max-w-sm items-start gap-2 rounded-xl bg-popover/95 p-3 text-caption text-pretty shadow-md ring-1 ring-foreground/10"
									>
										{pending(screen.control) && (
											<span className="mt-0.5 shrink-0">
												<Ring size={12} color="currentColor" />
											</span>
										)}
										{sentence(screen)}
									</p>
								</div>
							)
						}
					/>
				</div>
			</div>
			{/* The action sits at the bottom, in thumb reach on a phone and full width there. */}
			<footer className="flex min-h-9 flex-col gap-3 sm:flex-row sm:items-center *:data-[slot=button]:h-10 sm:*:data-[slot=button]:h-8">
				<p className="flex-1 text-caption text-pretty text-muted-foreground">
					{screen.control === "control"
						? `${BOT} can’t see or use this screen until you hand it back.`
						: null}
				</p>
				<ScreenAction screen={screen} actions={actions} />
			</footer>
		</section>
	);
}

/* ------------------------------------------------------------------------------------------ */
/* The sign-in request in the conversation                                                    */
/* ------------------------------------------------------------------------------------------ */

export type SignInVariant = "inline" | "step" | "facts";

/** Where the request stands: asked, answered with Not now, or finished with a hand-back. */
export type RequestStatus = "pending" | "declined" | "done";

const AUTHORITY = `Logins you make on our computer are shared. Any bot that can use its terminal can act on ${HOST} as you, until you sign out there.`;

export function SignInRequest({
	variant,
	status,
	screen,
	actions,
	onNotNow,
	onAskAgain,
}: {
	variant: SignInVariant;
	status: RequestStatus;
	screen: ScreenModel;
	actions: ScreenActions;
	onNotNow: () => void;
	onAskAgain: () => void;
}) {
	const narrow = useIsMobile();
	const [confirming, setConfirming] = React.useState(false);
	const taken = status === "pending" && screen.control !== "asking";
	const id =
		status !== "pending" ? status : taken ? screen.control : confirming ? "confirm" : "ask";
	const takeOver = () => {
		setConfirming(false);
		actions.onTakeOver();
	};

	const ask =
		variant === "step" ? (
			<Step
				head={<RequestHead />}
				actions={
					<Actions narrow={narrow}>
						<Button onClick={() => setConfirming(true)}>Take over</Button>
						<Button variant="ghost" onClick={onNotNow}>
							Not now
						</Button>
					</Actions>
				}
			>
				<p className="text-pretty">Sign in on our computer, then hand it back.</p>
			</Step>
		) : (
			<Step
				head={<RequestHead />}
				actions={
					<Actions narrow={narrow}>
						<Button onClick={takeOver}>Take over</Button>
						<Button variant="ghost" onClick={onNotNow}>
							Not now
						</Button>
					</Actions>
				}
			>
				{variant === "inline" ? (
					<>
						<p className="text-pretty">{AUTHORITY}</p>
						<p className="text-caption text-pretty text-muted-foreground">
							While you have control, no bot can see or use the screen.
						</p>
					</>
				) : (
					<ul className="flex flex-col gap-2.5">
						<Fact icon={UserGroupIcon}>
							Every bot that can use the terminal can use this login as you
						</Fact>
						<Fact icon={ViewOffSlashIcon}>No bot sees the screen while you have control</Fact>
						<Fact icon={ArrowTurnBackwardIcon}>{BOT} waits until you hand it back</Fact>
					</ul>
				)}
			</Step>
		);

	const confirm = (inDrawer: boolean) => (
		<Step
			inDrawer={inDrawer}
			head={
				inDrawer ? (
					<DrawerTitle className="text-heading">Before you sign in</DrawerTitle>
				) : (
					<p className="text-[0.875rem] font-semibold">Before you sign in</p>
				)
			}
			actions={
				<Actions narrow={narrow}>
					<Button onClick={takeOver}>Take over</Button>
					<Button variant="ghost" onClick={() => setConfirming(false)}>
						Back
					</Button>
				</Actions>
			}
		>
			<p className="text-pretty">{AUTHORITY}</p>
			<p className="text-caption text-pretty text-muted-foreground">
				While you have control, no bot can see or use the screen.
			</p>
		</Step>
	);

	return (
		<>
			<ConversationBubble>
				<ConversationContent>
					<span className="font-mono text-[0.75rem]">{HOST}</span> wants me to sign in again. Take
					over to sign in, then hand it back and I’ll carry on from that page.
				</ConversationContent>
			</ConversationBubble>
			<ConversationBubble className="w-full max-w-md">
				<Card className="w-full" role="region" aria-label={`Sign-in request for ${HOST}`}>
					<CardPanel className="gap-0 py-0">
						<Morph id={id}>
							{status === "declined" ? (
								<Settled
									tone="muted"
									title="Not signed in"
									detail={`Not now · ${BOT} stopped this task`}
									action={
										<Button variant="outline" size="sm" onClick={onAskAgain}>
											Sign in
										</Button>
									}
								/>
							) : status === "done" ? (
								<Settled
									tone="success"
									title="Handed back"
									detail={`${BOT} is carrying on from the page you left`}
								/>
							) : taken ? (
								<Taken screen={screen} actions={actions} />
							) : confirming && !narrow ? (
								confirm(false)
							) : (
								ask
							)}
						</Morph>
					</CardPanel>
				</Card>
			</ConversationBubble>
			{narrow && variant === "step" && (
				<Drawer open={confirming && !taken} onOpenChange={(open) => !open && setConfirming(false)}>
					<DrawerContent>{confirm(true)}</DrawerContent>
				</Drawer>
			)}
		</>
	);
}

function RequestHead() {
	return (
		<div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
			<span className="min-w-0 font-mono text-[0.8125rem] break-all">{HOST}</span>
			<span className="flex items-center gap-1.5 text-caption text-muted-foreground">
				<span aria-hidden className="size-1.5 rounded-full bg-signal" />
				Waiting for you
			</span>
		</div>
	);
}

function Fact({ icon, children }: { icon: typeof UserGroupIcon; children: React.ReactNode }) {
	return (
		<li className="flex items-start gap-2.5">
			<HugeiconsIcon icon={icon} className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
			<span className="text-pretty">{children}</span>
		</li>
	);
}

/** The card while the owner holds the screen: the same state as the panel, from the chat. */
function Taken({ screen, actions }: { screen: ScreenModel; actions: ScreenActions }) {
	const { control } = screen;
	if (control === "checking") {
		return <Settled tone="success" title="Handed back" detail={`${BOT} is checking the screen`} />;
	}
	const title =
		control === "control"
			? "You have control"
			: control === "waiting"
				? "Getting control"
				: control === "lost"
					? "Our computer is restarting"
					: control === "elsewhere"
						? "In control on another device"
						: "Control on hold";
	const detail =
		control === "control"
			? "Sign in on the screen, then hand it back"
			: control === "waiting"
				? `${BOT} is pausing its work on the screen`
				: control === "lost"
					? `Your task is saved; ${BOT} is still waiting`
					: control === "elsewhere"
						? "Take control here to finish on this device"
						: screen.held === "disconnected"
							? `This page lost its connection; ${BOT} is waiting`
							: `Our computer restarted; ${BOT} is waiting`;
	return (
		<Settled
			tone={control === "control" ? "control" : pending(control) ? "pending" : "muted"}
			title={title}
			detail={detail}
			action={
				control === "control" ? (
					<Button variant="outline" size="sm" onClick={actions.onHandBack}>
						Hand back
					</Button>
				) : control === "waiting" ? (
					<Button variant="ghost" size="sm" onClick={actions.onCancel}>
						Cancel
					</Button>
				) : control === "held" || control === "elsewhere" ? (
					<Button variant="outline" size="sm" onClick={actions.onReclaim}>
						Take control here
					</Button>
				) : undefined
			}
		/>
	);
}

function Settled({
	tone,
	title,
	detail,
	action,
}: {
	tone: "success" | "muted" | "control" | "pending";
	title: string;
	detail: string;
	action?: React.ReactNode;
}) {
	return (
		<Step
			head={
				<div className="flex items-start gap-3">
					<span
						aria-hidden
						className={cn(
							"grid size-8 shrink-0 place-items-center rounded-full",
							tone === "success" && "bg-success/15 text-success",
							tone === "muted" && "bg-muted text-muted-foreground",
							tone === "pending" && "bg-muted text-muted-foreground",
							tone === "control" && "bg-primary text-primary-foreground",
						)}
					>
						{tone === "pending" ? (
							<Ring size={14} color="currentColor" />
						) : (
							<HugeiconsIcon
								icon={
									tone === "success" ? Tick02Icon : tone === "control" ? KeyboardIcon : Alert02Icon
								}
								className="size-4"
							/>
						)}
					</span>
					<div className="flex min-w-0 flex-1 flex-col gap-0.5" role="status">
						<p className="font-medium text-balance">{title}</p>
						<p className="text-caption text-pretty text-muted-foreground">{detail}</p>
					</div>
					{action}
				</div>
			}
			actions={null}
		/>
	);
}

/* ------------------------------------------------------------------------------------------ */
/* The published deliverable                                                                  */
/* ------------------------------------------------------------------------------------------ */

export type DeliverableVariant = "row" | "bubble" | "preview";

export interface PublishedFile {
	name: string;
	kind: string;
	size: string;
}

export function Deliverable({
	variant,
	file,
	computerOff,
	onOpen,
}: {
	variant: DeliverableVariant;
	file: PublishedFile;
	computerOff: boolean;
	onOpen: () => void;
}) {
	const kept = computerOff
		? "Saved outside our computer · opens while it’s off"
		: "Saved outside our computer · opens even when it’s off";
	const download = (
		<Button variant="ghost" size="icon-sm" aria-label={`Download ${file.name}`} onClick={onOpen}>
			<HugeiconsIcon icon={Download04Icon} />
		</Button>
	);
	if (variant === "bubble") {
		return (
			<ConversationBubble className="max-w-sm">
				<button
					type="button"
					onClick={onOpen}
					className="flex w-full items-center gap-3 rounded-2xl bg-bubble-received p-2.5 pe-4 text-start ring-1 ring-panel-border transition-[scale,background-color] duration-200 ease-out select-none touch-manipulation active:scale-[0.97] hover:bg-muted"
				>
					<FileTile />
					<span className="grid min-w-0 flex-1">
						<span className="truncate font-medium" title={file.name}>
							{file.name}
						</span>
						<span className="text-caption text-muted-foreground tabular-nums">
							{file.kind} · {file.size}
						</span>
					</span>
				</button>
				<p className="mt-1.5 ps-1 text-caption text-pretty text-muted-foreground">{kept}</p>
			</ConversationBubble>
		);
	}
	if (variant === "row") {
		return (
			<ConversationBubble className="w-full max-w-md">
				<Card className="w-full" role="region" aria-label={`Published file ${file.name}`}>
					<CardPanel className="flex-row items-center gap-3 p-3">
						<FileTile />
						<div className="grid min-w-0 flex-1">
							<span className="truncate font-medium" title={file.name}>
								{file.name}
							</span>
							<span className="text-caption text-pretty text-muted-foreground tabular-nums">
								{file.kind} · {file.size}
							</span>
						</div>
						<Button variant="outline" size="sm" onClick={onOpen}>
							Open
						</Button>
						{download}
					</CardPanel>
				</Card>
				<p className="mt-1.5 ps-1 text-caption text-pretty text-muted-foreground">{kept}</p>
			</ConversationBubble>
		);
	}
	return (
		<ConversationBubble className="w-full max-w-md">
			<Card className="w-full" role="region" aria-label={`Published file ${file.name}`}>
				<button
					type="button"
					onClick={onOpen}
					aria-label={`Open ${file.name}`}
					className="group/preview block overflow-hidden rounded-[0.625rem] ring-1 ring-panel-border"
				>
					<span className="flex h-36 flex-col gap-2 overflow-hidden bg-sidebar px-6 pt-5 [box-shadow:var(--screen-inset)]">
						<span className="h-3 w-2/5 rounded-full bg-muted-foreground/40" />
						{[92, 84, 88, 60].map((width) => (
							<span
								key={width}
								className="h-2 rounded-full bg-muted-foreground/20"
								style={{ width: `${width}%` }}
							/>
						))}
						<span className="mt-1 grid grid-cols-4 gap-1.5">
							{Array.from({ length: 8 }, (_, cell) => (
								<span key={cell} className="h-2 rounded-full bg-muted-foreground/15" />
							))}
						</span>
					</span>
				</button>
				<CardPanel className="flex-row items-center gap-3 p-3">
					<div className="grid min-w-0 flex-1">
						<span className="truncate font-medium" title={file.name}>
							{file.name}
						</span>
						<span className="text-caption text-pretty text-muted-foreground tabular-nums">
							{file.kind} · {file.size}
						</span>
					</div>
					<Button variant="outline" size="sm" onClick={onOpen}>
						Open
					</Button>
					{download}
				</CardPanel>
			</Card>
			<p className="mt-1.5 ps-1 text-caption text-pretty text-muted-foreground">{kept}</p>
		</ConversationBubble>
	);
}

function FileTile() {
	return (
		<span
			aria-hidden
			className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground ring-1 ring-foreground/10"
		>
			<HugeiconsIcon icon={Pdf01Icon} className="size-5" />
		</span>
	);
}
