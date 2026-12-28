import {
	Alert02Icon,
	ArrowDown01Icon,
	ArrowLeft01Icon,
	ArrowRight01Icon,
	Cancel01Icon,
	CheckmarkCircle02Icon,
	Clock01Icon,
	HandIcon,
	StopCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Ring } from "loading-dev";
import { type ReactNode, useId, useState } from "react";
import { flushSync } from "react-dom";

import { AppTile } from "#/components/app-tile.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import { TaskSheet, UnsentNotice } from "#/components/model-access.tsx";
import { PublishedFiles } from "#/components/published-files.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Card } from "#/components/ui/card.tsx";
import { ConversationBubble, ConversationContent } from "#/components/ui/conversation.tsx";
import { ConversationPane, listNames, useDocked } from "#/components/workspace.tsx";
import { cn } from "#/lib/cn.ts";
import {
	isOpenThread,
	isTrouble,
	minutesInWords,
	type WorkThread,
	workThreadNote,
	type WorkThreadPhase,
	workThreadPhase,
	type WorkThreadResult,
	workThreadWords,
} from "#/lib/work-threads.ts";

const MARKS: Record<WorkThreadPhase, { icon?: typeof HandIcon; className: string }> = {
	place: { icon: Clock01Icon, className: "text-ink/70" },
	computer: { icon: Clock01Icon, className: "text-ink/70" },
	working: { className: "text-accent" },
	checking: { className: "text-accent" },
	"needs-you": { icon: HandIcon, className: "text-ink" },
	done: { icon: CheckmarkCircle02Icon, className: "text-ink" },
	failed: { icon: Alert02Icon, className: "text-danger" },
	stopped: { icon: StopCircleIcon, className: "text-ink/70" },
	stalled: { icon: Alert02Icon, className: "text-danger" },
	"starting-again": { className: "text-accent" },
};

function PhaseMark({
	thread,
	size = 16,
	className,
}: {
	thread: WorkThread;
	size?: 12 | 16;
	className?: string;
}) {
	const mark = thread.filesUnsaved ? MARKS.failed : MARKS[workThreadPhase(thread)];
	return (
		<span aria-hidden className={cn("grid shrink-0 place-items-center", mark.className, className)}>
			{mark.icon ? (
				<HugeiconsIcon icon={mark.icon} size={size} />
			) : (
				<Ring size={size} color="currentColor" />
			)}
		</span>
	);
}

const StateLine = ({ thread }: { thread: WorkThread }) => (
	<span className={cn("text-caption text-ink/70 tabular-nums", isTrouble(thread) && "text-danger")}>
		{workThreadWords(thread)}{" "}
		<span className="whitespace-nowrap">
			· {thread.minutes === 0 ? "under 1 min" : minutesInWords(thread.minutes)}
		</span>
	</span>
);

const cardOf = (id: string) =>
	document.querySelector<HTMLElement>(`[data-work-thread="${CSS.escape(id)}"]`);

export type LeftFor = "card" | "message box";

function focusOnceShown(place: HTMLElement) {
	const scrollsIntoPlace = place.closest("[data-pending-scroll]");
	if (!scrollsIntoPlace) return place.focus();
	new MutationObserver((_, observer) => {
		observer.disconnect();
		place.focus();
	}).observe(scrollsIntoPlace, { attributeFilter: ["data-pending-scroll"] });
}

export function focusAfterThread(id: string, to: LeftFor) {
	const place =
		to === "card"
			? (cardOf(id) ?? document.querySelector<HTMLElement>("[data-earlier-threads]"))
			: document.querySelector<HTMLElement>('textarea[aria-label^="Message "]');
	if (place) focusOnceShown(place);
}

