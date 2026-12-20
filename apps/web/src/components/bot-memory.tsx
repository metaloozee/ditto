import {
	AiBrain01Icon,
	Alert02Icon,
	Cancel01Icon,
	MoreHorizontalIcon,
	SquareLock02Icon,
	Tick02Icon,
	UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import * as React from "react";

import { FACT_LENGTH } from "#/bot-rpc.ts";
import { Morph } from "#/components/site-request.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Drawer, DrawerClose, DrawerContent, DrawerTitle } from "#/components/ui/drawer.tsx";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";
import type { MemoryChange, MemoryScope, RememberedFact, UntrustedSource } from "#/lib/memory.ts";

/** A bot's private memory and what the owner can do to it. Every change applies next message. */
export interface BotMemory {
	facts: readonly RememberedFact[];
	/** The change the owner just made, so its row can say what happens next and offer Undo. */
	recent?: MemoryChange;
	edit: (id: string, text: string) => void;
	/** Brings back an older version as the newest. */
	restore: (id: string, index: number) => void;
	/** Accepts an unverified claim as true. */
	confirm: (id: string) => void;
	forget: (id: string) => void;
	/** Reverses `recent`. */
	undo: () => void;
}

export interface MemoryProps {
	name: string;
	memory: BotMemory;
	/** The bot's own memory, or the shared profile every bot reads. */
	scope?: MemoryScope;
	onShowSource: (exchange: string) => void;
	/** Opens this fact's editor, to show that state. */
	editing?: string;
	/** Opens this fact's versions, to show that state. */
	versions?: string;
	/** The fact the sheet opens at, such as one a card's View names: scrolled to and ringed. */
	at?: string;
}

const currentText = (fact: RememberedFact) => fact.versions.at(-1)?.text ?? "";

/** "Today, 10:02 AM" read mid-sentence: the relative day drops its capital, the time keeps its. */
const midSentence = (when: string) =>
	when.replace(/^(Today|Yesterday)\b/, (day) => day.toLowerCase());

/* ------------------------------------------------------------------------------------------ */
/* Shared pieces.                                                                              */

/** What a change does from the owner's next message, for one bot or for the whole team. */
function next(kind: MemoryChange["kind"], name: string, scope: MemoryScope) {
	const who = scope === "team" ? "every bot" : name;
	switch (kind) {
		case "edited":
			return `Saved · ${who} uses this from your next message`;
		case "restored":
			return `Restored · ${who} uses this from your next message`;
		case "confirmed":
			return `Confirmed · ${who} treats it as true from your next message`;
		case "forgotten":
			return scope === "team"
				? "Forgotten · no bot uses it from your next message"
				: `Forgotten · ${name} won’t use it from your next message`;
	}
}

/**
 * Where a fact the owner didn't say came from, mid-sentence or, with `start`, starting one. A
 * site's address and an email's sender are set in mono, as typed.
 */
function Origin({ source, start = false }: { source: UntrustedSource; start?: boolean }) {
	const mono = (text: string) => <span className="font-mono text-[0.75rem]">{text}</span>;
	switch (source.kind) {
		case "computer":
			return start ? "From the shared computer" : "from the shared computer";
		case "site":
			return (
				<>
					{start ? "Read" : "read"} on {mono(source.host)}
				</>
			);
		case "email":
			return (
				<>
					{start ? "In" : "in"} an email from {mono(source.from)}
				</>
			);
		case "bot":
			return (
				<>
					{start ? "From" : "from"} {source.bot}
				</>
			);
	}
}

/**
 * The row's one line under the fact. It says where the fact came from, or, right after the
 * owner changes it, what the change does and when. A polite live region, so the change is heard.
 */
function Caption({
	fact,
	name,
	scope,
	recent,
}: {
	fact: RememberedFact;
	name: string;
	scope: MemoryScope;
	recent?: MemoryChange;
}) {
	const latest = fact.versions.at(-1);
	const source = fact.source;
	return (
		<p
			role="status"
			className="text-caption text-pretty wrap-break-word text-muted-foreground tabular-nums"
		>
			{recent ? (
				<>
					{recent.kind !== "forgotten" && (
						<HugeiconsIcon
							icon={Tick02Icon}
							className="me-1 inline size-3.5 align-[-0.15em] text-success"
						/>
					)}
					{next(recent.kind, name, scope)}
				</>
			) : fact.unverified && source.kind !== "message" ? (
				<>
					<HugeiconsIcon icon={Alert02Icon} className="me-1 inline size-3.5 align-[-0.15em]" />
					Unverified · <Origin source={source} />, not used until you confirm it
				</>
			) : source.kind !== "message" ? (
				<>
					<Origin source={source} start /> · {source.when}
				</>
			) : latest && latest.how !== "saved" ? (
				<>
					{latest.how === "edited"
						? "Edited by you"
						: latest.how === "restored"
							? "Restored by you"
							: `Tidied by ${name} while idle`}{" "}
					· {midSentence(latest.when)}
				</>
			) : (
				<>
					From your message{source.via && ` to ${source.via}`} · {source.when}
				</>
			)}
		</p>
	);
}

/** Every version, newest first. Older ones can come back; the change applies next message. */
function Versions({
	fact,
	onRestore,
}: {
	fact: RememberedFact;
	onRestore: (index: number) => void;
}) {
	return (
		<ol className="flex flex-col gap-2 border-s-2 border-border ps-3">
			{fact.versions
				.map((version, index) => ({ version, index }))
				.reverse()
				.map(({ version, index }) => {
					const current = index === fact.versions.length - 1;
					return (
						<li key={index} className="flex flex-col gap-1">
							<p
								dir="auto"
								className={cn("text-pretty wrap-break-word", !current && "text-muted-foreground")}
							>
								{version.text}
							</p>
							<span className="flex flex-wrap items-center gap-x-2 text-caption text-muted-foreground tabular-nums">
								{current
									? "In use"
									: version.how === "saved"
										? "Saved"
										: version.how === "edited"
											? "Edited"
											: version.how === "restored"
												? "Restored"
												: "Tidied"}{" "}
								· {version.when}
								{!current && (
									<Button
										variant="link"
										size="xs"
										className="h-auto px-0"
										onClick={() => onRestore(index)}
									>
										Use this one
									</Button>
								)}
							</span>
						</li>
					);
				})}
		</ol>
	);
}

/** The fact's text becomes a field; Save adds a version, Cancel leaves it as it was. */
function Editor({
	fact,
	name,
	onSave,
	onCancel,
}: {
	fact: RememberedFact;
	name: string;
	onSave: (text: string) => void;
	onCancel: () => void;
}) {
	const [text, setText] = React.useState(currentText(fact));
	const unchanged = text.trim() === currentText(fact) || !text.trim();
	return (
		<form
			className="flex flex-col gap-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (!unchanged) onSave(text.trim());
			}}
		>
			<Textarea
				aria-label="What it remembers"
				maxLength={FACT_LENGTH}
				dir="auto"
				value={text}
				autoFocus
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Escape") onCancel();
				}}
				className="min-h-16"
			/>
			<span className="text-caption text-muted-foreground">
				{name} uses your wording from your next message. The old version stays in its history.
			</span>
			<div className="flex flex-wrap gap-2">
				<Button type="submit" size="sm" disabled={unchanged}>
					Save
				</Button>
				<Button type="button" variant="ghost" size="sm" onClick={onCancel}>
					Cancel
				</Button>
			</div>
		</form>
	);
}

