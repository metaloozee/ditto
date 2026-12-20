import {
	AiBrain01Icon,
	ArrowDown01Icon,
	ArrowUp01Icon,
	Cancel01Icon,
	Search01Icon,
	UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMessageScroller, useMessageScrollerVisibility } from "@shadcn/react/message-scroller";
import { Ring } from "loading-dev";
import * as React from "react";

import { Button } from "#/components/ui/button.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip.tsx";
import { cameFrom, type MemoryScope, type RememberedFact } from "#/lib/memory.ts";

/** A match: a message in the conversation, or something the bot remembers. */
export type FindResult =
	| { kind: "message"; exchange: string }
	| { kind: "memory"; key: string; fact: RememberedFact; scope: MemoryScope };

export type FindStatus = "idle" | "loading" | "done" | "failed";

/** Where a match comes to rest: just under the bar, which floats over the transcript. */
export const UNDER_BAR = 48;

/**
 * Find in a bot's conversation and memory, like find in page. A bar under the header steps
 * through matching exchanges, newest first: each one loads if needed, scrolls just under the
 * bar and rings for a moment. Memory matches wait behind a chip, each with a way to the message
 * it came from. Esc closes the bar and returns the reader to where they were.
 *
 * Render it in `WorkspaceView`'s `overlay`, inside the conversation's scroller.
 */
export function ConversationFind({
	name,
	query,
	onQueryChange,
	status,
	results,
	onRetry,
	onReveal,
	onClose,
	defaultOpen = false,
	defaultMemoryOpen = false,
}: {
	name: string;
	query: string;
	onQueryChange: (query: string) => void;
	status: FindStatus;
	/** Newest message first, then memory. */
	results: readonly FindResult[];
	onRetry: () => void;
	/** Loads the exchange if needed and rings it; the bar scrolls to it. */
	onReveal: (exchange: string) => void;
	/** The bar closed: an exchange still loading for it should no longer move the reader. */
	onClose?: () => void;
	defaultOpen?: boolean;
	defaultMemoryOpen?: boolean;
}) {
	const [open, setOpen] = React.useState(defaultOpen);
	const [index, setIndex] = React.useState(0);
	const [memoryOpen, setMemoryOpen] = React.useState(defaultMemoryOpen);
	const field = React.useRef<HTMLInputElement>(null);
	const trigger = React.useRef<HTMLButtonElement>(null);
	const { scrollToMessage } = useMessageScroller();
	const { currentAnchorId } = useMessageScrollerVisibility();
	// Where the reader was when the bar opened, to go back on close.
	const from = React.useRef<string | null>(null);

	// One stop per exchange: the owner's message and the reply to it are one place to look.
	const stops = results.filter(
		(each, at, all) =>
			each.kind === "message" &&
			all.findIndex((other) => other.kind === "message" && other.exchange === each.exchange) === at,
	);
	const memories = results.filter((each) => each.kind === "memory");
	const current = stops[index];

	const reveal = React.useCallback(
		(exchange: string) => {
			onReveal(exchange);
			// After the frame that renders it, in case it had to load first.
			requestAnimationFrame(() =>
				scrollToMessage(exchange, { align: "start", behavior: "smooth", scrollMargin: UNDER_BAR }),
			);
		},
		[onReveal, scrollToMessage],
	);

	const show = React.useCallback(() => {
		// Already open: back to the field, keeping where Esc returns to.
		if (open) {
			field.current?.select();
			return;
		}
		from.current = currentAnchorId;
		setOpen(true);
		requestAnimationFrame(() => field.current?.select());
	}, [open, currentAnchorId]);
	const close = () => {
		onClose?.();
		setOpen(false);
		setMemoryOpen(false);
		if (from.current) scrollToMessage(from.current, { align: "start", behavior: "smooth" });
		requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
	};

	// ⌘K or Ctrl+K opens find from anywhere in the workspace.
	React.useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			// Not from behind a sheet or dialog, which has the owner's attention.
			if (document.querySelector('[role="dialog"]')) return;
			if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
				event.preventDefault();
				show();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [show]);

	// Back to the newest only when the matches change, not each time the page renders them.
	const matched = stops.map((each) => (each.kind === "message" ? each.exchange : "")).join(" ");
	React.useEffect(() => setIndex(0), [matched]);
	// Only a new match moves the transcript.
	const target = open && status === "done" && current?.kind === "message" ? current.exchange : null;
	React.useEffect(() => {
		if (target) reveal(target);
	}, [target, reveal]);

	const step = (by: number) => {
		if (stops.length) setIndex((value) => (value + by + stops.length) % stops.length);
	};

	if (!open)
		return (
			<Tooltip>
				<TooltipTrigger
					render={
						<Button
							ref={trigger}
							variant="ghost"
							size="icon"
							aria-label={`Find in ${name}’s messages and memory`}
							onClick={show}
							className="absolute end-3 top-3 z-10 text-muted-foreground hover:text-foreground"
						/>
					}
				>
					<HugeiconsIcon icon={Search01Icon} />
				</TooltipTrigger>
				<TooltipContent side="bottom">
					Find
					<Kbd>⌘K</Kbd>
				</TooltipContent>
			</Tooltip>
		);

	return (
		// A size container: on a phone the bar shortens its labels so the field keeps room to type.
		<div className="@container/find pointer-events-none absolute inset-x-0 top-44 z-10 flex flex-col items-center gap-2 px-4">
			<search
				aria-label={`Find in ${name}’s conversation`}
				className="message-in pointer-events-auto flex w-full max-w-2xl items-center gap-1 rounded-full bg-popover p-1 ps-3 shadow-lg ring-1 ring-foreground/10 focus-within:ring-ring/60"
			>
				<span className="grid size-4 shrink-0 place-items-center text-muted-foreground">
					{status === "loading" ? (
						<Ring size={14} color="currentColor" />
					) : (
						<HugeiconsIcon icon={Search01Icon} className="size-4" />
					)}
				</span>
				<input
					ref={field}
					aria-label={`Find in ${name}’s messages and memory`}
					placeholder="Find in messages and memory"
					enterKeyHint="search"
					dir="auto"
					autoCapitalize="none"
					autoCorrect="off"
					spellCheck={false}
					autoFocus
					value={query}
					onChange={(event) => onQueryChange(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter") {
							event.preventDefault();
							step(event.shiftKey ? -1 : 1);
						} else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
							event.preventDefault();
							step(event.key === "ArrowUp" ? 1 : -1);
						} else if (event.key === "Escape") {
							event.preventDefault();
							close();
						}
					}}
					className="h-8 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
				/>
				<span
					role="status"
					className="shrink-0 px-1 text-caption text-muted-foreground tabular-nums"
				>
					{status === "failed" ? (
						<span className="flex items-center gap-1.5">
							<span className="text-destructive">
								<span className="@max-[28rem]/find:sr-only">Find </span>
								<span className="@max-[28rem]/find:capitalize">didn’t</span> finish
							</span>
							<Button variant="link" size="xs" className="h-auto px-0" onClick={onRetry}>
								Try again
							</Button>
						</span>
					) : status === "done" ? (
						stops.length ? (
							<>
								{index + 1}
								<span className="@max-[28rem]/find:sr-only"> of </span>
								<span aria-hidden className="hidden @max-[28rem]/find:inline">
									/
								</span>
								{stops.length}
							</>
						) : memories.length ? (
							"Not in messages"
						) : (
							"No matches"
						)
					) : null}
				</span>
				{memories.length > 0 && (
					<Button
						variant="secondary"
						size="xs"
						className="shrink-0 rounded-full"
						aria-expanded={memoryOpen}
						onClick={() => setMemoryOpen((value) => !value)}
					>
						<HugeiconsIcon icon={AiBrain01Icon} data-icon="inline-start" />
						{memories.length}
						<span className="@max-[28rem]/find:sr-only"> in memory</span>
					</Button>
				)}
				{/* A failed find has nothing to step through; its room goes to the error and the field. */}
				{status !== "failed" && (
					<>
						<Button
							variant="ghost"
							size="icon-sm"
							className="rounded-full"
							aria-label="Older match"
							disabled={stops.length < 2}
							onClick={() => step(1)}
						>
							<HugeiconsIcon icon={ArrowUp01Icon} />
						</Button>
						<Button
							variant="ghost"
							size="icon-sm"
							className="rounded-full"
							aria-label="Newer match"
							disabled={stops.length < 2}
							onClick={() => step(-1)}
						>
							<HugeiconsIcon icon={ArrowDown01Icon} />
						</Button>
					</>
				)}
				<Button
					variant="ghost"
					size="icon-sm"
					className="rounded-full text-muted-foreground"
					aria-label="Close find"
					onClick={close}
				>
					<HugeiconsIcon icon={Cancel01Icon} />
				</Button>
			</search>
			{memoryOpen && memories.length > 0 && (
				<div className="message-in pointer-events-auto flex max-h-[50dvh] w-full max-w-2xl flex-col gap-1 overflow-y-auto overscroll-contain rounded-2xl bg-popover p-1.5 shadow-lg ring-1 ring-foreground/10">
					{memories.map((result) =>
						result.kind === "memory" ? (
							<MemoryMatch
								key={result.key}
								fact={result.fact}
								scope={result.scope}
								name={name}
								query={query}
								onShowSource={reveal}
							/>
						) : null,
					)}
				</div>
			)}
		</div>
	);
}

