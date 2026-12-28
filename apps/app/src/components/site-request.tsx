import { Alert02Icon, MoreHorizontalIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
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
import { visible } from "#/lib/app-changes.ts";
import { cn } from "#/lib/cn.ts";
import { SITE_SETS } from "#/lib/site-sets.ts";
import type { BlockedSite, ReadSiteList, SiteAnswer } from "#/workspace-rpc.ts";

export interface SiteSet {
	id: string;
	name: string;
	hosts: string[];
}

export const SITE_SET_CHOICES: SiteSet[] = SITE_SETS.map(({ id, name, hosts }) => ({
	id,
	name,
	hosts: hosts.map(({ host }) => host),
}));

export type SiteRequestState = Pick<BlockedSite, "host" | "url" | "status" | "answer">;

type Choice = "set" | "list" | "all";

export interface PrivateCodeAtRisk {
	repositories: readonly string[];
	askedBy: string;
}

type Change<T> = (change: T) => Promise<string | undefined>;

const countSites = (count: number) => (count === 1 ? "1 site" : `${count} sites`);

export function SiteRequest({
	request,
	task,
	sets,
	privateCode,
	onReadPrivateCode,
	initialChoice,
	onAnswer,
	onUndo,
	onReadList,
	bare = false,
}: {
	request: SiteRequestState;
	task: string;
	sets: SiteSet[];
	privateCode?: PrivateCodeAtRisk;
	onReadPrivateCode?: () => Promise<PrivateCodeAtRisk | null>;
	initialChoice?: Choice;
	onAnswer: Change<SiteAnswer>;
	onUndo: () => Promise<string | undefined>;
	onReadList: (text: string) => Promise<ReadSiteList | string>;
	bare?: boolean;
}) {
	const { host, url } = request;
	const [choice, setChoice] = useState<Choice | null>(initialChoice ?? null);
	const [atRisk, setAtRisk] = useState(privateCode);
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
	const choose = async (next: Choice) => {
		if (next === "all" && onReadPrivateCode) {
			setBusy("all");
			const found = await onReadPrivateCode();
			setBusy(null);
			if (!found) {
				toast({
					id: "notice-site-request",
					state: "error",
					message: "Nothing changed",
					description: "Ditto couldn’t check which private code is at risk. Try again.",
				});
				return;
			}
			setAtRisk(found);
		}
		setChoice(next);
	};
	const choiceStep = (inDrawer: boolean) =>
		choice && (
			<ChoiceStep
				choice={choice}
				host={host}
				url={url}
				sets={sets}
				privateCode={atRisk}
				narrow={narrow}
				inDrawer={inDrawer}
				busy={busy}
				onBack={back}
				onDecide={decide}
				onReadList={onReadList}
			/>
		);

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
							url={url}
							narrow={narrow}
							busy={busy}
							onAllowSite={() => decide({ kind: "site" })}
							onNotNow={() => decide({ kind: "not-now" })}
							onChoose={(next) => void choose(next)}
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
					I need <span className="font-mono text-caption">{host}</span> to finish “{task}”. Our
					computer can’t reach it yet.
				</ConversationContent>
			</ConversationBubble>
			<ConversationBubble className="w-full max-w-md">{card}</ConversationBubble>
			{drawer}
		</>
	);
}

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

const ADDRESS_SHOWN = 300;

function Address({ url }: { url: string }) {
	const [isWhole, setIsWhole] = useState(false);
	const address = visible(url);
	const isCut = !isWhole && address.length > ADDRESS_SHOWN;
	return (
		<div className="flex flex-col items-start gap-1 text-caption text-ink/70">
			<p>If you allow it, this opens at once:</p>
			<p className="font-mono text-caption break-all text-ink">
				{isCut ? `${address.slice(0, ADDRESS_SHOWN)}…` : address}
			</p>
			{isCut && (
				<Button variant="link" size="xs" className="px-0" onClick={() => setIsWhole(true)}>
					Show all {address.length.toLocaleString("en")} characters
				</Button>
			)}
		</div>
	);
}