/** Every action on a fact, behind one quiet trigger, so the fact itself reads first. */
function FactMenu({
	fact,
	trigger,
	versionsOpen,
	onEdit,
	onShowSource,
	onVersions,
	onForget,
}: {
	fact: RememberedFact;
	trigger: React.Ref<HTMLButtonElement>;
	versionsOpen: boolean;
	onEdit: () => void;
	onShowSource: (exchange: string) => void;
	onVersions: () => void;
	onForget: () => void;
}) {
	const exchange = fact.source.kind === "message" ? fact.source.exchange : undefined;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<Button
						ref={trigger}
						variant="ghost"
						size="icon-sm"
						aria-label="Memory actions"
						className="text-muted-foreground hover:text-foreground data-popup-open:text-foreground"
					/>
				}
			>
				<HugeiconsIcon icon={MoreHorizontalIcon} />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-52">
				<DropdownMenuItem onClick={onEdit}>Edit</DropdownMenuItem>
				{exchange && (
					<DropdownMenuItem onClick={() => onShowSource(exchange)}>
						Show the message
					</DropdownMenuItem>
				)}
				{fact.versions.length > 1 && (
					<DropdownMenuItem onClick={onVersions}>
						{versionsOpen ? "Hide versions" : `See versions (${fact.versions.length})`}
					</DropdownMenuItem>
				)}
				<DropdownMenuSeparator />
				<DropdownMenuItem variant="destructive" onClick={onForget}>
					Forget
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/**
 * One fact, the same shape in every state: the fact, one caption line and one action at the
 * end. A change the owner just made swaps the caption for what it does and the menu for Undo;
 * a forgotten fact stays in place, struck through, until the owner moves on.
 */
