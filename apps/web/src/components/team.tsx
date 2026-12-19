// Group threads and the team timeline (#111): what a thread says and who said it, why it
// stopped, who is in it, how the owner starts one, and the owner's record of the whole team.
// Every sender comes from the Workspace's record, never from a message's text.
import {
	ArrowTurnBackwardIcon,
	Cancel01Icon,
	File02Icon,
	PauseIcon,
	TaskDone01Icon,
	TaskEdit01Icon,
	UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { useId, useRef, useState } from "react";

import type { Account } from "#/components/account.tsx";
import { TaskSheet } from "#/components/model-access.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { Drawer, DrawerClose, DrawerContent, DrawerTitle } from "#/components/ui/drawer.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Label } from "#/components/ui/label.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip.tsx";
import {
	type GroupThread,
	groupThreadName,
	listNames,
	OwnerFace,
	type TeamBot,
	ThreadTile,
} from "#/components/workspace.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";

/** Who sent something: the owner, or one of the workspace's bots, Ditto included. */
export type Sender = "owner" | TeamBot;

/** A sender at the start of a sentence. */
const subjectName = (sender: Sender) => (sender === "owner" ? "You" : sender.name);
/** A sender later in a sentence. */
const objectName = (sender: Sender) => (sender === "owner" ? "you" : sender.name);
const sameSender = (a: Sender, b: Sender) =>
	a === "owner" || b === "owner" ? a === b : a.id === b.id;

function Face({
	sender,
	owner,
	className,
}: {
	sender: Sender;
	owner: Account;
	className?: string;
}) {
	if (sender === "owner") return <OwnerFace account={owner} className={className} />;
	return <span className={cn("block shrink-0 *:size-full!", className)}>{sender.face}</span>;
}

/* ------------------------------------------------------------------------------------------ */
/* In a group thread                                                                            */

export interface ThreadMessage {
	id: string;
	kind: "message";
	from: Sender;
	at: string;
	text: string;
}

/** Something the thread itself records, such as the owner adding a bot. */
export interface ThreadNote {
	id: string;
	kind: "note";
	at: string;
	text: string;
}

export type ThreadItem = ThreadMessage | ThreadNote;

/** Why a thread stopped: a bot hit the hop, rate or delegation-depth limit. */
export type ThreadStop = { bot: TeamBot; at: string } & (
	| { kind: "hops"; with: TeamBot; count: number }
	| { kind: "rate"; count: number }
	| { kind: "depth"; task: string; max: number }
);

/** What happened, then how the thread goes on. */
function stopReason(stop: ThreadStop): { reason: string; next: string } {
	switch (stop.kind) {
		case "hops":
			return {
				reason: `${stop.bot.name} and ${stop.with.name} sent ${stop.count} messages back and forth without you.`,
				next: "Reply to let them continue.",
			};
		case "rate":
			return {
				reason: `The bots sent ${stop.count} messages here in under a minute.`,
				next: "Reply to let them continue.",
			};
		case "depth":
			return {
				reason: `${stop.bot.name} tried to hand “${stop.task}” on as a subtask, but subtasks can only go ${stop.max} levels deep.`,
				next: "Ask Ditto to assign it, or do it yourself.",
			};
	}
}

/** Where a thread stopped: a rule across the thread, the bot that stopped and why. */
export function ThreadStopped({ stop }: { stop: ThreadStop }) {
	const { reason, next } = stopReason(stop);
	return (
		<div role="status" className="my-4 flex flex-col items-center gap-1 text-center">
			<p className="flex w-full items-center gap-3 text-caption text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
				<span className="flex items-center gap-1.5">
					<HugeiconsIcon icon={PauseIcon} aria-hidden className="size-3.5" />
					<span>
						<span className="font-medium text-foreground">{stop.bot.name}</span> stopped the thread
					</span>
					<time className="tabular-nums">{stop.at}</time>
				</span>
			</p>
			<p className="max-w-md text-pretty text-caption text-muted-foreground">
				{reason} {next}
			</p>
		</div>
	);
}

type Run = { kind: "run"; from: Sender; messages: ThreadMessage[] } | ThreadNote;

/** Consecutive messages from one sender, broken by anything the thread itself records. */
function runsOf(items: readonly ThreadItem[]): Run[] {
	const runs: Run[] = [];
	for (const item of items) {
		if (item.kind === "note") {
			runs.push(item);
			continue;
		}
		const last = runs.at(-1);
		if (last?.kind === "run" && sameSender(last.from, item.from)) last.messages.push(item);
		else runs.push({ kind: "run", from: item.from, messages: [item] });
	}
	return runs;
}

/**
 * A group thread's messages. The owner's sit at the end as in any conversation; each bot's run
 * starts with its name and time, with its face beside the run's last message.
 */
export function GroupThreadMessages({
	items,
	stop,
}: {
	items: readonly ThreadItem[];
	/** Why the thread stopped, until the owner replies. */
	stop?: ThreadStop;
}) {
	return (
		<Conversation>
			{runsOf(items).map((run) => {
				if (run.kind === "note") {
					return (
						<p
							key={run.id}
							className="my-3 self-center text-center text-pretty text-caption text-muted-foreground"
						>
							{run.text} <time className="tabular-nums">{run.at}</time>
						</p>
					);
				}
				const [first] = run.messages;
				if (run.from === "owner") {
					return (
						<Conversation key={first?.id} className="mt-3">
							{run.messages.map((message) => (
								<ConversationBubble key={message.id} variant="sent">
									<ConversationContent>{message.text}</ConversationContent>
								</ConversationBubble>
							))}
						</Conversation>
					);
				}
				return (
					<article
						key={first?.id}
						aria-label={`${run.from.name}, ${first?.at}`}
						className="mt-3 grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-2"
					>
						<p className="col-start-2 mb-1 flex items-baseline gap-1.5 ps-1 text-caption text-muted-foreground">
							<span className="font-medium text-foreground">{run.from.name}</span>
							<time className="tabular-nums">{first?.at}</time>
						</p>
						<span className="col-start-1 row-start-2 mb-0.5 size-7 self-end *:size-full!">
							{run.from.face}
						</span>
						<Conversation className="col-start-2 row-start-2">
							{run.messages.map((message) => (
								<ConversationBubble key={message.id}>
									<ConversationContent>{message.text}</ConversationContent>
								</ConversationBubble>
							))}
						</Conversation>
					</article>
				);
			})}
			{stop && <ThreadStopped stop={stop} />}
		</Conversation>
	);
}

/* ------------------------------------------------------------------------------------------ */
/* Members, from the bot panel                                                                  */

const LAST_BOT = "A thread needs at least one bot.";

function Person({ face, name, detail }: { face: React.ReactNode; name: string; detail: string }) {
	return (
		<>
			{face}
			<span className="grid min-w-0 flex-1 leading-tight">
				<span className="truncate font-medium">{name}</span>
				<span className="truncate text-caption text-muted-foreground">{detail}</span>
			</span>
		</>
	);
}

/** The way in: a ghost group icon in the bot panel's top row, as Memory is for one bot. */
export function MembersButton({ thread, onClick }: { thread: GroupThread; onClick: () => void }) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button
						variant="ghost"
						size="icon"
						aria-label={`${groupThreadName(thread)} members`}
						onClick={onClick}
						className="text-muted-foreground hover:text-foreground"
					/>
				}
			>
				<HugeiconsIcon icon={UserGroupIcon} />
			</TooltipTrigger>
			<TooltipContent side="bottom">Members</TooltipContent>
		</Tooltip>
	);
}

