// The in-chat request the bot posts when the shared computer's filter blocks a site (ADR-0014).
// The request is workspace state: the card shows it as the Workspace keeps it, and every answer
// goes through the Worker.
import { Alert02Icon, MoreHorizontalIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { useEffect, useRef, useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { ConversationBubble, ConversationContent } from "#/components/ui/conversation.tsx";
import { Drawer, DrawerContent, DrawerTitle } from "#/components/ui/drawer.tsx";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";
import { SITE_SETS } from "#/lib/site-sets.ts";
import type { BlockedSite, ReadSiteList, SiteAnswer } from "#/workspace-rpc.ts";

/** A site set as the card shows it. The server defines the sets (`lib/site-sets.ts`). */
export interface SiteSet {
	id: string;
	name: string;
	hosts: string[];
}

/** The sets as the server defines them, with their hosts in the order it lists them. */
export const SITE_SET_CHOICES: SiteSet[] = SITE_SETS.map(({ id, name, hosts }) => ({
	id,
	name,
	hosts: hosts.map(({ host }) => host),
}));

/** A request as the card needs it: the blocked host, and where its answer stands. */
export type SiteRequestState = Pick<BlockedSite, "host" | "status" | "answer">;

type Choice = "set" | "list" | "all";

/** Makes a change to the request; resolves to why it didn't, or undefined. */
type Change<T> = (change: T) => Promise<string | undefined>;

const countSites = (count: number) => (count === 1 ? "1 site" : `${count} sites`);

/*
 * Every variant of the card is one Step: a head, an optional body and an actions row.
 * The card pads 16px on every side and leaves 16px between slots; a body spaces its own
 * parts 12px apart. Wide, actions sit in a row with the primary first; narrow, they stack
 * full width in the same order. The card's height follows its step, so no variant leaves
 * space behind it.
 */

export function SiteRequest({
	request,
	task,
	sets,
	initialChoice,
	onAnswer,
	onUndo,
	onReadList,
	bare = false,
}: {
	request: SiteRequestState;
	/** What the owner asked for, which the request is needed to finish. */
	task: string;
	sets: SiteSet[];
	/** The choice open at first, for the design page. */
	initialChoice?: Choice;
	onAnswer: Change<SiteAnswer>;
	onUndo: () => Promise<string | undefined>;
	/** Has the bot read the owner's pasted words: the sites it read, or why it couldn't. */
	onReadList: (text: string) => Promise<ReadSiteList | string>;
	/** Just the card, without the bot's line, for a page that names the request itself. */
	bare?: boolean;
}) {
	const { host } = request;
	const [choice, setChoice] = useState<Choice | null>(initialChoice ?? null);
	// Which change is on its way, so its button shows it and no second one starts.
	const [busy, setBusy] = useState<SiteAnswer["kind"] | "undo" | null>(null);
	const narrow = useIsMobile();
	const answered = request.status !== "pending";

	const change = async (
		kind: SiteAnswer["kind"] | "undo",
		made: () => Promise<string | undefined>,
	) => {
		setBusy(kind);
		const refused = await made();
		setBusy(null);
		if (refused) {
			toast({
				id: "notice-site-request",
				state: "error",
				message: "Nothing changed",
				description: refused,
			});
			return;
		}
		setChoice(null);
	};
	const decide = (answer: SiteAnswer) => void change(answer.kind, () => onAnswer(answer));
	const back = () => setChoice(null);
	const choiceStep = (inDrawer: boolean) =>
		choice && (
			<ChoiceStep
				choice={choice}
				host={host}
				sets={sets}
				narrow={narrow}
				inDrawer={inDrawer}
				busy={busy}
				onBack={back}
				onDecide={decide}
				onReadList={onReadList}
			/>
		);

	// On a phone the choice opens in a sheet, so the card itself stays on the request.
	const variant = answered ? request.status : !narrow && choice ? choice : "waiting";
	const card = (
		<Card className="w-full" role="region" aria-label={`Site request for ${host}`}>
			<CardPanel className="gap-0 py-0">
				<Morph id={variant}>
					{answered ? (
						<SettledStep
							request={request}
							sets={sets}
							undoing={busy === "undo"}
							onUndo={() => void change("undo", onUndo)}
						/>
					) : variant === "waiting" ? (
						<WaitingStep
							host={host}
							narrow={narrow}
							busy={busy}
							onAllowSite={() => decide({ kind: "site" })}
							onNotNow={() => decide({ kind: "not-now" })}
							onChoose={setChoice}
						/>
					) : (
						choiceStep(false)
					)}
				</Morph>
			</CardPanel>
		</Card>
	);
	const drawer = narrow && (
		<Drawer open={!answered && choice !== null} onOpenChange={(open) => !open && back()}>
			<DrawerContent>{choiceStep(true)}</DrawerContent>
		</Drawer>
	);
	if (bare) {
		return (
			<>
				{card}
				{drawer}
			</>
		);
	}

	return (
		<>
			<ConversationBubble>
				<ConversationContent>
					I need <span className="font-mono text-[0.8125rem]">{host}</span> to finish “{task}”. Our
					computer can’t reach it yet.
				</ConversationContent>
			</ConversationBubble>
			{/* The prompt rides under the message as an attachment, so it reads as Ditto speaking. */}
			<ConversationBubble className="w-full max-w-md">{card}</ConversationBubble>
			{drawer}
		</>
	);
}

/**
 * Animates the card's height between steps and blurs the new step in, so a change reads as the
 * same card settling rather than one card swapped for another.
 */
export function Morph({ id, children }: { id: string; children: React.ReactNode }) {
	const inner = useRef<HTMLDivElement>(null);
	const [height, setHeight] = useState<number>();
	useEffect(() => {
		const element = inner.current;
		if (!element) return;
		const observer = new ResizeObserver(() => setHeight(element.offsetHeight));
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	return (
		<div
			style={{ height }}
			className="overflow-hidden transition-[height] duration-250 ease-out-strong motion-reduce:transition-none"
		>
			<div ref={inner}>
				<div
					key={id}
					className="transition-[opacity,filter] duration-200 ease-out-strong starting:opacity-0 starting:blur-[2px] motion-reduce:starting:blur-none"
				>
					{children}
				</div>
			</div>
		</div>
	);
}

export function Step({
	head,
	children,
	actions,
	inDrawer = false,
}: {
	head: React.ReactNode;
	children?: React.ReactNode;
	actions: React.ReactNode;
	inDrawer?: boolean;
}) {
	return (
		<div className={cn("flex flex-col gap-4", !inDrawer && "p-4")}>
			{head}
			{children && <div className="flex flex-col gap-3">{children}</div>}
			{actions}
		</div>
	);
}

/** The blocked host and where the request stands: the head of every step before an answer. */
function RequestHead({ host }: { host: string }) {
	return (
		<div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
			<span className="min-w-0 font-mono text-[0.8125rem] break-all">{host}</span>
			<span className="flex items-center gap-1.5 text-caption text-muted-foreground">
				<span aria-hidden className="size-1.5 rounded-full bg-signal" />
				Waiting for you
			</span>
		</div>
	);
}

export function Actions({ narrow, children }: { narrow: boolean; children: React.ReactNode }) {
	return (
		<div
			className={cn(
				"flex gap-2",
				narrow ? "flex-col *:data-[slot=button]:h-9" : "flex-wrap items-center",
			)}
		>
			{children}
		</div>
	);
}

function WaitingStep({
	host,
	narrow,
	busy,
	onAllowSite,
	onNotNow,
	onChoose,
}: {
	host: string;
	narrow: boolean;
	busy: SiteAnswer["kind"] | "undo" | null;
	onAllowSite: () => void;
	onNotNow: () => void;
	onChoose: (choice: Choice) => void;
}) {
	const more = (
		<DropdownMenuContent align="end" className="w-auto min-w-44">
			<DropdownMenuItem onClick={() => onChoose("list")}>Paste a list…</DropdownMenuItem>
			<DropdownMenuItem onClick={() => onChoose("all")}>Allow all sites…</DropdownMenuItem>
			<DropdownMenuSeparator />
			<DropdownMenuItem onClick={onNotNow}>Not now</DropdownMenuItem>
		</DropdownMenuContent>
	);
	return (
		<Step
			head={<RequestHead host={host} />}
			actions={
				<Actions narrow={narrow}>
					<Button
						onClick={onAllowSite}
						loading={busy === "site"}
						disabled={busy !== null}
						aria-label={`Allow ${host}`}
					>
						Allow this site
					</Button>
					<Button variant="outline" disabled={busy !== null} onClick={() => onChoose("set")}>
						Choose a set
					</Button>
					<DropdownMenu>
						{narrow ? (
							<DropdownMenuTrigger
								render={<Button variant="ghost" loading={busy === "not-now"} />}
								disabled={busy !== null}
							>
								More options
							</DropdownMenuTrigger>
						) : (
							<DropdownMenuTrigger
								render={
									<Button
										variant="ghost"
										size="icon"
										className="ms-auto"
										loading={busy === "not-now"}
									/>
								}
								disabled={busy !== null}
								aria-label="More options"
							>
								<HugeiconsIcon icon={MoreHorizontalIcon} />
							</DropdownMenuTrigger>
						)}
						{more}
					</DropdownMenu>
				</Actions>
			}
		/>
	);
}

const CHOICE_TITLES: Record<Choice, string> = {
	set: "Choose a set",
	list: "Paste a list",
	all: "Allow all sites",
};

interface ChoiceProps {
	host: string;
	narrow: boolean;
	inDrawer: boolean;
	busy: SiteAnswer["kind"] | "undo" | null;
	title: React.ReactNode;
	onBack: () => void;
	onDecide: (answer: SiteAnswer) => void;
}

/** One of the three deeper choices, in the card on a wide screen or in the sheet on a phone. */
function ChoiceStep({
	choice,
	sets,
	onReadList,
	...props
}: Omit<ChoiceProps, "title"> & {
	choice: Choice;
	sets: SiteSet[];
	onReadList: (text: string) => Promise<ReadSiteList | string>;
}) {
	const title = props.inDrawer ? (
		<DrawerTitle className="text-sm font-semibold">{CHOICE_TITLES[choice]}</DrawerTitle>
	) : (
		<h3 className="text-sm font-semibold">{CHOICE_TITLES[choice]}</h3>
	);
	if (choice === "set") return <SetChoice {...props} title={title} sets={sets} />;
	if (choice === "list") return <ListChoice {...props} title={title} onReadList={onReadList} />;
	return <AllChoice {...props} title={title} />;
}

/** The card keeps the request in view above the choice; the sheet has its own title instead. */
function ChoiceStepFrame({
	host,
	narrow,
	inDrawer,
	busy,
	title,
	onBack,
	primary,
	children,
}: Omit<ChoiceProps, "onDecide"> & { primary: React.ReactNode; children: React.ReactNode }) {
	return (
		<Step
			inDrawer={inDrawer}
			head={inDrawer ? title : <RequestHead host={host} />}
			actions={
				<Actions narrow={narrow}>
					{primary}
					<Button variant="ghost" disabled={busy !== null} onClick={onBack}>
						Back
					</Button>
				</Actions>
			}
		>
			{!inDrawer && title}
			{children}
		</Step>
	);
}

function SetChoice({ onDecide, sets, ...frame }: ChoiceProps & { sets: SiteSet[] }) {
	const { host, busy } = frame;
	const [picked, setPicked] = useState<SiteSet | null>(
		sets.find((set) => set.hosts.includes(host)) ?? null,
	);
	const [viewing, setViewing] = useState<string | null>(null);
	const total = picked ? picked.hosts.length + (picked.hosts.includes(host) ? 0 : 1) : 0;
	return (
		<ChoiceStepFrame
			{...frame}
			primary={
				<Button
					disabled={!picked || busy !== null}
					loading={busy === "set"}
					onClick={() => picked && onDecide({ kind: "set", set: picked.id })}
				>
					{picked ? `Allow ${countSites(total)}` : "Allow"}
				</Button>
			}
		>
			<fieldset className="-mx-2 flex flex-col gap-1">
				<legend className="sr-only">Sets</legend>
				{sets.map((set) => (
					<div key={set.id} className="flex flex-col rounded-lg has-checked:bg-muted">
						<div className="flex items-center gap-3 px-2 py-2">
							<label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
								<input
									type="radio"
									name="site-set"
									className="size-4 accent-(--color-signal)"
									checked={picked?.id === set.id}
									onChange={() => setPicked(set)}
								/>
								<span className="min-w-0 flex-1">{set.name}</span>
								<span className="text-caption text-muted-foreground tabular-nums">
									{countSites(set.hosts.length)}
								</span>
							</label>
							<Button
								variant="link"
								size="xs"
								className="w-9 px-0"
								aria-expanded={viewing === set.id}
								onClick={() => setViewing(viewing === set.id ? null : set.id)}
							>
								{viewing === set.id ? "Hide" : "View"}
							</Button>
						</div>
						{viewing === set.id && (
							<p className="ps-9 pe-2 pb-2.5 font-mono text-[0.75rem] leading-relaxed text-muted-foreground">
								{set.hosts.join(" · ")}
							</p>
						)}
					</div>
				))}
			</fieldset>
			{picked && (
				<p className="flex items-start gap-1.5 text-caption text-muted-foreground">
					<HugeiconsIcon icon={Tick02Icon} className="mt-0.5 size-3.5 shrink-0 text-success" />
					<span>
						<span className="font-mono">{host}</span>{" "}
						{picked.hosts.includes(host)
							? `is in ${picked.name}.`
							: `isn’t in ${picked.name}, so it’s added too.`}
					</span>
				</p>
			)}
		</ChoiceStepFrame>
	);
}

/**
 * The owner's words, read by the bot into exact sites. Nothing is allowed until the owner, who
 * can remove any, confirms them; changing the words asks for a new reading.
 */
function ListChoice({
	onDecide,
	onReadList,
	...frame
}: ChoiceProps & { onReadList: (text: string) => Promise<ReadSiteList | string> }) {
	const { busy } = frame;
	const [text, setText] = useState("");
	const [reading, setReading] = useState<{ text: string; read: ReadSiteList } | null>(null);
	const [readingNow, setReadingNow] = useState(false);
	const [error, setError] = useState<string>();
	const [removed, setRemoved] = useState<Set<string>>(new Set());
	// A reading stands only for the words it read.
	const read = reading?.text === text ? reading.read : null;
	const hosts = read ? read.hosts.filter((host) => !removed.has(host)) : [];

	const readList = async () => {
		setReadingNow(true);
		setError(undefined);
		const answer = await onReadList(text);
		setReadingNow(false);
		if (typeof answer === "string") {
			setError(answer);
			return;
		}
		setReading({ text, read: answer });
		setRemoved(new Set());
	};

	return (
		<ChoiceStepFrame
			{...frame}
			primary={
				read ? (
					<Button
						disabled={hosts.length === 0 || busy !== null}
						loading={busy === "list"}
						onClick={() => onDecide({ kind: "list", hosts })}
					>
						{hosts.length > 0 ? `Allow ${countSites(hosts.length)}` : "Allow"}
					</Button>
				) : (
					<Button disabled={!text.trim()} loading={readingNow} onClick={() => void readList()}>
						Read list
					</Button>
				)
			}
		>
			<Textarea
				value={text}
				onChange={(event) => setText(event.target.value)}
				placeholder="gmail, notion, https://linear.app/team"
				aria-label="Sites to allow"
				autoCapitalize="none"
				autoCorrect="off"
				spellCheck={false}
				enterKeyHint="done"
				className="min-h-20 font-mono"
			/>
			{error && <p className="text-caption text-destructive">{error}</p>}
			{read && (
				<div className="flex flex-col gap-2">
					<p className="text-caption text-muted-foreground">Ditto read this as</p>
					{hosts.length > 0 ? (
						<ul className="flex flex-wrap gap-1.5" aria-label="Sites Ditto read">
							{hosts.map((host) => (
								<li key={host}>
									<button
										type="button"
										onClick={() => setRemoved(new Set(removed).add(host))}
										aria-label={`Remove ${host}`}
										className={cn(CHIP, "gap-1.5 pe-2 touch-manipulation select-none", CHIP_PRESS)}
									>
										{host}
										<span aria-hidden className="text-muted-foreground">
											×
										</span>
									</button>
								</li>
							))}
						</ul>
					) : (
						<p className="text-caption">No sites yet.</p>
					)}
					{read.unread.length > 0 && (
						<p className="text-caption text-destructive">Couldn’t read: {read.unread.join(", ")}</p>
					)}
				</div>
			)}
		</ChoiceStepFrame>
	);
}

function AllChoice({ onDecide, ...frame }: ChoiceProps) {
	return (
		<ChoiceStepFrame
			{...frame}
			primary={
				<Button
					variant="destructive"
					disabled={frame.busy !== null}
					loading={frame.busy === "all"}
					onClick={() => onDecide({ kind: "all" })}
				>
					Allow all sites
				</Button>
			}
		>
			<p className="text-pretty text-muted-foreground">
				All bots could reach any site and send files from the shared computer there. This doesn’t
				connect any of your accounts.
			</p>
		</ChoiceStepFrame>
	);
}

const CHIP =
	"inline-flex h-6 items-center rounded-full bg-muted px-2.5 font-mono text-[0.75rem] leading-none";
const CHIP_PRESS =
	"transition-[scale,background-color] duration-150 ease-out active:scale-[0.96] [@media(hover:hover)_and_(pointer:fine)]:hover:bg-accent";

/**
 * The sites an answer allowed, as the card lists them: a list or set in its own order, with the
 * blocked host in front when the set leaves it out.
 */
function allowedHosts(host: string, answer: SiteAnswer | undefined, sets: SiteSet[]): string[] {
	if (answer?.kind === "list") return answer.hosts;
	if (answer?.kind === "set") {
		const set = sets.find((each) => each.id === answer.set)?.hosts ?? [];
		return set.includes(host) ? set : [host, ...set];
	}
	return answer?.kind === "site" ? [host] : [];
}

/** What the owner answered and the way back, in the card that asked. */
function SettledStep({
	request: { host, status, answer },
	sets,
	undoing,
	onUndo,
}: {
	request: SiteRequestState;
	sets: SiteSet[];
	undoing: boolean;
	onUndo: () => void;
}) {
	const [showAll, setShowAll] = useState(false);
	const declined = status === "declined";
	const all = answer?.kind === "all";
	const hosts = allowedHosts(host, answer, sets);
	const shown = showAll ? hosts : hosts.slice(0, 3);
	const title =
		answer?.kind === "set"
			? (sets.find((set) => set.id === answer.set)?.name ?? "A site set")
			: answer?.kind === "list"
				? "Your list"
				: all
					? "Every site"
					: host;
	const detail = declined
		? "Not now · the site stays blocked"
		: `${all ? "All sites allowed" : countSites(hosts.length)} · Ditto is carrying on`;
	return (
		<Step
			head={
				<div className="flex items-start gap-3">
					<span
						aria-hidden
						className={cn(
							"grid size-8 shrink-0 place-items-center rounded-full",
							all
								? "bg-destructive/15 text-destructive"
								: declined
									? "bg-muted text-muted-foreground"
									: "bg-success/15 text-success",
						)}
					>
						<HugeiconsIcon icon={all || declined ? Alert02Icon : Tick02Icon} className="size-4" />
					</span>
					<div className="flex min-w-0 flex-1 flex-col gap-0.5" role="status">
						<p className="font-medium text-balance">
							<span className={cn(title === host && "font-mono text-[0.8125rem] break-all")}>
								{title}
							</span>{" "}
							{declined ? "not allowed" : "allowed"}
						</p>
						<p className="text-caption text-pretty text-muted-foreground">{detail}</p>
					</div>
					<Button variant="outline" size="sm" loading={undoing} onClick={onUndo}>
						Undo
					</Button>
				</div>
			}
			actions={null}
		>
			{hosts.length > 1 && (
				<ul className="flex flex-wrap gap-1.5 ps-11" aria-label="Allowed sites">
					{shown.map((name) => (
						<li key={name} className={cn(CHIP, "gap-1 text-muted-foreground")}>
							{name === host && (
								<HugeiconsIcon icon={Tick02Icon} className="-ms-0.5 size-3 text-success" />
							)}
							<span className={cn(name === host && "text-foreground")}>{name}</span>
						</li>
					))}
					{hosts.length > shown.length && (
						<li>
							<button
								type="button"
								onClick={() => setShowAll(true)}
								className={cn(
									CHIP,
									"bg-transparent font-sans text-link ring-1 ring-panel-border touch-manipulation select-none",
									CHIP_PRESS,
								)}
							>
								+{hosts.length - shown.length} more
							</button>
						</li>
					)}
				</ul>
			)}
		</Step>
	);
}