export function useOpenedWorkThread(initial?: string) {
	const [opened, setOpened] = useState<{ id: string; byOwner: boolean } | undefined>(
		initial ? { id: initial, byOwner: false } : undefined,
	);
	return {
		id: opened?.id,
		takesFocus: opened?.byOwner ?? false,
		open: (id: string) => setOpened({ id, byOwner: true }),
		close: () => setOpened(undefined),
		leave: (to: LeftFor = "card") => {
			if (!opened) return;
			flushSync(() => setOpened(undefined));
			focusAfterThread(opened.id, to);
		},
	};
}

export function useStopWorkThread(onStop: (id: string) => void) {
	const [asked, setAsked] = useState<{ thread: WorkThread; from: Element | null }>();
	const [open, setOpen] = useState(false);
	const backTo = () => {
		if (!asked) return true;
		const { from, thread } = asked;
		if (from instanceof HTMLElement && from !== document.body && from.isConnected) return from;
		const pane = document.querySelector<HTMLElement>("[data-leave-thread]");
		return pane ?? cardOf(thread.id) ?? true;
	};
	return {
		ask: (thread: WorkThread) => {
			setAsked({ thread, from: document.activeElement });
			setOpen(true);
		},
		sheet: (
			<TaskSheet
				open={open}
				finalFocus={backTo}
				onOpenChange={setOpen}
				title={`Stop “${asked?.thread.title ?? ""}”?`}
				description="It ends now, with any command it’s running. Published files stay, and nothing already sent is undone."
				actions={
					<>
						<Button
							variant="destructive"
							onClick={() => {
								if (asked) onStop(asked.thread.id);
								setOpen(false);
							}}
						>
							Stop thread
						</Button>
						<Button variant="ghost" autoFocus onClick={() => setOpen(false)}>
							Keep going
						</Button>
					</>
				}
			/>
		),
	};
}

export interface WorkThreadDoors {
	onOpen: (id: string) => void;
	onAnswer?: () => void;
	onStop?: (thread: WorkThread) => void;
}

export function WorkThreadCard({
	thread,
	onOpen,
	onAnswer,
	onStop,
}: { thread: WorkThread } & WorkThreadDoors) {
	const { id, title, result, latest } = thread;
	const note = workThreadNote(thread);
	const phase = workThreadPhase(thread);
	const words = result ? undefined : (note ?? (phase === "working" ? latest : undefined));
	const inset = "ms-3 ps-8 pe-4 pt-1 pb-4";
	return (
		<Card className="message-in w-full max-w-md" role="group" aria-label={`Thread: ${title}`}>
			<div className="p-1">
				<button
					type="button"
					data-work-thread={id}
					onClick={() => onOpen(id)}
					className="flex w-full cursor-pointer touch-manipulation items-start gap-3 rounded-lg p-3 text-start transition-[background-color,scale] duration-150 ease-out outline-none select-none [-webkit-tap-highlight-color:transparent] focus-visible:ring-3 focus-visible:ring-accent/50 active:scale-[0.98] motion-reduce:active:scale-100 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-ink/6"
				>
					<PhaseMark thread={thread} className="relative top-0.5" />
					<span className="flex min-w-0 flex-1 flex-col gap-1">
						<span dir="auto" className="font-medium text-pretty wrap-anywhere">
							{title}
						</span>
						<StateLine thread={thread} />
						{words && (
							<span
								className={cn("text-pretty wrap-anywhere text-ink/70", !note && "line-clamp-2")}
							>
								{words}
							</span>
						)}
					</span>
					<HugeiconsIcon
						icon={ArrowRight01Icon}
						aria-hidden
						className="relative top-0.5 size-4 shrink-0 text-ink/70 rtl:rotate-180"
					/>
				</button>
			</div>
			{result && (
				<div className={cn("flex flex-col gap-3", inset)}>
					<p className="text-pretty whitespace-pre-line wrap-anywhere">{result.text}</p>
					<ResultExtras result={result} />
				</div>
			)}
			{isOpenThread(thread) && (phase === "needs-you" || onStop) && (
				<div className={cn("flex gap-2", inset)}>
					{phase === "needs-you" && (
						<Button className="max-md:h-11" onClick={() => (onAnswer ? onAnswer() : onOpen(id))}>
							Answer<span className="sr-only"> “{title}”</span>
						</Button>
					)}
					{onStop && (
						<Button variant="outline" className="max-md:h-11" onClick={() => onStop(thread)}>
							Stop<span className="sr-only"> “{title}”</span>
						</Button>
					)}
				</div>
			)}
		</Card>
	);
}