/** A remembered fact that matched: whose memory it is, where it came from, a way to that message. */
function MemoryMatch({
	fact,
	scope,
	name,
	query,
	onShowSource,
}: {
	fact: RememberedFact;
	scope: MemoryScope;
	name: string;
	query: string;
	onShowSource: (exchange: string) => void;
}) {
	const source = fact.source;
	const exchange = source.kind === "message" ? source.exchange : undefined;
	return (
		<div className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg px-2.5 py-2">
			<span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
				<HugeiconsIcon
					icon={scope === "team" ? UserGroupIcon : AiBrain01Icon}
					className="size-3.5"
				/>
			</span>
			<div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
				<span className="text-caption font-medium wrap-break-word text-muted-foreground">
					{scope === "team" ? "Shared profile" : `${name}’s memory`} ·{" "}
					{source.kind !== "message"
						? `${cameFrom(source)}${fact.unverified ? ", unverified" : ""}`
						: `from your message${source.via ? ` to ${source.via}` : ""}, ${source.when}`}
				</span>
				<p dir="auto" className="text-pretty wrap-break-word text-muted-foreground">
					<Matched text={fact.versions.at(-1)?.text ?? ""} query={query} />
				</p>
			</div>
			{exchange && (
				<Button
					variant="outline"
					size="xs"
					// On a phone it drops under the fact, lined up with the text.
					className="shrink-0 @max-[28rem]/find:ms-9"
					onClick={() => onShowSource(exchange)}
				>
					Show the message
				</Button>
			)}
		</div>
	);
}

/** The query in what the reader sees, one weight step up rather than in colour. */
function Matched({ text, query }: { text: string; query: string }) {
	const needle = query.trim();
	const at = text.toLowerCase().indexOf(needle.toLowerCase());
	if (!needle || at < 0) return text;
	return (
		<>
			{text.slice(0, at)}
			<span className="font-medium text-foreground">{text.slice(at, at + needle.length)}</span>
			{text.slice(at + needle.length)}
		</>
	);
}