function RequestHead({ host, url }: { host: string; url?: string }) {
	return (
		<div className="flex flex-col gap-3">
			<span className="font-mono text-body font-medium break-all">{host}</span>
			{url ? (
				<Address key={url} url={url} />
			) : (
				<p className="text-caption text-pretty text-ink/70">
					Its address wasn’t kept, so nothing opens at once. If you allow the site, the bot opens
					the page again itself.
				</p>
			)}
		</div>
	);
}

export function Actions({ narrow, children }: { narrow: boolean; children: React.ReactNode }) {
	return (
		<div
			className={cn(
				"flex gap-2",
				narrow ? "flex-col *:data-[slot=button]:h-11" : "flex-wrap items-center",
			)}
		>
			{children}
		</div>
	);
}

function WaitingStep({
	host,
	url,
	narrow,
	busy,
	onAllowSite,
	onNotNow,
	onChoose,
}: {
	host: string;
	url?: string;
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
			head={<RequestHead host={host} url={url} />}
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
								render={
									<Button
										variant="ghost"
										className="h-11"
										loading={busy === "not-now" || busy === "all"}
									/>
								}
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
										loading={busy === "not-now" || busy === "all"}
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
	all: "Allow all sites?",
};

interface ChoiceProps {
	host: string;
	url?: string;
	narrow: boolean;
	inDrawer: boolean;
	busy: SiteAnswer["kind"] | "undo" | null;
	title: React.ReactNode;
	onBack: () => void;
	onDecide: (answer: SiteAnswer) => void;
}

function ChoiceStep({
	choice,
	sets,
	privateCode,
	onReadList,
	...props
}: Omit<ChoiceProps, "title"> & {
	choice: Choice;
	sets: SiteSet[];
	privateCode?: PrivateCodeAtRisk;
	onReadList: (text: string) => Promise<ReadSiteList | string>;
}) {
	const title = props.inDrawer ? (
		<DrawerTitle className="text-body font-semibold">{CHOICE_TITLES[choice]}</DrawerTitle>
	) : (
		<h3 className="text-body font-semibold">{CHOICE_TITLES[choice]}</h3>
	);
	if (choice === "set") return <SetChoice {...props} title={title} sets={sets} />;
	if (choice === "list") return <ListChoice {...props} title={title} onReadList={onReadList} />;
	return <AllChoice {...props} title={title} privateCode={privateCode} />;
}

function ChoiceStepFrame({
	host,
	url,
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
			head={inDrawer ? title : <RequestHead host={host} url={url} />}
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
					<div key={set.id} className="flex flex-col rounded-lg has-checked:bg-ink/6">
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
								<span className="text-caption text-ink/70 tabular-nums">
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
							<p className="ps-8 pe-2 pb-2 font-mono text-caption text-ink/70">
								{set.hosts.join(" · ")}
							</p>
						)}
					</div>
				))}
			</fieldset>
			{picked && (
				<p className="flex items-start gap-2 text-caption text-ink/70">
					<HugeiconsIcon
						icon={Tick02Icon}
						className="relative top-0.5 size-3.5 shrink-0 text-ink"
					/>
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
			{error && <p className="text-caption text-danger">{error}</p>}
			{read && (
				<div className="flex flex-col gap-2">
					<p className="text-caption text-ink/70">Ditto read this as</p>
					{hosts.length > 0 ? (
						<ul className="flex flex-wrap gap-2" aria-label="Sites Ditto read">
							{hosts.map((host) => (
								<li key={host}>
									<button
										type="button"
										onClick={() => setRemoved(new Set(removed).add(host))}
										aria-label={`Remove ${host}`}
										className={cn(CHIP, "gap-2 pe-2 touch-manipulation select-none", CHIP_PRESS)}
									>
										{host}
										<span aria-hidden className="text-ink/70">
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
						<p className="text-caption text-danger">Couldn’t read: {read.unread.join(", ")}</p>
					)}
				</div>
			)}
		</ChoiceStepFrame>
	);
}

const conjunction = new Intl.ListFormat("en", { type: "conjunction" });

const nameOrCount = (repositories: readonly string[]) =>
	repositories.length > 2
		? `${repositories.length} repositories`
		: conjunction.format(repositories);

function AllChoice({
	onDecide,
	privateCode,
	...frame
}: ChoiceProps & { privateCode?: PrivateCodeAtRisk }) {
	const { host, busy } = frame;
	const atRisk = privateCode && privateCode.repositories.length > 0 ? privateCode : undefined;
	const allowAll = (
		<Button
			variant="destructive"
			disabled={busy !== null}
			loading={busy === "all"}
			onClick={() => onDecide({ kind: "all" })}
		>
			Allow all sites
		</Button>
	);
	return (
		<ChoiceStepFrame
			{...frame}
			primary={
				atRisk ? (
					<>
						<Button
							disabled={busy !== null}
							loading={busy === "site"}
							onClick={() => onDecide({ kind: "site" })}
						>
							Allow only {host}
						</Button>
						{allowAll}
					</>
				) : (
					allowAll
				)
			}
		>
			{atRisk ? (
				<p className="text-pretty wrap-anywhere">
					Your bots can read private code from {nameOrCount(atRisk.repositories)}. With every site
					open, any bot could send it anywhere. {atRisk.askedBy} only asked for{" "}
					<span className="font-mono text-caption font-medium">{host}</span>.
				</p>
			) : (
				<p className="text-pretty">
					Any bot could open any site, and send files from the shared computer there.
				</p>
			)}
		</ChoiceStepFrame>
	);
}

const CHIP = "inline-flex h-6 items-center rounded-full bg-ink/6 px-2 font-mono text-caption";
const CHIP_PRESS =
	"transition-[scale,background-color] duration-150 ease-out active:scale-[0.96] [@media(hover:hover)_and_(pointer:fine)]:hover:bg-ink/6";

function allowedHosts(host: string, answer: SiteAnswer | undefined, sets: SiteSet[]): string[] {
	if (answer?.kind === "list") return answer.hosts;
	if (answer?.kind === "set") {
		const set = sets.find((each) => each.id === answer.set)?.hosts ?? [];
		return set.includes(host) ? set : [host, ...set];
	}
	return answer?.kind === "site" ? [host] : [];
}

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
					? "All sites"
					: host;
	const detail = declined
		? "Not now · the site stays blocked"
		: all
			? "Ditto is carrying on"
			: `${countSites(hosts.length)} · Ditto is carrying on`;
	return (
		<Step
			head={
				<div className="flex items-start gap-3">
					<HugeiconsIcon
						icon={all || declined ? Alert02Icon : Tick02Icon}
						aria-hidden
						className={cn(
							"relative top-0.5 size-4 shrink-0",
							all ? "text-danger" : declined && "text-ink/70",
						)}
					/>
					<div className="flex min-w-0 flex-1 flex-col gap-0" role="status">
						<p className="font-medium text-pretty">
							<span className={cn(title === host && "font-mono text-caption wrap-anywhere")}>
								{title}
							</span>{" "}
							{declined ? "not allowed" : "allowed"}
						</p>
						<p className="text-caption text-pretty text-ink/70">{detail}</p>
					</div>
					<Button
						variant="outline"
						size="sm"
						className="max-md:h-11"
						loading={undoing}
						onClick={onUndo}
					>
						Undo
					</Button>
				</div>
			}
			actions={null}
		>
			{hosts.length > 1 && (
				<ul className="flex flex-wrap gap-2 ps-12" aria-label="Allowed sites">
					{shown.map((name) => (
						<li key={name} className={cn(CHIP, "gap-1 text-ink/70")}>
							{name === host && (
								<HugeiconsIcon icon={Tick02Icon} className="-ms-1 size-3 text-ink" />
							)}
							<span className={cn(name === host && "text-ink")}>{name}</span>
						</li>
					))}
					{hosts.length > shown.length && (
						<li>
							<button
								type="button"
								onClick={() => setShowAll(true)}
								className={cn(
									CHIP,
									"bg-transparent font-sans text-accent ring-1 ring-ink/12 touch-manipulation select-none",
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