function FactRow({
	fact,
	memory,
	name,
	scope,
	onShowSource,
	defaultEditing = false,
	defaultVersions = false,
	ringed = false,
}: {
	fact: RememberedFact;
	memory: BotMemory;
	name: string;
	scope: MemoryScope;
	onShowSource: (exchange: string) => void;
	defaultEditing?: boolean;
	defaultVersions?: boolean;
	/** The sheet opened at this fact: it scrolls into view and rings for a moment, as a jump does. */
	ringed?: boolean;
}) {
	const [editing, setEditing] = React.useState(defaultEditing);
	const [versions, setVersions] = React.useState(defaultVersions);
	const row = React.useRef<HTMLLIElement>(null);
	const [ring, setRing] = React.useState(ringed);
	React.useEffect(() => {
		if (!ringed) return;
		row.current?.scrollIntoView({ block: "nearest" });
		const timer = window.setTimeout(() => setRing(false), 1800);
		return () => window.clearTimeout(timer);
	}, [ringed]);
	const recent = memory.recent?.id === fact.id ? memory.recent : undefined;
	const menu = React.useRef<HTMLButtonElement>(null);
	const undo = React.useRef<HTMLButtonElement>(null);
	// The action slot changes under the owner's hand, so focus follows it: to Undo after a
	// change, back to the menu after Undo. It waits for the closing menu or editor and the
	// sheet's focus guard, which otherwise send focus elsewhere when its holder unmounts.
	const was = React.useRef(recent);
	React.useEffect(() => {
		const previous = was.current;
		was.current = recent;
		if (Boolean(recent) === Boolean(previous)) return;
		const target = recent ? undo : menu;
		const timer = window.setTimeout(() => target.current?.focus({ preventScroll: true }), 50);
		return () => window.clearTimeout(timer);
	}, [recent]);
	if (fact.forgotten && !recent) return null;
	return (
		<li
			ref={row}
			data-highlighted={ring || undefined}
			className="rounded-lg py-3 outline-2 outline-offset-4 outline-transparent transition-[outline-color] duration-1000 ease-out data-highlighted:outline-ring/60 data-highlighted:duration-150"
		>
			<Morph id={editing ? "edit" : "view"}>
				{editing ? (
					<Editor
						fact={fact}
						name={scope === "team" ? "Every bot" : name}
						onSave={(text) => {
							memory.edit(fact.id, text);
							setEditing(false);
						}}
						onCancel={() => {
							setEditing(false);
							requestAnimationFrame(() => menu.current?.focus({ preventScroll: true }));
						}}
					/>
				) : (
					<div className="flex flex-col gap-2.5">
						<div className="flex items-start gap-3">
							<div className="flex min-w-0 flex-1 flex-col gap-1">
								<p
									dir="auto"
									className={cn(
										"text-pretty wrap-break-word",
										fact.forgotten &&
											"text-muted-foreground line-through decoration-muted-foreground/60",
									)}
								>
									{currentText(fact)}
								</p>
								<Caption fact={fact} name={name} scope={scope} recent={recent} />
							</div>
							{recent ? (
								<Button
									ref={undo}
									variant="ghost"
									size="sm"
									className="shrink-0 text-muted-foreground hover:text-foreground"
									onClick={memory.undo}
								>
									Undo
								</Button>
							) : (
								<FactMenu
									fact={fact}
									trigger={menu}
									versionsOpen={versions}
									onEdit={() => setEditing(true)}
									onShowSource={onShowSource}
									onVersions={() => setVersions((open) => !open)}
									onForget={() => memory.forget(fact.id)}
								/>
							)}
						</div>
						{fact.unverified && !recent && (
							<div className="flex flex-wrap gap-2">
								<Button variant="outline" size="xs" onClick={() => memory.confirm(fact.id)}>
									It’s right
								</Button>
								<Button variant="ghost" size="xs" onClick={() => memory.forget(fact.id)}>
									Forget it
								</Button>
							</div>
						)}
						{versions && !fact.forgotten && fact.versions.length > 1 && (
							<Versions fact={fact} onRestore={(index) => memory.restore(fact.id, index)} />
						)}
					</div>
				)}
			</Morph>
		</li>
	);
}