/**
 * Who is in a thread, in a sheet of its own like a bot's memory: the floating sheet from the
 * inline end on wider screens, the bottom drawer on phones. Remove on each bot, Add on every
 * other bot in the workspace; only the list scrolls.
 */
export function ThreadMembersSheet({
	thread,
	bots,
	owner,
	open,
	onOpenChange,
	onAdd,
	onRemove,
}: {
	thread: GroupThread;
	/** Every bot in the workspace, Ditto first. */
	bots: readonly TeamBot[];
	owner: Account;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onAdd: (bot: TeamBot) => void;
	onRemove: (bot: TeamBot) => void;
}) {
	const narrow = useIsMobile();
	const rest = bots.filter((bot) => !thread.members.some((member) => member.id === bot.id));
	const only = thread.members.length === 1;
	const count = thread.members.length;
	const header = (
		<div className="flex items-center gap-3">
			<ThreadTile members={thread.members} cut="bg-popover ring-popover" />
			<div className="flex min-w-0 flex-1 flex-col">
				<DrawerTitle className="font-semibold text-balance break-words">
					{`${groupThreadName(thread)} members`}
				</DrawerTitle>
				<span className="text-caption text-muted-foreground tabular-nums">
					{count === 0 ? "Only you" : count === 1 ? "You and 1 bot" : `You and ${count} bots`}
				</span>
			</div>
			{!narrow && (
				<DrawerClose
					render={<Button variant="ghost" size="icon" className="-me-1 text-muted-foreground" />}
					aria-label="Close"
				>
					<HugeiconsIcon icon={Cancel01Icon} />
				</DrawerClose>
			)}
		</div>
	);
	const body = (
		<div className="flex flex-col gap-6 py-4">
			<section aria-labelledby="members-in" className="flex flex-col">
				<h3 id="members-in" className="mb-1 text-caption font-medium text-muted-foreground">
					In this thread
				</h3>
				<ul className="flex flex-col">
					<li className="flex min-h-12 items-center gap-3">
						<Person face={<OwnerFace account={owner} />} name="You" detail="Owner" />
					</li>
					{thread.members.map((bot) => (
						<li key={bot.id} className="flex min-h-12 items-center gap-3">
							<Person
								face={<span className="size-8 shrink-0 *:size-full!">{bot.face}</span>}
								name={bot.name}
								detail={only ? LAST_BOT : bot.role}
							/>
							<Button
								variant="ghost"
								size="sm"
								// Not `disabled`, so the keyboard still reaches the reason beside it.
								aria-disabled={only || undefined}
								aria-label={`Remove ${bot.name}`}
								className="aria-disabled:opacity-50 max-md:h-10"
								onClick={() => !only && onRemove(bot)}
							>
								Remove
							</Button>
						</li>
					))}
				</ul>
			</section>
			{rest.length > 0 && (
				<section aria-labelledby="members-add" className="flex flex-col">
					<h3 id="members-add" className="mb-1 text-caption font-medium text-muted-foreground">
						Add a bot
					</h3>
					<ul className="flex flex-col">
						{rest.map((bot) => (
							<li key={bot.id} className="flex min-h-12 items-center gap-3">
								<Person
									face={<span className="size-8 shrink-0 *:size-full!">{bot.face}</span>}
									name={bot.name}
									detail={bot.role}
								/>
								<Button
									variant="outline"
									size="sm"
									aria-label={`Add ${bot.name}`}
									className="max-md:h-10"
									onClick={() => onAdd(bot)}
								>
									Add
								</Button>
							</li>
						))}
					</ul>
				</section>
			)}
		</div>
	);
	const footer = (
		<p className="flex gap-2 text-caption text-pretty text-muted-foreground">
			<HugeiconsIcon icon={UserGroupIcon} className="mt-px size-3.5 shrink-0" />
			Everyone here reads every message in this thread, including a bot you add, which reads what
			was said before it joined.
		</p>
	);
	return (
		<Drawer open={open} onOpenChange={onOpenChange} swipeDirection={narrow ? "down" : "right"}>
			{narrow ? (
				<DrawerContent className="overflow-hidden px-0 pb-[calc(env(safe-area-inset-bottom,0px)+3rem)]">
					<div className="shrink-0 border-b border-border px-4 pb-4">{header}</div>
					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">{body}</div>
					<div className="shrink-0 border-t border-border px-4 pt-3 pb-1">{footer}</div>
				</DrawerContent>
			) : (
				<DrawerContent side="end">
					<div className="shrink-0 border-b border-border p-4">{header}</div>
					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">{body}</div>
					<div className="shrink-0 border-t border-border px-4 py-3">{footer}</div>
				</DrawerContent>
			)}
		</Drawer>
	);
}

