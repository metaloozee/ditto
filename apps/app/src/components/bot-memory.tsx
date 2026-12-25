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
import { useIsMobile } from "#/hooks/use-mobile.ts";
import { cn } from "#/lib/cn.ts";
import type { MemoryChange, MemoryScope, RememberedFact, UntrustedSource } from "#/lib/memory.ts";

export interface BotMemory {
	facts: readonly RememberedFact[];
	recent?: MemoryChange;
	edit: (id: string, text: string) => void;
	restore: (id: string, index: number) => void;
	confirm: (id: string) => void;
	forget: (id: string) => void;
	undo: () => void;
}

export interface MemoryProps {
	name: string;
	memory: BotMemory;
	scope?: MemoryScope;
	onShowSource: (exchange: string) => void;
	editing?: string;
	versions?: string;
	at?: string;
}

const currentText = (fact: RememberedFact) => fact.versions.at(-1)?.text ?? "";

const midSentence = (when: string) =>
	when.replace(/^(Today|Yesterday)\b/, (day) => day.toLowerCase());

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

function Origin({ source, start = false }: { source: UntrustedSource; start?: boolean }) {
	const mono = (text: string) => <span className="font-mono text-caption">{text}</span>;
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
		case "app":
			return (
				<>
					{start ? "Read" : "read"} in {source.app}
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
		<p role="status" className="text-caption text-pretty wrap-break-word text-ink/70 tabular-nums">
			{recent ? (
				<>
					{recent.kind !== "forgotten" && (
						<HugeiconsIcon
							icon={Tick02Icon}
							className="me-1 inline size-3.5 align-[-0.15em] text-ink"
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

function Versions({
	fact,
	onRestore,
}: {
	fact: RememberedFact;
	onRestore: (index: number) => void;
}) {
	return (
		<ol className="flex flex-col gap-2 border-s-2 border-ink/12 ps-3">
			{fact.versions
				.map((version, index) => ({ version, index }))
				.reverse()
				.map(({ version, index }) => {
					const current = index === fact.versions.length - 1;
					return (
						<li key={index} className="flex flex-col gap-1">
							<p
								dir="auto"
								className={cn("text-pretty wrap-break-word", !current && "text-ink/70")}
							>
								{version.text}
							</p>
							<span className="flex flex-wrap items-center gap-x-2 text-caption text-ink/70 tabular-nums">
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
				className="min-h-16 focus-visible:ring-inset"
			/>
			<span className="text-caption text-ink/70">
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
						className="text-ink/70 hover:text-ink data-popup-open:text-ink"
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
	ringed?: boolean;
}) {
	const [editing, setEditing] = React.useState(defaultEditing);
	const [versions, setVersions] = React.useState(defaultVersions);
	const row = React.useRef<HTMLDivElement>(null);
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
		<li className="py-3">
			<div
				ref={row}
				data-highlighted={ring || undefined}
				className="rounded-lg outline-2 outline-offset-4 outline-transparent transition-[outline-color] duration-1000 ease-out data-highlighted:outline-accent/50 data-highlighted:duration-150"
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
						<div className="flex flex-col gap-2">
							<div className="flex items-start gap-3">
								<div className="flex min-w-0 flex-1 flex-col gap-1">
									<p
										dir="auto"
										className={cn(
											"text-pretty wrap-break-word",
											fact.forgotten && "text-ink/70 line-through decoration-ink/50",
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
										className="shrink-0 text-ink/70 hover:text-ink"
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
			</div>
		</li>
	);
}

function Empty({ name }: { name: string }) {
	return (
		<div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
			<span className="grid size-10 place-items-center rounded-full bg-ink/6 text-ink/70">
				<HugeiconsIcon icon={AiBrain01Icon} className="size-5" />
			</span>
			<p className="font-medium">{name} hasn’t remembered anything yet</p>
			<p className="max-w-xs text-caption text-pretty text-ink/70">
				When you tell {name} something worth keeping, like a deadline or how you like things done,
				it shows up here.
			</p>
		</div>
	);
}

export function MemoryFacts({ className, ...props }: MemoryProps & { className?: string }) {
	const facts = props.memory.facts.filter(
		(fact) => !fact.forgotten || props.memory.recent?.id === fact.id,
	);
	if (!facts.length)
		return props.scope === "team" ? (
			<p className="py-3 text-caption text-pretty text-ink/70">
				Nothing shared yet. Ask any bot to make something the rule for everyone, and Ditto adds it
				here.
			</p>
		) : (
			<Empty name={props.name} />
		);
	return (
		<ul className={cn("flex flex-col divide-y divide-ink/12", className)}>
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

const kept = (memory: BotMemory | undefined) =>
	memory?.facts.filter((fact) => !fact.forgotten) ?? [];

export function memoryCount(memory: BotMemory, shared?: BotMemory) {
	return {
		count: kept(memory).length + kept(shared).length,
		unverified: kept(memory).filter((fact) => fact.unverified).length,
	};
}

type MemoryViewProps = MemoryProps & { shared?: BotMemory };

function MemoryReach({ name, shared }: MemoryViewProps) {
	return (
		<p className="flex gap-2 text-caption text-pretty text-ink/70">
			{!shared && <HugeiconsIcon icon={SquareLock02Icon} className="mt-px size-3.5 shrink-0" />}
			{shared
				? `Shared ones reach every bot; the rest stay with ${name}.`
				: `Only ${name} uses these.`}{" "}
			Changes apply from your next message.
		</p>
	);
}

function MemoryGroups({ shared, ...props }: MemoryViewProps) {
	if (!shared) return <MemoryFacts {...props} />;
	return (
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
	);
}

export function MemoryPanel(props: MemoryViewProps) {
	return (
		<section aria-label={`${props.name}’s memory`} className="-mx-4 flex min-h-0 flex-1 flex-col">
			<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">
				<div className={props.shared ? "-mt-4" : "-mt-3"}>
					<MemoryGroups {...props} />
				</div>
			</div>
			<div className="shrink-0 border-t border-ink/12 px-4 pt-3">
				<MemoryReach {...props} />
			</div>
		</section>
	);
}

export function BotMemorySheet({
	face,
	open,
	onOpenChange,
	...given
}: MemoryProps & {
	shared?: BotMemory;
	face: React.ReactNode;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const narrow = useIsMobile();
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
	const { count, unverified } = memoryCount(props.memory, props.shared);
	const header = (
		<div className="flex items-center gap-3">
			<span className="size-10 shrink-0 *:size-full!">{face}</span>
			<div className="flex min-w-0 flex-1 flex-col">
				<DrawerTitle className="line-clamp-2 font-semibold text-balance break-words">
					{`${props.name}’s memory`}
				</DrawerTitle>
				<span className="text-caption text-ink/70 tabular-nums">
					{count === 0 ? "Nothing yet" : `${count} ${count === 1 ? "thing" : "things"} remembered`}
					{unverified > 0 && ` · ${unverified} to check`}
				</span>
			</div>
			{!narrow && (
				<DrawerClose
					render={<Button variant="ghost" size="icon" className="-me-1 text-ink/70" />}
					aria-label="Close"
				>
					<HugeiconsIcon icon={Cancel01Icon} />
				</DrawerClose>
			)}
		</div>
	);
	const footer = <MemoryReach {...props} />;
	const body = <MemoryGroups {...props} />;
	return (
		<Drawer open={open} onOpenChange={onOpenChange} swipeDirection={narrow ? "down" : "right"}>
			{narrow ? (
				<DrawerContent
					finalFocus={finalFocus}
					className="overflow-hidden px-0 pb-[calc(env(safe-area-inset-bottom,0px)+3rem)]"
				>
					<div className="shrink-0 border-b border-ink/12 px-4 pb-4">{header}</div>
					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">{body}</div>
					<div className="shrink-0 border-t border-ink/12 px-4 pt-3 pb-1">{footer}</div>
				</DrawerContent>
			) : (
				<DrawerContent side="end" finalFocus={finalFocus}>
					<div className="shrink-0 border-b border-ink/12 p-4">{header}</div>
					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4">{body}</div>
					<div className="shrink-0 border-t border-ink/12 px-4 py-3">{footer}</div>
				</DrawerContent>
			)}
		</Drawer>
	);
}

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
			<h3 className="flex items-center gap-2 text-caption font-medium text-ink/70">
				<HugeiconsIcon icon={icon} className="size-3.5" />
				{title}
			</h3>
			<p className="text-caption text-pretty text-ink/70">{note}</p>
			{children}
		</section>
	);
}