/** Nothing yet: what will appear here and how it gets here. */
function Empty({ name }: { name: string }) {
	return (
		<div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
			<span className="grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
				<HugeiconsIcon icon={AiBrain01Icon} className="size-5" />
			</span>
			<p className="font-medium">{name} hasn’t remembered anything yet</p>
			<p className="max-w-xs text-caption text-pretty text-muted-foreground">
				When you tell {name} something worth keeping, like a deadline or how you like things done,
				it shows up here.
			</p>
		</div>
	);
}

/** A memory's facts as rows, or its empty state. */
export function MemoryFacts({ className, ...props }: MemoryProps & { className?: string }) {
	const facts = props.memory.facts.filter(
		(fact) => !fact.forgotten || props.memory.recent?.id === fact.id,
	);
	if (!facts.length)
		return props.scope === "team" ? (
			<p className="py-3 text-caption text-pretty text-muted-foreground">
				Nothing shared yet. Ask any bot to make something the rule for everyone, and Ditto adds it
				here.
			</p>
		) : (
			<Empty name={props.name} />
		);
	return (
		<ul className={cn("flex flex-col divide-y divide-border", className)}>
			{facts.map((fact) => (
				<FactRow
					key={fact.id}
					fact={fact}
					memory={props.memory}
					name={props.name}
					scope={props.scope ?? "bot"}
					onShowSource={props.onShowSource}
					defaultEditing={props.editing === fact.id}
					defaultVersions={props.versions === fact.id}
					ringed={props.at === fact.id}
				/>
			))}
		</ul>
	);
}

/** The way in: a ghost brain beside the gear in the bot panel's top row. */
export function MemoryButton({ name, onClick }: { name: string; onClick: () => void }) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button
						variant="ghost"
						size="icon"
						aria-label={`${name}’s memory`}
						onClick={onClick}
						className="text-muted-foreground hover:text-foreground"
					/>
				}
			>
				<HugeiconsIcon icon={AiBrain01Icon} />
			</TooltipTrigger>
			<TooltipContent side="bottom">Memory</TooltipContent>
		</Tooltip>
	);
}

/**
 * The bot's memory in a sheet of its own: the floating sheet from the inline end on wider
 * screens, the bottom drawer on phones. The header and footer stay put and only the facts
 * scroll, so the bot's name, the count and the scope never leave the screen.
 */
