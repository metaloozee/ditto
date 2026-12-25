import { ScrollArea } from "@base-ui/react/scroll-area";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { ViewIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Ring } from "loading-dev";
import { AnimatePresence, motion, MotionConfig, useReducedMotion } from "motion/react";
import * as React from "react";

import { Button } from "#/components/ui/button.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip.tsx";
import { listNames, type TeamBot } from "#/components/workspace.tsx";
import { cn } from "#/lib/cn.ts";

const DISPLAY = "relative flex flex-col overflow-hidden rounded-xl border bg-ground";
const PICTURE_SIZE = "relative aspect-[8/5] w-full";

export function ScreenFrame({
	caption,
	children,
	...props
}: Omit<React.ComponentProps<"div">, "className"> & { caption?: React.ReactNode }) {
	return (
		<div className={DISPLAY}>
			<div {...props} className={PICTURE_SIZE}>
				{children}
			</div>
			{caption}
		</div>
	);
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const TRAVEL = { type: "spring", duration: 0.42, bounce: 0 } as const;
const PICTURE = {
	enter: { duration: 0.26, ease: EASE_OUT },
	leave: { duration: 0.18, ease: EASE_OUT },
} as const;
const GONE = { duration: 0.12, ease: EASE_OUT } as const;
const DOCK_HEIGHT = 46;

const Announce = React.createContext<React.Dispatch<React.SetStateAction<Said | undefined>>>(
	() => {},
);
interface Said {
	title: string;
	detail: string;
}

export function BotScreens({
	screens,
	waiting,
	shown,
	onShow,
	view,
	caption,
	children,
}: {
	screens: readonly TeamBot[];
	waiting: readonly TeamBot[];
	shown?: string;
	onShow: (id: string) => void;
	view: string;
	caption?: React.ReactNode;
	children: React.ReactNode;
}) {
	const still = useReducedMotion() ?? false;
	const [said, setSaid] = React.useState<Said>();
	const order = [...screens, ...waiting].map((bot) => bot.id);
	const [was, setWas] = React.useState({ view, shown, way: 0 });
	if (view !== was.view) {
		const [from, to] = [order.indexOf(was.shown ?? ""), order.indexOf(shown ?? "")];
		setWas({ view, shown, way: from < 0 || to < 0 ? 0 : Math.sign(to - from) });
	}
	const frame = React.useRef<HTMLDivElement>(null);
	const display = React.useRef<HTMLDivElement>(null);
	React.useLayoutEffect(() => {
		if (!display.current?.contains(document.activeElement)) return;
		const watched = frame.current?.querySelector<HTMLElement>("[aria-pressed=true]");
		(watched ?? display.current).focus({ preventScroll: true });
	}, [view]);
	const shift = still ? 0 : 20;
	const blurred = still ? "blur(0px)" : "blur(4px)";
	return (
		<MotionConfig reducedMotion="user" transition={TRAVEL}>
			<div role="status" className="sr-only">
				{said && (
					<>
						<p>{said.title}</p>
						<p>{said.detail}</p>
					</>
				)}
			</div>
			<div ref={frame}>
				<div
					ref={display}
					tabIndex={-1}
					className={cn(DISPLAY, "outline-none focus-visible:ring-2 focus-visible:ring-accent")}
				>
					<div aria-hidden className="aspect-[8/5] w-full" />
					<div aria-hidden className="h-9" />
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
							className={cn("absolute inset-x-0 top-0", caption ? "bottom-9" : "bottom-0")}
						>
							<Announce value={setSaid}>{children}</Announce>
						</motion.div>
					</AnimatePresence>
					{caption && <div className="absolute inset-x-0 bottom-0">{caption}</div>}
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
	const [focused, setFocused] = React.useState(false);
	const piled = !focused && !waiting.some((bot) => bot.id === shown);

	const order = [...screens, ...waiting].map((bot) => bot.id).join();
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
								className="relative flex h-9 cursor-pointer touch-manipulation items-center rounded-[10px] px-1 transition-[scale] duration-150 ease-out outline-none select-none focus-visible:ring-2 focus-visible:ring-accent active:scale-[0.97] max-md:h-10 max-md:px-2"
							/>
						}
					>
						<span
							aria-hidden
							className={cn(
								"relative size-7 shrink-0 rounded-lg transition-[background-color,box-shadow] duration-200 ease-out *:size-full! *:transition-[opacity,filter] *:duration-500 *:ease-out",
								waits && "*:grayscale",
								waits && !here && "*:opacity-60",
								waits && piled && "bg-surface ring-2 ring-surface",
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
									className="relative max-w-32 truncate ps-2 pe-2 text-body font-medium"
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
				className="overscroll-x-contain outline-none"
				render={<motion.div layoutScroll />}
			>
				<ScrollArea.Content className="overflow-x-clip">
					<ToggleGroup
						aria-label="Whose screen"
						value={shown ? [shown] : []}
						onValueChange={([id]) => id && onShow(id)}
						className="relative flex w-max min-w-full items-center gap-1 px-1 pt-2 pb-1 max-md:pb-0"
					>
						<AnimatePresence initial={false}>
							{pill && (
								<motion.span
									key="pill"
									aria-hidden
									initial={{ opacity: 0, ...pill }}
									animate={{ opacity: 1, ...pill }}
									exit={{ opacity: 0, transition: GONE }}
									className="absolute start-0 top-1.5 h-9 rounded-[10px] bg-ground ring-1 ring-ink/12 max-md:h-10"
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
									className="mx-2 h-5 w-px shrink-0 bg-ink/12"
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
									className="shrink-0 ps-1 pe-2 text-caption text-nowrap text-ink/70 tabular-nums"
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

export function ScreenCaption({ busy, children }: { busy?: boolean; children: React.ReactNode }) {
	return (
		<div className="flex h-9 items-center gap-2 border-t bg-ground px-3 text-caption text-ink/70">
			{busy ? (
				<Ring size={12} color="currentColor" />
			) : (
				<HugeiconsIcon icon={ViewIcon} className="size-3.5 shrink-0" />
			)}
			<span className="min-w-0 truncate">{children}</span>
		</div>
	);
}

function Faces({ of }: { of: readonly TeamBot[] }) {
	const shown = of.slice(0, of.length > 3 ? 2 : 3);
	return (
		<span aria-hidden className="flex items-center -space-x-2">
			{shown.map((bot) => (
				<span
					key={bot.id}
					className="size-8 rounded-[30%] bg-ground ring-2 ring-ground *:size-full! sm:size-10"
				>
					{bot.face}
				</span>
			))}
			{of.length > shown.length && (
				<span className="grid size-8 place-items-center rounded-full bg-ink/6 text-caption text-ink/70 tabular-nums ring-2 ring-ground sm:size-10">
					+{of.length - shown.length}
				</span>
			)}
		</span>
	);
}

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
		return () => announce((was) => (was === said ? undefined : was));
	}, [announce, title, detail]);
	return (
		<div className="@container-size grid size-full grid-cols-1 place-items-center overflow-y-auto bg-ink/6 px-4 text-center">
			<div className="flex max-w-72 min-w-0 flex-col items-center gap-2">
				<div className="[@container(max-height:9rem)]:hidden">
					<Faces of={faces} />
				</div>
				<div>
					<p className="line-clamp-2 font-medium text-balance wrap-anywhere">{title}</p>
					<p className="line-clamp-2 text-caption text-pretty wrap-anywhere text-ink/70">
						{detail}
					</p>
				</div>
				{children}
			</div>
		</div>
	);
}

const NoticeButton = (props: Omit<React.ComponentProps<typeof Button>, "className">) => (
	<Button size="sm" className="px-2 max-md:h-10" {...props} />
);

export function ScreenTaken({
	bot,
	by,
	why,
	onWatch,
	onShared,
}: {
	bot: TeamBot;
	by: TeamBot;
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
			<div className="flex max-w-full flex-wrap justify-center gap-1">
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

export function ScreenWait({
	bot,
	holders,
	waited,
}: {
	bot: TeamBot;
	holders: readonly TeamBot[];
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
			<p className="flex items-center gap-2 text-caption text-ink/70 tabular-nums">
				<Ring size={12} color="currentColor" />
				{clock(waited)} of 5:00
			</p>
		</ScreenNotice>
	);
}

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