/** A long team folds after these, so the card never outgrows the conversation. */
const OFFERED = 4;

/** Ends a thread whose last bot was deleted: what it was left with, and the bots to add. */
export function ThreadWithoutBots({
	bots,
	onAdd,
}: {
	/** Every bot in the workspace, Ditto first. */
	bots: readonly TeamBot[];
	onAdd: (bot: TeamBot) => void;
}) {
	const id = useId();
	const [all, setAll] = useState(false);
	const folded = !all && bots.length > OFFERED + 1;
	const list = useRef<HTMLUListElement>(null);
	return (
		<section
			aria-labelledby={id}
			className="mx-auto mt-4 flex w-full max-w-md flex-col rounded-xl border bg-card p-4"
		>
			<h3 id={id} className="text-body font-medium">
				No bots are left in this thread
			</h3>
			<p className="text-caption text-pretty text-muted-foreground">
				Add one to keep talking. It reads everything said here before it joined.
			</p>
			<ul ref={list} className="mt-2 flex flex-col">
				{(folded ? bots.slice(0, OFFERED) : bots).map((bot) => (
					<li key={bot.id} className="flex min-h-12 items-center gap-3">
						<Person
							face={<span className="size-8 shrink-0 *:size-full!">{bot.face}</span>}
							name={bot.name}
							detail={bot.role}
						/>
						<Button
							variant="outline"
							size="sm"
							aria-label={`Add ${bot.name}`}
							className="max-md:h-10"
							onClick={() => onAdd(bot)}
						>
							Add
						</Button>
					</li>
				))}
			</ul>
			{folded && (
				<Button
					variant="ghost"
					size="sm"
					className="mt-1 self-center text-muted-foreground max-md:h-10"
					onClick={() => {
						setAll(true);
						// On to the first bot that was folded away.
						requestAnimationFrame(() => list.current?.querySelectorAll("button")[OFFERED]?.focus());
					}}
				>
					Show {bots.length - OFFERED} more
				</Button>
			)}
		</section>
	);
}

