import { ScrollArea } from "@base-ui/react/scroll-area";
import {
	Alert02Icon,
	ArrowLeft01Icon,
	ArrowRight01Icon,
	ArrowUp01Icon,
	Cancel01Icon,
	Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { Ring } from "loading-dev";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { Content } from "#/components/app-requests.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import { PublishedFiles } from "#/components/published-files.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { Drawer, DrawerContent, DrawerTitle } from "#/components/ui/drawer.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";
import {
	ANSWERED,
	isOver,
	needsOwner,
	progress,
	type Task,
	type TaskHandlers,
	type Tone,
	type UncertainAction,
	type UncertainAnswer,
} from "#/lib/tasks.ts";

const TAPPABLE =
	"cursor-pointer touch-manipulation select-none outline-none [-webkit-tap-highlight-color:transparent] focus-visible:ring-2 focus-visible:ring-ring";

function Face({ bot, className }: { bot: string; className?: string }) {
	return (
		<span className={cn("shrink-0 *:size-full", className)}>
			<DittoMark bot={bot} still />
		</span>
	);
}

function Mark({ tone }: { tone: Tone }) {
	if (tone === "quiet") return null;
	if (tone === "live") {
		return (
			<span aria-hidden className="text-signal">
				<Ring size={14} color="currentColor" />
			</span>
		);
	}
	if (tone === "you")
		return <span aria-hidden className="block size-2 shrink-0 rounded-full bg-signal" />;
	return (
		<HugeiconsIcon
			icon={tone === "done" ? Tick02Icon : tone === "bad" ? Alert02Icon : Cancel01Icon}
			aria-hidden
			className={cn(
				"size-4 text-muted-foreground",
				tone === "done" && "text-success",
				tone === "bad" && "text-destructive",
			)}
		/>
	);
}

function report(task: Task): { before: string; after?: string } {
	switch (task.phase) {
		case "pending":
			return { before: "Is being handed" };
		case "assigned":
		case "waiting":
			return { before: "Took on" };
		case "running":
			return { before: task.action?.status === "once" ? "Is trying once more on" : "Took on" };
		case "proposed":
			return { before: "Sent Ditto a result for", after: "Not checked yet." };
		case "verifying":
			return { before: "Sent Ditto a result for", after: "Ditto is checking it." };
		case "returned":
			return { before: "Got more to do on" };
		case "verified":
			return { before: "Finished", after: "Checked by Ditto." };
		case "stalled":
			return { before: "Went quiet on" };
		case "failed":
			return { before: "Couldn’t finish" };
		case "approval":
			return { before: "Needs your OK for" };
		case "uncertain":
			return { before: "Needs your answer on" };
		case "cancelled":
			return { before: "Stopped, because you cancelled" };
	}
}

export function TaskNotice({
	task,
	time,
	onAnswer,
}: {
	task: Task;
	time: string;
	onAnswer?: () => void;
}) {
	const { before, after } = report(task);
	const { tone } = progress(task);
	const explained =
		task.phase === "returned" ||
		task.phase === "stalled" ||
		task.phase === "failed" ||
		(task.phase === "proposed" && task.next !== undefined) ||
		(task.phase === "uncertain" && task.action !== undefined && task.action.status !== "waiting");
	const result =
		task.phase === "proposed" || task.phase === "verifying" || isOver(task)
			? task.files
			: undefined;
	return (
		<article
			aria-label={`Update from ${task.bot}`}
			className="message-in flex w-fit max-w-full gap-3 rounded-xl border bg-card p-3 pe-4 sm:max-w-[80%]"
		>
			<Face bot={task.bot} className="size-9" />
			<div className="flex min-w-0 flex-col gap-2">
				<div>
					<p className="flex items-center gap-1.5 text-caption text-muted-foreground">
						<span className="font-medium text-foreground">{task.bot}</span>
						<time className="tabular-nums">{time}</time>
						{tone !== "live" && <Mark tone={tone} />}
					</p>
					<p className="text-pretty">
						{before} <span className="font-medium">{task.title}</span>.{after && ` ${after}`}
					</p>
					{explained && (
						<p className="text-pretty text-muted-foreground">
							{task.note ??
								(task.action &&
									task.action.status !== "waiting" &&
									ANSWERED[task.action.status])}{" "}
							{task.next}
						</p>
					)}
				</div>
				{task.phase === "cancelled" && <Effects task={task} />}
				{result && <PublishedFiles files={result} />}
				{onAnswer && (
					<Button variant="outline" className="self-start max-md:h-11" onClick={onAnswer}>
						Answer
					</Button>
				)}
			</div>
		</article>
	);
}

function pillLabel(tasks: readonly Task[]): string {
	const asking = tasks.filter(needsOwner);
	const [only] = asking.length > 0 ? asking : tasks;
	if (asking.length > 1) return `${asking.length} tasks need you`;
	if (only && (asking.length === 1 || tasks.length === 1)) return progress(only).line;
	const quiet = tasks.find(({ phase }) => phase === "stalled");
	return quiet ? progress(quiet).line : `${tasks.length} tasks in progress`;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

const FRAME = {
	open: { type: "spring", duration: 0.42, bounce: 0 },
	close: { type: "spring", duration: 0.3, bounce: 0 },
	still: { duration: 0 },
} as const;
const INSIDE = {
	enter: { duration: 0.28, ease: EASE_OUT, delay: 0.07 },
	leave: { duration: 0.11, ease: EASE_OUT },
} as const;

const PILL_CHROME = 40;

const PANEL_WIDTH = 384;

function useSize<T extends HTMLElement>() {
	const [node, ref] = useState<T | null>(null);
	const [size, setSize] = useState<{ width: number; height: number; was?: number }>();
	useEffect(() => {
		if (!node) return;
		const observer = new ResizeObserver(([entry]) => {
			const box = entry?.borderBoxSize[0];
			if (!box) return;
			setSize((last) => ({ width: box.inlineSize, height: box.blockSize, was: last?.height }));
		});
		observer.observe(node);
		return () => observer.disconnect();
	}, [node]);
	return [ref, size] as const;
}

function Unroll({ folds = false, children }: { folds?: boolean; children: ReactNode }) {
	const still = useReducedMotion();
	const [ref, size] = useSize<HTMLDivElement>();
	const placed = !folds && size?.was === undefined;
	const shrinks = size?.was !== undefined && size.was > size.height;
	return (
		<motion.div
			initial={folds ? { height: 0 } : false}
			animate={{ height: size?.height ?? (folds ? 0 : "auto") }}
			exit={{ height: 0, transition: still ? FRAME.still : FRAME.close }}
			transition={still || placed ? FRAME.still : shrinks ? FRAME.close : FRAME.open}
			className="relative overflow-clip"
		>
			<div ref={ref} className={cn("inset-x-0 bottom-0", (folds || size) && "absolute")}>
				{children}
			</div>
		</motion.div>
	);
}

export function TaskPill({
	tasks,
	open,
	onOpenChange,
	onCancel,
	onAnswer,
}: {
	tasks: readonly Task[];
	open: boolean | string;
	onOpenChange: (open: boolean) => void;
} & Partial<TaskHandlers>) {
	const phone = useIsMobile();
	const still = useReducedMotion();
	const [seen, setSeen] = useState<readonly string[]>([]);
	const [sending, setSending] = useState<Readonly<Record<string, Decision | undefined>>>({});
	const decide = async (id: string, decision: Decision) => {
		if (sending[id]) return;
		setSending((all) => ({ ...all, [id]: decision }));
		try {
			const refused = await (decision === "cancel" ? onCancel?.(id) : onAnswer?.(id, decision));
			if (refused) {
				toast({
					id: "notice-task",
					state: "error",
					message: "Nothing changed",
					description: refused,
				});
			}
		} finally {
			setSending((all) => ({ ...all, [id]: undefined }));
		}
	};
	const frame = useRef<HTMLDivElement>(null);
	const toggle = useRef<HTMLButtonElement>(null);
	const [lead, leadSize] = useSize<HTMLSpanElement>();
	const live = tasks
		.filter((task) => !isOver(task) || (task.phase === "failed" && !seen.includes(task.id)))
		.sort((a, b) => Number(needsOwner(b)) - Number(needsOwner(a)));
	const isOpen = open !== false;
	const [opened, setOpened] = useState(open);
	if (isOpen && open !== opened) setOpened(open);
	const unrolled = isOpen && !phone;
	const change = (next: boolean) => {
		if (!next) {
			setSeen(tasks.filter(({ phase }) => phase === "failed").map(({ id }) => id));
			if (frame.current?.contains(document.activeElement)) toggle.current?.focus();
		}
		onOpenChange(next);
	};
	const close = useRef(change);
	useEffect(() => {
		close.current = change;
	});
	useEffect(() => {
		if (!unrolled) return;
		const onPointerDown = (event: PointerEvent) => {
			if (event.target instanceof Node && !frame.current?.contains(event.target)) {
				close.current(false);
			}
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [unrolled]);

	const asking = live.filter(needsOwner);
	const first = live.length === 1 ? live[0] : asking.length === 1 ? asking[0] : undefined;
	const panel = (
		<TaskPanel
			key={String(opened)}
			tasks={tasks}
			listed={[...live, ...tasks.filter(({ phase }) => phase === "cancelled")]}
			first={typeof opened === "string" ? opened : first?.id}
			phone={phone}
			sending={sending}
			cancellable={onCancel !== undefined}
			onDecide={decide}
		/>
	);
	const bots = [...new Set(live.map(({ bot }) => bot))].slice(0, 3);
	const label = live.length > 0 ? pillLabel(live) : "All settled";
	const tucked = { opacity: 0, y: still ? 0 : 8, scale: still ? 1 : 0.96 };
	return (
		<>
			<AnimatePresence initial={false}>
				{(live.length > 0 || isOpen) && (
					<motion.div
						key="pill"
						data-slot="task-pill"
						className="relative flex max-w-full justify-center"
						initial={tucked}
						animate={
							phone && isOpen
								? { ...tucked, transition: INSIDE.leave }
								: {
										opacity: 1,
										y: 0,
										scale: 1,
										transition: { ...INSIDE.enter, delay: phone ? 0.15 : 0 },
									}
						}
						exit={{ ...tucked, transition: { duration: 0.15, ease: EASE_OUT } }}
					>
						<span role="status" className="sr-only">
							{label}
						</span>
						<span
							aria-hidden
							className="absolute -inset-x-10 -top-6 -bottom-4 -z-10 bg-radial-[closest-side] from-background from-60% to-transparent"
						/>
						<motion.div
							ref={frame}
							initial={false}
							animate={{
								width: unrolled ? PANEL_WIDTH : leadSize ? leadSize.width + PILL_CHROME : "auto",
							}}
							transition={still ? FRAME.still : unrolled ? FRAME.open : FRAME.close}
							onKeyDown={(event) => {
								if (event.key !== "Escape" || !unrolled) return;
								event.stopPropagation();
								change(false);
							}}
							className="pointer-events-auto max-w-full overflow-clip rounded-[23px] border border-foreground/10 bg-popover bg-clip-padding text-popover-foreground shadow-lg transition-[scale] duration-200 ease-out-strong has-[>button[aria-expanded=false]:active]:scale-97 md:rounded-[19px]"
						>
							<AnimatePresence initial={false}>
								{unrolled && (
									<Unroll key="panel" folds>
										<motion.div
											initial={{ opacity: 0, y: still ? 0 : 12 }}
											animate={{ opacity: 1, y: 0, transition: INSIDE.enter }}
											exit={{ opacity: 0, transition: INSIDE.leave }}
											className="p-1.5"
										>
											{panel}
										</motion.div>
									</Unroll>
								)}
							</AnimatePresence>
							<button
								ref={toggle}
								type="button"
								aria-expanded={isOpen}
								aria-haspopup={phone ? "dialog" : undefined}
								onClick={() => change(!isOpen)}
								className={cn(
									TAPPABLE,
									"group/pill relative flex h-11 w-full items-center justify-between rounded-[inherit] aria-expanded:rounded-t-none ps-1.5 pe-3 text-body font-medium transition-colors duration-150 hover:bg-muted focus-visible:ring-inset md:h-9",
								)}
							>
								<span
									aria-hidden
									className="absolute inset-x-3.5 top-0 h-px bg-border opacity-0 transition-opacity duration-200 group-aria-expanded/pill:opacity-100"
								/>
								<span className="-my-1 -ms-1 min-w-0 overflow-clip p-1 transition-[translate] duration-300 ease-out-strong group-aria-expanded/pill:translate-x-2 motion-reduce:transition-none max-md:translate-x-0! rtl:group-aria-expanded/pill:-translate-x-2">
									<span ref={lead} className="flex w-max items-center gap-2 pe-4">
										<span className="flex -space-x-0.5">
											<AnimatePresence initial={false} mode="popLayout">
												{bots.map((bot) => (
													<motion.span
														key={bot}
														layout={still ? false : "position"}
														initial={{ opacity: 0, scale: still ? 1 : 0.6 }}
														animate={{ opacity: 1, scale: 1 }}
														exit={{ opacity: 0, scale: still ? 1 : 0.6 }}
														transition={{ duration: 0.2, ease: EASE_OUT }}
														className="flex"
													>
														<Face
															bot={bot}
															className="size-8 rounded-full ring-2 ring-popover *:rounded-full md:size-6"
														/>
													</motion.span>
												))}
											</AnimatePresence>
										</span>
										<span className="relative flex">
											<AnimatePresence initial={false} mode="popLayout">
												<motion.span
													key={label}
													initial={{ opacity: 0, y: still ? 0 : 4 }}
													animate={{
														opacity: 1,
														y: 0,
														transition: { ...INSIDE.enter, delay: 0.05 },
													}}
													exit={{ opacity: 0, y: still ? 0 : -4, transition: INSIDE.leave }}
													className="whitespace-nowrap"
												>
													{label}
												</motion.span>
											</AnimatePresence>
										</span>
										{live.some(needsOwner) && <Mark tone="you" />}
									</span>
								</span>
								<HugeiconsIcon
									icon={ArrowUp01Icon}
									aria-hidden
									className="size-4 shrink-0 text-muted-foreground transition-[rotate,translate] duration-300 ease-out-strong group-aria-expanded/pill:-translate-x-1 group-aria-expanded/pill:rotate-180 rtl:group-aria-expanded/pill:translate-x-1 motion-reduce:transition-none"
								/>
							</button>
						</motion.div>
					</motion.div>
				)}
			</AnimatePresence>
			{phone && (
				<Drawer open={isOpen} onOpenChange={change}>
					<DrawerContent className="px-2">
						<DrawerTitle className="sr-only">Tasks</DrawerTitle>
						<Unroll>{panel}</Unroll>
					</DrawerContent>
				</Drawer>
			)}
		</>
	);
}

type Decision = "cancel" | UncertainAnswer;

type View = { at: "list" } | { at: "task" | "cancel"; id: string };

const DEPTH = { list: 0, task: 1, cancel: 2 } as const;

function ViewScroll({ phone, children }: { phone: boolean; children: ReactNode }) {
	if (phone) return children;
	return (
		<ScrollArea.Root className="relative">
			<ScrollArea.Viewport className="max-h-[min(30rem,55dvh)] overscroll-contain rounded-[12px] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
				{children}
			</ScrollArea.Viewport>
			<ScrollArea.Scrollbar className="absolute inset-y-1 end-0.5 flex w-1 justify-center">
				<ScrollArea.Thumb className="w-full rounded-full bg-muted-foreground/25" />
			</ScrollArea.Scrollbar>
		</ScrollArea.Root>
	);
}

function TaskPanel({
	tasks,
	listed,
	first,
	phone,
	sending,
	cancellable,
	onDecide,
}: {
	tasks: readonly Task[];
	listed: readonly Task[];
	first: string | undefined;
	phone: boolean;
	sending: Readonly<Record<string, Decision | undefined>>;
	cancellable: boolean;
	onDecide: (id: string, decision: Decision) => Promise<void>;
}) {
	const [view, setView] = useState<View>(first ? { at: "task", id: first } : { at: "list" });
	const still = useReducedMotion();
	const root = useRef<HTMLDivElement>(null);
	const settled = useRef(false);
	const [way, setWay] = useState(1);
	const go = (next: View) => {
		setWay(DEPTH[next.at] >= DEPTH[view.at] ? 1 : -1);
		setView(next);
	};
	const task = view.at === "list" ? undefined : tasks.find(({ id }) => id === view.id);
	const cancelling = view.at === "cancel" && task !== undefined && !isOver(task);
	const id = task ? `${cancelling ? "cancel" : "task"}-${task.id}` : "list";
	const focusStart = useCallback(
		() =>
			root.current
				?.querySelector<HTMLElement>(`[data-view="${CSS.escape(id)}"] [data-start]`)
				?.focus({ preventScroll: true }),
		[id],
	);
	useEffect(() => {
		if (phone && !settled.current) {
			settled.current = true;
			return;
		}
		focusStart();
	}, [focusStart, phone]);
	const decide = (decision: Decision) => {
		if (!task) return;
		focusStart();
		return onDecide(task.id, decision);
	};

	const shift = still ? 0 : 16;
	return (
		<div ref={root} role="group" aria-label="Tasks" className="relative">
			<AnimatePresence initial={false} mode="popLayout" anchorY="bottom" custom={way}>
				<motion.div
					key={id}
					data-view={id}
					custom={way}
					variants={{
						enter: (from: number) => ({ opacity: 0, x: from * shift }),
						here: { opacity: 1, x: 0, transition: { ...INSIDE.enter, delay: 0.04 } },
						leave: (to: number) => ({ opacity: 0, x: -to * shift, transition: INSIDE.leave }),
					}}
					initial="enter"
					animate="here"
					exit="leave"
					className="w-full"
				>
					<ViewScroll phone={phone}>
						{!task ? (
							<ul className="flex flex-col">
								{listed.map((each, at) => (
									<li key={each.id}>
										<TaskRow
											task={each}
											start={at === 0}
											onOpen={() => go({ at: "task", id: each.id })}
										/>
									</li>
								))}
							</ul>
						) : cancelling ? (
							<CancelTask
								task={task}
								phone={phone}
								onKeep={() => go({ at: "task", id: task.id })}
								busy={sending[task.id] !== undefined}
								onConfirm={async () => {
									await decide("cancel");
									go({ at: "task", id: task.id });
								}}
							/>
						) : (
							<TaskDetail
								task={task}
								phone={phone}
								onBack={tasks.length > 1 ? () => go({ at: "list" }) : undefined}
								onCancel={cancellable ? () => go({ at: "cancel", id: task.id }) : undefined}
								sending={sending[task.id]}
								onAnswer={(answer) => void decide(answer)}
							/>
						)}
					</ViewScroll>
				</motion.div>
			</AnimatePresence>
		</div>
	);
}

function TaskRow({ task, start, onOpen }: { task: Task; start: boolean; onOpen: () => void }) {
	const { line, tone } = progress(task);
	return (
		<button
			type="button"
			data-start={start || undefined}
			onClick={onOpen}
			className={cn(
				TAPPABLE,
				"flex min-h-15 w-full items-center gap-3 rounded-[12px] px-2 py-2 text-start focus-visible:ring-inset transition-colors duration-150 hover:bg-muted active:bg-muted",
			)}
		>
			<Face bot={task.bot} className="size-9" />
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="truncate font-medium">{task.title}</span>
				<span
					className={cn(
						"truncate text-caption text-muted-foreground",
						tone === "bad" && "text-destructive",
					)}
				>
					{line}
				</span>
			</span>
			<Mark tone={tone} />
			<HugeiconsIcon
				icon={ArrowRight01Icon}
				aria-hidden
				className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
			/>
		</button>
	);
}

function TaskDetail({
	task,
	phone,
	sending,
	onBack,
	onCancel,
	onAnswer,
}: {
	task: Task;
	phone: boolean;
	sending: Decision | undefined;
	onBack?: () => void;
	onCancel?: () => void;
	onAnswer: (answer: UncertainAnswer) => void;
}) {
	const { line, tone } = progress(task);
	return (
		<section aria-label={`Task: ${task.title}`} className="flex flex-col gap-4 p-2">
			<div className="flex items-center gap-2">
				{onBack && (
					<Button
						variant="ghost"
						size="icon"
						aria-label="All tasks"
						onClick={onBack}
						className="-ms-1 rounded-full max-md:-ms-2 max-md:-me-1 max-md:size-11"
					>
						<HugeiconsIcon icon={ArrowLeft01Icon} className="rtl:rotate-180" />
					</Button>
				)}
				<div className="min-w-0 flex-1">
					<h2 data-start tabIndex={-1} className="font-medium text-balance outline-none">
						{task.title}
					</h2>
					<p
						role="status"
						className={cn(
							"text-caption text-muted-foreground",
							tone === "bad" && "text-destructive",
						)}
					>
						{line}
					</p>
				</div>
				<span className="pe-1">
					<Mark tone={tone} />
				</span>
			</div>
			{(task.note ?? task.next) && (
				<p className="px-1 text-pretty text-muted-foreground">
					{task.note} {task.next && <span className="text-foreground">{task.next}</span>}
				</p>
			)}
			{task.action && (
				<Uncertain
					action={task.action}
					answerable={task.phase === "uncertain" || task.action.awaited === true}
					phone={phone}
					sending={sending}
					onAnswer={onAnswer}
				/>
			)}
			{task.subtasks && (
				<ul aria-label="Subtasks" className="flex flex-col gap-2 px-1">
					{task.subtasks.map((subtask) => {
						const { line, tone } = progress(subtask);
						return (
							<li key={subtask.id} className="flex items-start gap-2.5">
								<span className="grid h-lh w-4 shrink-0 place-items-center">
									<Mark tone={tone} />
								</span>
								<span className="min-w-0 text-pretty">
									{subtask.title}
									<span className="text-muted-foreground">{` · ${line}`}</span>
								</span>
							</li>
						);
					})}
				</ul>
			)}
			{task.phase === "cancelled" && (
				<div className="px-1 empty:hidden">
					<Effects task={task} />
				</div>
			)}
			{task.files && (
				<div className="flex px-1">
					<PublishedFiles files={task.files} />
				</div>
			)}
			{onCancel && !isOver(task) && (
				<Button
					variant="outline"
					size={phone ? "default" : "sm"}
					className="mx-1 text-muted-foreground hover:text-destructive max-md:h-11 md:self-start"
					loading={sending === "cancel"}
					disabled={sending !== undefined}
					onClick={onCancel}
				>
					<HugeiconsIcon icon={Cancel01Icon} data-icon="inline-start" />
					Cancel task
				</Button>
			)}
		</section>
	);
}

function Answers({ phone, children }: { phone: boolean; children: ReactNode }) {
	return <div className={cn("flex gap-2", phone ? "flex-col *:h-11" : "*:flex-1")}>{children}</div>;
}

function Uncertain({
	action,
	answerable,
	phone,
	sending,
	onAnswer,
}: {
	action: UncertainAction;
	answerable: boolean;
	phone: boolean;
	sending: Decision | undefined;
	onAnswer: (answer: UncertainAnswer) => void;
}) {
	return (
		<div role="group" aria-label="Uncertain action" className="flex flex-col gap-3 px-1">
			<p className="text-pretty">{action.happened}</p>
			{action.change ? (
				<Content app={action.change.app} content={action.change.content} />
			) : (
				<code className="rounded-lg bg-muted px-3 py-2 font-mono text-[0.8125rem] wrap-anywhere whitespace-pre-wrap">
					{action.command}
				</code>
			)}
			{action.status !== "waiting" ? (
				<p className="text-pretty text-muted-foreground">{ANSWERED[action.status]}</p>
			) : (
				answerable && (
					<>
						<p className="font-medium text-pretty">{action.risk}</p>
						<Answers phone={phone}>
							<Button
								variant="secondary"
								loading={sending === "once"}
								disabled={sending !== undefined}
								onClick={() => onAnswer("once")}
							>
								Try once more
							</Button>
							<Button
								variant="outline"
								loading={sending === "declined"}
								disabled={sending !== undefined}
								onClick={() => onAnswer("declined")}
							>
								Don’t try again
							</Button>
						</Answers>
					</>
				)
			)}
		</div>
	);
}

export function UncertainCard({
	action,
	onAnswer,
}: {
	action: UncertainAction;
	onAnswer: (answer: UncertainAnswer) => Promise<string | undefined>;
}) {
	const phone = useIsMobile() ?? false;
	const [sending, setSending] = useState<UncertainAnswer>();
	return (
		<Card className="w-full" role="region" aria-label="Uncertain action">
			<CardPanel className="px-4">
				<Uncertain
					action={action}
					answerable
					phone={phone}
					sending={sending}
					onAnswer={(answer) => {
						setSending(answer);
						void onAnswer(answer).then((refused) => {
							setSending(undefined);
							if (refused) {
								toast({
									id: "notice-uncertain",
									state: "error",
									message: "Nothing changed",
									description: refused,
								});
							}
						});
					}}
				/>
			</CardPanel>
		</Card>
	);
}

function CancelTask({
	task,
	phone,
	busy,
	onKeep,
	onConfirm,
}: {
	task: Task;
	phone: boolean;
	busy: boolean;
	onKeep: () => void;
	onConfirm: () => void;
}) {
	const unfinished = task.subtasks?.filter((subtask) => !isOver(subtask)) ?? [];
	return (
		<section aria-label={`Cancel ${task.title}`} className="flex flex-col gap-4 p-3">
			<div className="flex flex-col gap-1">
				<h2 data-start tabIndex={-1} className="font-medium text-balance outline-none">
					Cancel “{task.title}”?
				</h2>
				<p className="text-pretty text-muted-foreground">
					{unfinished.length > 0
						? `${task.lead ?? task.bot} stops, and so does ${unfinished.map(({ title, bot }) => `${bot}’s “${title}”`).join(" and ")}.`
						: `${task.lead ?? task.bot} stops working on it.`}{" "}
					{task.files && "Published files stay. "}Anything already sent isn’t undone.
				</p>
			</div>
			<Answers phone={phone}>
				<Button variant="destructive" loading={busy} disabled={busy} onClick={onConfirm}>
					Cancel task
				</Button>
				<Button variant="outline" disabled={busy} onClick={onKeep}>
					Keep going
				</Button>
			</Answers>
		</section>
	);
}

function Effects({ task }: { task: Task }) {
	const groups = [
		{ label: "Already happened", items: task.confirmed },
		{ label: "Couldn’t confirm", items: task.unknown },
	].filter(({ items }) => items?.length);
	if (groups.length === 0) return null;
	return (
		<dl className="flex flex-col gap-2">
			{groups.map(({ label, items }) => (
				<div key={label}>
					<dt className="text-caption text-muted-foreground">{label}</dt>
					{items?.map((item) => (
						<dd key={item} className="text-pretty text-foreground">
							{item}
						</dd>
					))}
				</div>
			))}
		</dl>
	);
}