export function WorkThreadCards({
	threads,
	...doors
}: { threads: readonly WorkThread[] } & WorkThreadDoors) {
	if (threads.length === 0) return null;
	return (
		<ul className="flex flex-col gap-2">
			{threads.map((thread) => (
				<li key={thread.id}>
					<WorkThreadCard thread={thread} {...doors} />
				</li>
			))}
		</ul>
	);
}

export function EarlierWorkThreads({
	threads,
	startsOpen = false,
	...doors
}: { threads: readonly WorkThread[]; startsOpen?: boolean } & WorkThreadDoors) {
	const [open, setOpen] = useState(startsOpen);
	const id = useId();
	if (threads.length === 0) return null;
	return (
		<div className="flex flex-col items-start gap-1">
			<Button
				variant="ghost"
				data-earlier-threads
				className="px-2 text-ink/70 max-md:h-11"
				aria-expanded={open}
				aria-controls={id}
				onClick={() => setOpen(!open)}
			>
				<HugeiconsIcon
					icon={ArrowDown01Icon}
					aria-hidden
					className={cn(
						"size-4 transition-[rotate] duration-200 ease-out-strong motion-reduce:transition-none",
						open && "rotate-180",
					)}
				/>
				{open
					? "Hide earlier threads"
					: `${threads.length} earlier ${threads.length === 1 ? "thread" : "threads"}`}
			</Button>
			<div id={id} className="w-full empty:hidden">
				{open && (
					<WorkThreadCards
						threads={threads.map((thread) => ({ ...thread, result: undefined }))}
						{...doors}
					/>
				)}
			</div>
		</div>
	);
}

const ResultExtras = ({ result: { files, appsRead } }: { result: WorkThreadResult }) => (
	<>
		<PublishedFiles files={files} />
		{appsRead.length > 0 && (
			<p className="flex items-center gap-2 text-caption text-ink/70">
				<span className="flex gap-1">
					{appsRead.map((app) => (
						<AppTile key={app.id} app={app} size={20} />
					))}
				</span>
				<span className="min-w-0 text-pretty">
					Read {listNames(appsRead.map(({ name }) => name))}
				</span>
			</p>
		)}
	</>
);

export const WorkThreadReply = ({ result }: { result: WorkThreadResult }) => (
	<ConversationBubble className="gap-3">
		<ConversationContent className="whitespace-pre-line">{result.text}</ConversationContent>
		<ResultExtras result={result} />
	</ConversationBubble>
);

export const WorkThreadBrief = ({ children }: { children: string }) => (
	<>
		<p className="self-center pb-2 text-caption text-ink/70">Brief</p>
		<ConversationBubble>
			<ConversationContent className="whitespace-pre-line">{children}</ConversationContent>
		</ConversationBubble>
	</>
);

export function WorkThreadNotice({ thread }: { thread: WorkThread }) {
	const note = workThreadNote(thread);
	return (
		note && (
			<p
				role="status"
				className="flex max-w-md items-start gap-2 py-2 ps-1 text-pretty wrap-anywhere text-ink/70"
			>
				<PhaseMark thread={thread} className="relative top-0.5" />
				<span>{note}</span>
			</p>
		)
	);
}