/* ------------------------------------------------------------------------------------------ */
/* Starting a thread                                                                           */

/**
 * New thread: tick the bots, optionally name it, start it. A dialog where there's room, the
 * bottom drawer on a phone, like New bot.
 */
export function NewThread({
	open,
	onOpenChange,
	bots,
	onCreate,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** Every bot in the workspace, Ditto first. */
	bots: readonly TeamBot[];
	/** Starts the thread; resolves to why it couldn't, or undefined once it has. */
	onCreate: (order: { members: readonly TeamBot[]; name?: string }) => Promise<string | undefined>;
}) {
	const narrow = useIsMobile();
	const [picked, setPicked] = useState<readonly string[]>([]);
	const [name, setName] = useState("");
	const [pending, setPending] = useState(false);
	const [refused, setRefused] = useState<string>();
	const id = useId();
	// Each opening starts blank, however it was opened; edits last while it stays open.
	const [wasOpen, setWasOpen] = useState(open);
	if (open !== wasOpen) {
		setWasOpen(open);
		if (open) {
			setPicked([]);
			setName("");
			setPending(false);
			setRefused(undefined);
		}
	}
	const members = bots.filter((bot) => picked.includes(bot.id));
	return (
		<TaskSheet
			open={open}
			onOpenChange={onOpenChange}
			title="New thread"
			description="The bots you pick see everything said here, including each other’s messages."
			actions={
				<>
					{!narrow && (
						<Button variant="ghost" className="ms-auto" onClick={() => onOpenChange(false)}>
							Cancel
						</Button>
					)}
					<Button type="submit" form={id} disabled={members.length === 0} loading={pending}>
						{members.length === 0 ? "Pick at least one bot" : "Start thread"}
					</Button>
				</>
			}
		>
			<form
				id={id}
				className="flex flex-col gap-5"
				onSubmit={async (event) => {
					event.preventDefault();
					if (members.length === 0 || pending) return;
					setPending(true);
					setRefused(undefined);
					const why = await onCreate({ members, name: name.trim() || undefined });
					setPending(false);
					if (why) setRefused(why);
					else onOpenChange(false);
				}}
			>
				<fieldset className="flex flex-col gap-1">
					<legend className="mb-2 font-medium">Bots</legend>
					{bots.map((bot) => (
						<label
							key={bot.id}
							className="-mx-2 flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-2 select-none hover:bg-muted has-focus-visible:bg-muted"
						>
							<Checkbox
								checked={picked.includes(bot.id)}
								onCheckedChange={(on) =>
									setPicked((was) => (on ? [...was, bot.id] : was.filter((one) => one !== bot.id)))
								}
							/>
							<Person
								face={<span className="size-8 shrink-0 *:size-full!">{bot.face}</span>}
								name={bot.name}
								detail={bot.role}
							/>
						</label>
					))}
				</fieldset>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-name`}>Name (optional)</Label>
					<Input
						id={`${id}-name`}
						value={name}
						onChange={(event) => setName(event.target.value)}
						placeholder={
							members.length > 0 ? listNames(members.map((bot) => bot.name)) : "Launch post"
						}
						autoComplete="off"
						className="max-md:text-base"
					/>
				</div>
				{refused && (
					<p role="alert" className="text-caption text-destructive">
						{refused}
					</p>
				)}
			</form>
		</TaskSheet>
	);
}

/* ------------------------------------------------------------------------------------------ */
/* The team timeline                                                                           */

/** Where a message on the timeline was said. */
export type TimelinePlace =
	| { kind: "direct"; bot: TeamBot }
	| { kind: "thread"; thread: GroupThread };

export type TimelineEntry =
	| {
			kind: "message";
			id: string;
			at: string;
			from: Sender;
			to: readonly Sender[];
			place: TimelinePlace;
			text: string;
	  }
	| {
			kind: "assigned";
			id: string;
			at: string;
			from: TeamBot;
			to: TeamBot;
			task: string;
			/** A specialist handing part of its own task on, rather than Ditto assigning one. */
			subtask: boolean;
	  }
	| {
			kind: "result";
			id: string;
			at: string;
			from: TeamBot;
			to: TeamBot;
			task: string;
			files: readonly string[];
			/** What the bot that assigned it made of it, once it has looked. */
			verdict?: { kind: "verified" | "returned"; note: string };
	  }
	| { kind: "stopped"; id: string; at: string; thread: GroupThread; stop: ThreadStop };

export interface TimelineDay {
	/** "Today", "Yesterday", or the date. */
	label: string;
	entries: readonly TimelineEntry[];
}

type Event = Exclude<TimelineEntry, { kind: "message" }>;

const placeName = (place: TimelinePlace) =>
	place.kind === "thread" ? groupThreadName(place.thread) : `${place.bot.name}’s conversation`;
const placeKey = (place: TimelinePlace) =>
	place.kind === "thread" ? `thread-${place.thread.id}` : `bot-${place.bot.id}`;

const EVENT_ICONS = { assigned: TaskEdit01Icon, result: TaskDone01Icon, stopped: PauseIcon };

/** An assignment, a result or a stop, as one sentence. */
function EventSentence({ entry }: { entry: Event }) {
	const task = (title: string) => <span className="font-medium text-foreground">{title}</span>;
	switch (entry.kind) {
		case "assigned":
			return entry.subtask ? (
				<>
					{entry.from.name} handed {task(entry.task)} on to {entry.to.name} as a subtask.
				</>
			) : (
				<>
					{entry.from.name} assigned {task(entry.task)} to {entry.to.name}.
				</>
			);
		case "result":
			return (
				<>
					{entry.from.name} sent {entry.to.name} a result for {task(entry.task)}.
				</>
			);
		case "stopped":
			return (
				<>
					{entry.stop.bot.name} stopped {task(groupThreadName(entry.thread))}.{" "}
					{stopReason(entry.stop).reason}
				</>
			);
	}
}

function Outcome({ entry }: { entry: Extract<TimelineEntry, { kind: "result" }> }) {
	const { verdict } = entry;
	const back = verdict?.kind === "returned";
	return (
		<div className="flex flex-col gap-1.5">
			<ul aria-label="Files" className="flex flex-wrap gap-1.5">
				{entry.files.map((file) => (
					<li
						key={file}
						className="flex h-6 items-center gap-1 rounded-md bg-muted px-2 text-foreground"
					>
						<HugeiconsIcon
							icon={File02Icon}
							aria-hidden
							className="size-3.5 text-muted-foreground"
						/>
						{file}
					</li>
				))}
			</ul>
			<p className="flex items-start gap-1.5 text-pretty">
				{verdict && (
					<HugeiconsIcon
						icon={back ? ArrowTurnBackwardIcon : TaskDone01Icon}
						aria-hidden
						className={cn("mt-0.5 size-3.5 shrink-0", !back && "text-success")}
					/>
				)}
				<span>
					{verdict
						? `${entry.to.name} ${back ? "sent it back" : "verified it"}. ${verdict.note}`
						: "Not checked yet."}
				</span>
			</p>
		</div>
	);
}

/** One entry on the rail: its time, its node, and what was said or done. */
function RailEntry({
	entry,
	follows,
	owner,
	onOpen,
}: {
	entry: TimelineEntry;
	/** The same sender's next message in the same place, which hangs off the same node. */
	follows: boolean;
	owner: Account;
	onOpen: (place: TimelinePlace) => void;
}) {
	const time = (
		<time className="text-caption whitespace-nowrap text-muted-foreground tabular-nums">
			{entry.at}
		</time>
	);
	const node = follows ? (
		<span aria-hidden className="relative mt-2.5 size-1.5 rounded-full bg-border" />
	) : entry.kind === "message" ? (
		<Face
			sender={entry.from}
			owner={owner}
			className="relative mt-0.5 size-7 ring-4 ring-background"
		/>
	) : (
		<span
			aria-hidden
			className="relative mt-0.5 grid size-7 place-items-center rounded-full bg-muted text-muted-foreground ring-4 ring-background"
		>
			<HugeiconsIcon icon={EVENT_ICONS[entry.kind]} className="size-3.5" />
		</span>
	);
	return (
		<li className="grid grid-cols-[4.5rem_2rem_minmax(0,1fr)] gap-x-3 max-sm:grid-cols-[2rem_minmax(0,1fr)]">
			<span className="pt-1.5 text-end max-sm:hidden">{!follows && time}</span>
			<div className="relative flex justify-center">
				<span aria-hidden className="absolute inset-y-0 w-px bg-border" />
				{node}
			</div>
			<div className={cn("flex min-w-0 flex-col gap-1 pb-5", follows && "-mt-3")}>
				{entry.kind === "message" ? (
					<>
						{!follows && (
							<div className="flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-1">
								<p className="text-pretty">
									<span className="font-medium">{subjectName(entry.from)}</span>{" "}
									<span className="text-muted-foreground">
										to {listNames(entry.to.map(objectName))}
									</span>
									<span className="ms-2 sm:hidden">{time}</span>
								</p>
								<Button
									variant="ghost"
									size="xs"
									className="h-6 max-w-full shrink-0 justify-start rounded-full bg-muted px-2 text-muted-foreground hover:text-foreground max-md:h-8"
									aria-label={`Open ${placeName(entry.place)}`}
									onClick={() => onOpen(entry.place)}
								>
									<span className="truncate">{placeName(entry.place)}</span>
								</Button>
							</div>
						)}
						<p className="text-pretty wrap-break-word">
							{/* The same sender again: shown by the rail, said for screen readers. */}
							{follows && (
								<span className="sr-only">
									{subjectName(entry.from)} to {listNames(entry.to.map(objectName))}, {entry.at}
									:{" "}
								</span>
							)}
							{entry.text}
						</p>
					</>
				) : (
					<div className="flex min-h-8 flex-col justify-center gap-1.5 pt-1.5 text-caption text-muted-foreground">
						<p className="text-pretty">
							<EventSentence entry={entry} />
							<span className="ms-2 sm:hidden">{time}</span>
						</p>
						{entry.kind === "result" && <Outcome entry={entry} />}
					</div>
				)}
			</div>
		</li>
	);
}

const continues = (entry: TimelineEntry, before: TimelineEntry | undefined) =>
	entry.kind === "message" &&
	before?.kind === "message" &&
	sameSender(before.from, entry.from) &&
	placeKey(before.place) === placeKey(entry.place);

/**
 * The team timeline: everything said in the workspace and every assignment and result, oldest
 * first, on one time rail. Owner-only and read-only; each message opens where it was said.
 */
export function TeamTimeline({
	days,
	owner,
	onOpen,
}: {
	days: readonly TimelineDay[];
	owner: Account;
	/** Opens the conversation or thread a message was said in. */
	onOpen: (place: TimelinePlace) => void;
}) {
	const empty = days.every((day) => day.entries.length === 0);
	return (
		<div className="h-full overflow-y-auto overscroll-contain">
			<div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 pt-14 pb-[calc(4rem+env(safe-area-inset-bottom))] sm:px-8 md:pt-10">
				<header className="flex flex-col gap-1">
					<h2 className="text-title">Team timeline</h2>
					<p className="text-pretty text-muted-foreground">
						{empty
							? "Nothing yet. Messages to your bots, between them, and the tasks they assign each other appear here."
							: "Every message, assignment and result in your workspace, oldest first. Only you can see it."}
					</p>
				</header>
				{days.map((day, index) => {
					const id = `timeline-day-${index}`;
					return (
						day.entries.length > 0 && (
							<section key={day.label} aria-labelledby={id} className="flex flex-col gap-3">
								<h3 id={id} className="font-medium">
									{day.label}
								</h3>
								<ol className="flex flex-col">
									{day.entries.map((entry, at) => (
										<RailEntry
											key={entry.id}
											entry={entry}
											follows={continues(entry, day.entries[at - 1])}
											owner={owner}
											onOpen={onOpen}
										/>
									))}
								</ol>
							</section>
						)
					);
				})}
			</div>
		</div>
	);
}
