// Whose screen the bot panel shows (#128): the display, the dock that switches between bots, and
// what the display says when a bot's screen went to another bot or it waits for one. `LiveScreen`
// passes in who holds the screens.
import { ScrollArea } from "@base-ui/react/scroll-area";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { ViewIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { Ring } from "loading-dev";
import { AnimatePresence, motion, MotionConfig, useReducedMotion } from "motion/react";
import * as React from "react";

import { Button } from "#/components/ui/button.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip.tsx";
import { listNames, type TeamBot } from "#/components/workspace.tsx";

const BEZEL = "rounded-2xl bg-linear-to-b from-muted to-card p-1.5 ring-1 ring-foreground/10";
const DISPLAY = "relative aspect-[8/5] overflow-hidden rounded-xl bg-sidebar";

/** One screen in its lit bezel. */
export function ScreenFrame(props: Omit<React.ComponentProps<"div">, "className">) {
	return (
		<div className={BEZEL}>
			<div {...props} className={DISPLAY} />
		</div>
	);
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
/** The dock's one clock: faces, the pill and the dock itself all travel on it. */
const TRAVEL = { type: "spring", duration: 0.42, bounce: 0 } as const;
/** One picture over the other, so the display never goes dark between them. */
const PICTURE = {
	enter: { duration: 0.26, ease: EASE_OUT },
	leave: { duration: 0.18, ease: EASE_OUT },
} as const;
const GONE = { duration: 0.12, ease: EASE_OUT } as const;
const DOCK_HEIGHT = 46;

/** Sets what a screen reader hears of the display. */
const Announce = React.createContext<React.Dispatch<React.SetStateAction<Said | undefined>>>(
	() => {},
);
interface Said {
	title: string;
	detail: string;
}

/**
 * The bot panel's screen, with a dock in its bezel once more than one bot is on a screen or
 * waiting for one. The team's size doesn't matter: bots doing neither aren't listed.
 */
export function BotScreens({
	screens,
	waiting,
	shown,
	onShow,
	view,
	caption,
	children,
}: {
	/** The bots that hold a screen, by screen, so one that takes a screen over takes its place. */
	screens: readonly TeamBot[];
	/** The bots waiting for one, the longest first. */
	waiting: readonly TeamBot[];
	/** The bot the owner watches; unset while the display is about none of them. */
	shown?: string;
	onShow: (id: string) => void;
	/** Names what's on the display. A change of it changes the picture. */
	view: string;
	/** Stays put over the picture while it changes. */
	caption?: React.ReactNode;
	/** What's on the display. */
	children: React.ReactNode;
}) {
	const still = useReducedMotion() ?? false;
	const [said, setSaid] = React.useState<Said>();
	const order = [...screens, ...waiting].map((bot) => bot.id);
	// The picture moves the way the pill does; one bot's picture changing stays in place.
	const [was, setWas] = React.useState({ view, shown, way: 0 });
	if (view !== was.view) {
		const [from, to] = [order.indexOf(was.shown ?? ""), order.indexOf(shown ?? "")];
		setWas({ view, shown, way: from < 0 || to < 0 ? 0 : Math.sign(to - from) });
	}
	const frame = React.useRef<HTMLDivElement>(null);
	const display = React.useRef<HTMLDivElement>(null);
	// A button on the display leaves with its picture, so focus moves on to what it led to.
	React.useLayoutEffect(() => {
		if (!display.current?.contains(document.activeElement)) return;
		const watched = frame.current?.querySelector<HTMLElement>("[aria-pressed=true]");
		(watched ?? display.current).focus({ preventScroll: true });
	}, [view]);
	const shift = still ? 0 : 20;
	const blurred = still ? "blur(0px)" : "blur(4px)";
	return (
		<MotionConfig reducedMotion="user" transition={TRAVEL}>
			{/* Always here, so a screen reader hears its words change: a notice comes with its own. */}
			<div role="status" className="sr-only">
				{said && (
					<>
						<p>{said.title}</p>
						<p>{said.detail}</p>
					</>
				)}
			</div>
			<div ref={frame} className={BEZEL}>
				<div
					ref={display}
					tabIndex={-1}
					className={cn(DISPLAY, "outline-none focus-visible:ring-2 focus-visible:ring-ring")}
				>
					<AnimatePresence initial={false} custom={was.way}>
						<motion.div
							key={view}
							custom={was.way}
							variants={{
								enter: (way: number) => ({ opacity: 0, x: way * shift, filter: blurred }),
								here: { opacity: 1, x: 0, filter: "blur(0px)", transition: PICTURE.enter },
								leave: (way: number) => ({
									opacity: 0,
									x: -way * shift,
									filter: blurred,
									transition: PICTURE.leave,
								}),
							}}
							initial="enter"
							animate="here"
							exit="leave"
							className="absolute inset-0"
						>
							<Announce value={setSaid}>{children}</Announce>
						</motion.div>
					</AnimatePresence>
					{caption}
				</div>
				<AnimatePresence initial={false}>
					{order.length > 1 && (
						<motion.div
							key="dock"
							initial={{ height: 0, opacity: 0 }}
							animate={{ height: DOCK_HEIGHT, opacity: 1 }}
							exit={{ height: 0, opacity: 0 }}
							transition={still ? { duration: 0 } : TRAVEL}
							className="overflow-clip"
						>
							<Dock
								screens={screens}
								waiting={waiting}
								shown={shown}
								onShow={onShow}
								still={still}
							/>
						</motion.div>
					)}
				</AnimatePresence>
			</div>
		</MotionConfig>
	);
}

/**
 * Bots on a screen, a hairline, then the ones waiting. The waiting sit in a pile until the owner
 * looks at one of them. A bot keeps one element throughout, so one that gets a screen travels
 * from the pile to its place.
 */
function Dock({
	screens,
	waiting,
	shown,
	onShow,
	still,
}: {
	screens: readonly TeamBot[];
	waiting: readonly TeamBot[];
	shown?: string;
	onShow: (id: string) => void;
	still: boolean;
}) {
	const scroller = React.useRef<HTMLDivElement>(null);
	/** A keyboard walking into the pile opens it, so focus is never under another face. */
	const [focused, setFocused] = React.useState(false);
	const piled = !focused && !waiting.some((bot) => bot.id === shown);

	const order = [...screens, ...waiting].map((bot) => bot.id).join();
	// One pill under every face, so it passes behind the ones between and never covers them.
	const [pill, setPill] = React.useState<{ x: number; width: number }>();
	React.useLayoutEffect(() => {
		const at = scroller.current?.querySelector<HTMLElement>("[data-shown]");
		if (!at) return setPill(undefined);
		const measure = () => setPill({ x: at.offsetLeft, width: at.offsetWidth });
		measure();
		const watch = new ResizeObserver(measure);
		watch.observe(at);
		return () => watch.disconnect();
	}, [shown, order, piled]);
	React.useEffect(() => {
		const view = scroller.current;
		const at = view?.querySelector<HTMLElement>("[data-shown]");
		if (!view || !at) return;
		const room = 32;
		const left = Math.min(view.scrollLeft, at.offsetLeft - room);
		view.scrollTo({
			left: Math.max(left, at.offsetLeft + at.offsetWidth + room - view.clientWidth),
			behavior: still ? "auto" : "smooth",
		});
	}, [shown, order, still]);

	const face = (bot: TeamBot, index: number) => {
		const waits = index >= screens.length;
		const under = piled && index > screens.length;
		const here = bot.id === shown;
		return (
			<motion.div
				key={bot.id}
				layout="position"
				data-shown={here || undefined}
				initial={{ opacity: 0, scale: 0.9 }}
				animate={{ opacity: 1, scale: 1 }}
				exit={{ opacity: 0, scale: 0.9, transition: GONE }}
				style={{ zIndex: 20 - index }}
				className={cn("relative shrink-0 focus-within:z-30!", under && "-ms-6")}
			>
				<Tooltip>
					<TooltipTrigger
						render={
							<Toggle
								value={bot.id}
								aria-label={waits ? `${bot.name}, waiting for a screen` : `${bot.name}’s screen`}
								onFocus={(event) =>
									setFocused(waits && event.currentTarget.matches(":focus-visible"))
								}
								onBlur={() => setFocused(false)}
								className="relative flex h-9 cursor-pointer touch-manipulation items-center rounded-[10px] px-1 transition-[scale] duration-150 ease-out outline-none select-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] max-md:h-10 max-md:px-1.5"
							/>
						}
					>
						<span
							aria-hidden
							className={cn(
								"relative size-7 shrink-0 rounded-lg transition-[background-color,box-shadow] duration-200 ease-out *:size-full! *:transition-[opacity,filter] *:duration-500 *:ease-out",
								waits && "*:grayscale",
								waits && !here && "*:opacity-60",
								// Pixel art is see-through, so each tile in the pile hides the one it covers.
								waits && piled && "bg-card ring-2 ring-card",
							)}
						>
							{bot.face}
						</span>
						<AnimatePresence initial={false} mode="popLayout">
							{here && (
								<motion.span
									key="name"
									initial={{ opacity: 0, x: -4 }}
									animate={{ opacity: 1, x: 0, transition: { ...PICTURE.enter, delay: 0.14 } }}
									exit={{ opacity: 0, transition: { duration: 0.08 } }}
									className="relative max-w-32 truncate ps-1.5 pe-2 text-body font-medium"
								>
									{bot.name}
								</motion.span>
							)}
						</AnimatePresence>
					</TooltipTrigger>
					<TooltipContent side="bottom">
						{waits ? `${bot.name} · waiting` : bot.name}
					</TooltipContent>
				</Tooltip>
			</motion.div>
		);
	};

	return (
		<ScrollArea.Root className="relative">
			<ScrollArea.Viewport
				ref={scroller}
				// Faces past either edge fade into the bezel.
				className="overscroll-x-contain outline-none [mask-image:linear-gradient(to_right,transparent,black_min(1.5rem,var(--scroll-area-overflow-x-start,0px)),black_calc(100%-min(1.5rem,var(--scroll-area-overflow-x-end,0px))),transparent)]"
				render={<motion.div layoutScroll />}
			>
				{/* Clipped, so a face on its way can't count as content to scroll to. */}
				<ScrollArea.Content className="overflow-x-clip">
					<ToggleGroup
						aria-label="Whose screen"
						value={shown ? [shown] : []}
						// Pressing the one already shown keeps it.
						onValueChange={([id]) => id && onShow(id)}
						className="relative flex w-max min-w-full items-center gap-1 px-0.5 pt-1.5 pb-0.5 max-md:pb-0"
					>
						<AnimatePresence initial={false}>
							{pill && (
								<motion.span
									key="pill"
									aria-hidden
									initial={{ opacity: 0, ...pill }}
									animate={{ opacity: 1, ...pill }}
									exit={{ opacity: 0, transition: GONE }}
									className="absolute start-0 top-1.5 h-9 rounded-[10px] bg-background shadow-sm ring-1 ring-foreground/10 max-md:h-10"
								/>
							)}
						</AnimatePresence>
						<AnimatePresence initial={false} mode="popLayout">
							{screens.map(face)}
							{screens.length > 0 && waiting.length > 0 && (
								<motion.span
									key="hairline"
									layout="position"
									initial={{ opacity: 0 }}
									animate={{ opacity: 1 }}
									exit={{ opacity: 0, transition: GONE }}
									aria-hidden
									className="mx-1.5 h-5 w-px shrink-0 bg-foreground/15"
								/>
							)}
							{waiting.map((bot, index) => face(bot, screens.length + index))}
							{waiting.length > 0 && piled && (
								<motion.span
									key="count"
									layout="position"
									initial={{ opacity: 0 }}
									animate={{ opacity: 1, transition: { ...PICTURE.enter, delay: 0.16 } }}
									exit={{ opacity: 0, transition: GONE }}
									className="shrink-0 ps-1 pe-2 text-caption text-nowrap text-muted-foreground tabular-nums"
								>
									{waiting.length} waiting
								</motion.span>
							)}
						</AnimatePresence>
					</ToggleGroup>
				</ScrollArea.Content>
			</ScrollArea.Viewport>
		</ScrollArea.Root>
	);
}

/** The caption over the bottom of a screen: what it is, and that the owner only watches. */
export function ScreenCaption({ busy, children }: { busy?: boolean; children: React.ReactNode }) {
	return (
		<div className="pointer-events-none absolute start-2 bottom-2 flex w-fit max-w-[calc(100%-1rem)] items-center gap-2 rounded-full bg-popover/95 px-3 py-2 text-caption shadow-md ring-1 ring-foreground/10">
			{busy ? (
				<Ring size={12} color="currentColor" />
			) : (
				<HugeiconsIcon icon={ViewIcon} className="size-3.5 shrink-0 text-muted-foreground" />
			)}
			<span className="min-w-0 truncate">{children}</span>
		</div>
	);
}

/** At most three faces, each cut out of the display behind it, then how many more. */
function Faces({ of }: { of: readonly TeamBot[] }) {
	const shown = of.slice(0, of.length > 3 ? 2 : 3);
	return (
		<span aria-hidden className="flex items-center -space-x-2">
			{shown.map((bot) => (
				<span
					key={bot.id}
					className="size-8 rounded-[30%] bg-sidebar ring-2 ring-sidebar *:size-full! sm:size-10"
				>
					{bot.face}
				</span>
			))}
			{of.length > shown.length && (
				<span className="grid size-8 place-items-center rounded-full bg-muted text-caption text-muted-foreground tabular-nums ring-2 ring-sidebar sm:size-10">
					+{of.length - shown.length}
				</span>
			)}
		</span>
	);
}

/** Fills the display when there is no picture to show, saying why. */
function ScreenNotice({
	faces,
	title,
	detail,
	children,
}: {
	faces: readonly TeamBot[];
	title: string;
	detail: string;
	children?: React.ReactNode;
}) {
	const announce = React.use(Announce);
	React.useEffect(() => {
		const said = { title, detail };
		announce(said);
		// A notice fades out after the next one came, whose words must stay.
		return () => announce((was) => (was === said ? undefined : was));
	}, [announce, title, detail]);
	return (
		<div className="grid size-full place-items-center bg-sidebar bg-[radial-gradient(circle,var(--color-border)_1px,transparent_1px)] bg-size-[14px_14px] px-4 text-center [box-shadow:var(--screen-inset)]">
			<div className="flex max-w-72 flex-col items-center gap-2">
				<Faces of={faces} />
				<div>
					<p className="font-medium text-balance">{title}</p>
					<p className="text-caption text-pretty text-muted-foreground">{detail}</p>
				</div>
				{children}
			</div>
		</div>
	);
}

const NoticeButton = (props: Omit<React.ComponentProps<typeof Button>, "className">) => (
	<Button size="sm" className="px-2.5 max-md:h-10" {...props} />
);

/** The screen the owner was watching went to another bot, so the view leaves it. */
export function ScreenTaken({
	bot,
	by,
	why,
	onWatch,
	onShared,
}: {
	bot: TeamBot;
	by: TeamBot;
	/** It went unused for five minutes, or the bot's turn ended or paused. */
	why: "idle" | "released";
	onWatch: () => void;
	onShared: () => void;
}) {
	return (
		<ScreenNotice
			faces={[by]}
			title={`${by.name} has this screen now`}
			detail={
				why === "idle" ? `${bot.name} hadn’t used it for 5 minutes.` : `${bot.name} gave it back.`
			}
		>
			<div className="flex justify-center gap-1">
				<NoticeButton variant="outline" onClick={onWatch}>
					Watch {by.name}
				</NoticeButton>
				<NoticeButton variant="ghost" onClick={onShared}>
					Shared browser
				</NoticeButton>
			</div>
		</ScreenNotice>
	);
}

const clock = (seconds: number) =>
	`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** A bot waiting for a screen, and the bots it waits for. */
export function ScreenWait({
	bot,
	holders,
	waited,
}: {
	bot: TeamBot;
	holders: readonly TeamBot[];
	/** Seconds so far, of the five minutes a bot waits. */
	waited: number;
}) {
	const names = listNames(holders.map((holder) => holder.name));
	return (
		<ScreenNotice
			faces={holders}
			title={`${bot.name} is waiting for a screen`}
			detail={
				holders.length === 1 ? `${names} is using the only one.` : `${names} are using them all.`
			}
		>
			<p className="flex items-center gap-2 text-caption text-muted-foreground tabular-nums">
				<Ring size={12} color="currentColor" />
				{clock(waited)} of 5:00
			</p>
		</ScreenNotice>
	);
}

/** No screen came free while the bot waited, so it went on without one. */
export function ScreenWaitEnded({ bot, onShared }: { bot: TeamBot; onShared: () => void }) {
	return (
		<ScreenNotice
			faces={[bot]}
			title="No screen came free in 5 minutes"
			detail={`${bot.name} carried on without one.`}
		>
			<NoticeButton variant="ghost" onClick={onShared}>
				Shared browser
			</NoticeButton>
		</ScreenNotice>
	);
}