function WorkThreadHead({ thread, bot }: { thread: WorkThread; bot: string }) {
	return (
		<>
			<span className="bot-in size-16 shrink-0 *:size-full!">
				<DittoMark bot={bot} still />
			</span>
			<div className="bot-name-in relative -mt-3 flex max-w-full flex-col items-center rounded-2xl bg-surface px-4 py-2 text-center ring-1 ring-ink/12">
				<h2
					dir="auto"
					title={thread.title}
					className="line-clamp-2 text-body font-semibold wrap-anywhere"
				>
					{thread.title}
				</h2>
				<p role="status" className="flex items-center gap-2">
					<PhaseMark thread={thread} size={12} />
					<StateLine thread={thread} />
				</p>
			</div>
		</>
	);
}

function LeaveThread({
	bot,
	takesFocus,
	onLeave,
}: {
	bot: string;
	takesFocus: boolean;
	onLeave: () => void;
}) {
	const isBesideItsBot = useDocked();
	if (isBesideItsBot) {
		return (
			<Button
				variant="ghost"
				size="icon"
				data-leave-thread
				autoFocus={takesFocus}
				aria-label={`Close this thread, back to ${bot}`}
				className="absolute end-3 top-3 z-10 text-ink/70"
				onClick={onLeave}
			>
				<HugeiconsIcon icon={Cancel01Icon} />
			</Button>
		);
	}
	return (
		<Button
			variant="ghost"
			data-leave-thread
			autoFocus={takesFocus}
			aria-label={`Back to ${bot}`}
			className="absolute start-2 top-3 z-10 max-w-28 px-2 text-ink/70 max-md:h-11 max-md:min-w-11"
			onClick={onLeave}
		>
			<HugeiconsIcon icon={ArrowLeft01Icon} className="rtl:rotate-180" />
			<span className="truncate max-[22rem]:sr-only">{bot}</span>
		</Button>
	);
}

export function WorkThreadPane({
	thread,
	bot,
	takesFocus,
	messages,
	unsent = [],
	onAskBot,
	onSend,
	onSteer,
	onAnswer,
	onStop,
	onLeave,
	maxLength,
}: {
	thread: WorkThread;
	bot: string;
	takesFocus: boolean;
	unsent?: readonly string[];
	onAskBot?: (message: string) => void;
	onAnswer?: () => void;
	onStop: (thread: WorkThread) => void;
	onLeave: (to?: LeftFor) => void;
	messages: ReactNode;
	onSend?: (message: string) => void;
	onSteer?: (message: string) => void;
	maxLength?: number;
}) {
	const isOpen = isOpenThread(thread);
	const hasUnsent = unsent.length > 0;
	const [dismissed, setDismissed] = useState<string>();
	return (
		<ConversationPane
			key={thread.id}
			name={isOpen ? "this thread" : bot}
			label={`Thread: ${thread.title}`}
			header={<WorkThreadHead thread={thread} bot={bot} />}
			leave={<LeaveThread bot={bot} takesFocus={takesFocus} onLeave={() => onLeave()} />}
			messages={messages}
			composer={isOpen ? "running" : "ready"}
			draft={hasUnsent ? unsent.join("\n") : undefined}
			dock={
				hasUnsent &&
				dismissed !== thread.id && (
					<UnsentNotice
						name="The thread"
						count={unsent.length}
						onDismiss={() => setDismissed(thread.id)}
					/>
				)
			}
			foot={
				(isOpen ? onSend : hasUnsent) ? undefined : (
					<div className="flex shrink-0 flex-wrap justify-center gap-2 px-4 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom))]">
						{!isOpen && (
							<Button variant="link" className="max-md:h-11" onClick={() => onLeave("message box")}>
								Ask {bot} for more
							</Button>
						)}
						{isOpen && onAnswer && workThreadPhase(thread) === "needs-you" && (
							<Button className="max-md:h-11" onClick={onAnswer}>
								Answer on the Desk
							</Button>
						)}
						{isOpen && (
							<Button variant="outline" className="max-md:h-11" onClick={() => onStop(thread)}>
								Stop thread
							</Button>
						)}
					</div>
				)
			}
			onSend={isOpen ? onSend : onAskBot}
			onSteer={onSteer}
			onStop={() => onStop(thread)}
			maxLength={maxLength}
		/>
	);
}