export function BotMemorySheet({
	face,
	open,
	onOpenChange,
	...given
}: MemoryProps & {
	/** The shared profile, listed above the bot's own memory. */
	shared?: BotMemory;
	/** The bot's mark, shown with its name at the top of the sheet. */
	face: React.ReactNode;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const narrow = useIsMobile();
	// Showing a fact's message closes the sheet; focus goes to that exchange, which is ringed
	// and focusable for the moment, rather than back to the brain in a panel that may be gone.
	const shown = React.useRef<string | null>(null);
	const showSource = (exchange: string) => {
		shown.current = exchange;
		given.onShowSource(exchange);
	};
	const finalFocus = () => {
		const exchange = shown.current;
		shown.current = null;
		return (
			(exchange &&
				document.querySelector<HTMLElement>(
					`[data-message-id="${exchange}"] [data-slot="conversation"]`,
				)) ||
			true
		);
	};
	const props = { ...given, onShowSource: showSource };
	const count = [...props.memory.facts, ...(props.shared?.facts ?? [])].filter(
		(fact) => !fact.forgotten,
	).length;
	const unverified = props.memory.facts.filter((fact) => !fact.forgotten && fact.unverified).length;
	const header = (
		<div className="flex items-center gap-3">
			<span className="size-10 shrink-0 *:size-full!">{face}</span>
			<div className="flex min-w-0 flex-1 flex-col">
				<DrawerTitle className="line-clamp-2 font-semibold text-balance break-words">
					{`${props.name}’s memory`}
				</DrawerTitle>
				<span className="text-caption text-muted-foreground tabular-nums">
					{count === 0 ? "Nothing yet" : `${count} ${count === 1 ? "thing" : "things"} remembered`}
					{unverified > 0 && ` · ${unverified} to check`}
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
	const footer = (
		<p className="flex gap-2 text-caption text-pretty text-muted-foreground">
			{/* A lock means one bot; the footer of a sheet with the shared profile speaks for both. */}
			{!props.shared && (
				<HugeiconsIcon icon={SquareLock02Icon} className="mt-px size-3.5 shrink-0" />
			)}
			{props.shared
				? `Shared ones reach every bot; the rest stay with ${props.name}.`
				: `Only ${props.name} uses these.`}{" "}
			Changes apply from your next message.
		</p>
	);
	const shared = props.shared;
	const body = shared ? (
		<div className="flex flex-col gap-2 pt-4">
			<MemoryGroup
				icon={UserGroupIcon}
				title="Shared profile"
				note="Every bot uses these. Ditto keeps them for you."
			>
				<MemoryFacts {...props} memory={shared} scope="team" />
			</MemoryGroup>
			<MemoryGroup
				icon={SquareLock02Icon}
				title={`Only ${props.name}`}
				note={`${props.name} keeps these to itself.`}
			>
				<MemoryFacts {...props} />
			</MemoryGroup>
		</div>
	) : (
		<MemoryFacts {...props} />
	);
	return (
		<Drawer open={open} onOpenChange={onOpenChange} swipeDirection={narrow ? "down" : "right"}>
			{narrow ? (
				// The drawer normally scrolls as a whole; here only the facts do.
				<DrawerContent
					finalFocus={finalFocus}
					className="overflow-hidden px-0 pb-[calc(env(safe-area-inset-bottom,0px)+3rem)]"
				>
					<div className="shrink-0 border-b border-border px-4 pb-4">{header}</div>
					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">{body}</div>
					<div className="shrink-0 border-t border-border px-4 pt-3 pb-1">{footer}</div>
				</DrawerContent>
			) : (
				<DrawerContent side="end" finalFocus={finalFocus}>
					<div className="shrink-0 border-b border-border p-4">{header}</div>
					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">{body}</div>
					<div className="shrink-0 border-t border-border px-4 py-3">{footer}</div>
				</DrawerContent>
			)}
		</Drawer>
	);
}

/** One scope of memory in the sheet: an icon and title, a line on who reads it, then its facts. */
function MemoryGroup({
	icon,
	title,
	note,
	children,
}: {
	icon: typeof UserGroupIcon;
	title: string;
	note: string;
	children: React.ReactNode;
}) {
	return (
		<section className="flex flex-col pb-2">
			<h3 className="flex items-center gap-1.5 text-caption font-medium text-muted-foreground">
				<HugeiconsIcon icon={icon} className="size-3.5" />
				{title}
			</h3>
			<p className="text-caption text-pretty text-muted-foreground">{note}</p>
			{children}
		</section>
	);
}
