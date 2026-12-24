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

export type FindResult =
	| { kind: "message"; exchange: string }
	| { kind: "memory"; key: string; fact: RememberedFact; scope: MemoryScope };

export type FindStatus = "idle" | "loading" | "done" | "failed";

export const UNDER_BAR = 48;

export function ConversationFind({
	name,
	query,
	onQueryChange,
	status,
	results,
	onRetry,
	onReveal,
	barRef,
	onClose,
	defaultOpen = false,
	defaultMemoryOpen = false,
}: {
	name: string;
	query: string;
	onQueryChange: (query: string) => void;
	status: FindStatus;
	results: readonly FindResult[];
	onRetry: () => void;
	onReveal: (exchange: string) => void;
	barRef?: React.RefCallback<HTMLElement>;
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
	const { currentAnchorId, visibleMessageIds } = useMessageScrollerVisibility();
	const reading = currentAnchorId ?? visibleMessageIds[0] ?? null;
	const from = React.useRef<string | null>(null);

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
			requestAnimationFrame(() =>
				scrollToMessage(exchange, { align: "start", behavior: "smooth", scrollMargin: UNDER_BAR }),
			);
		},
		[onReveal, scrollToMessage],
	);

	const show = React.useCallback(() => {
		if (open) {
			field.current?.select();
			return;
		}
		from.current = reading;
		setOpen(true);
		requestAnimationFrame(() => field.current?.select());
	}, [open, reading]);
	const close = () => {
		onClose?.();
		setOpen(false);
		setMemoryOpen(false);
		if (from.current) scrollToMessage(from.current, { align: "start", behavior: "smooth" });
		requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
	};

	React.useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (document.querySelector('[role="dialog"]')) return;
			if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
				event.preventDefault();
				show();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [show]);

	const matched = stops.map((each) => (each.kind === "message" ? each.exchange : "")).join(" ");
	React.useEffect(() => setIndex(0), [matched]);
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
							className="absolute end-12 top-4 z-10 text-ink/70 hover:text-ink"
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
		<div className="@container/find pointer-events-none absolute inset-x-0 top-(--header) z-10 flex flex-col items-center gap-2 px-4 pt-2 before:absolute before:-inset-x-8 before:top-2 before:-z-10 before:h-14 before:soft-edge">
			<search
				ref={barRef}
				aria-label={`Find in ${name}’s conversation`}
				className="message-in pointer-events-auto flex w-full max-w-2xl items-center gap-1 rounded-full bg-surface p-1 ps-3 ring-1 ring-ink/12 focus-within:ring-accent/50"
			>
				<span className="grid size-4 shrink-0 place-items-center text-ink/70">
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
					className="h-8 min-w-0 flex-1 bg-transparent text-heading font-normal outline-none placeholder:text-ink/70 md:text-body"
				/>
				<span role="status" className="shrink-0 px-1 text-caption text-ink/70 tabular-nums">
					{status === "failed" ? (
						<span className="flex items-center gap-2">
							<span className="text-danger">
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
				{status !== "failed" && stops.length > 1 && (
					<div className="flex shrink-0">
						<Button
							variant="ghost"
							size="icon"
							className="rounded-full text-ink/70 hover:text-ink"
							aria-label="Older match"
							onClick={() => step(1)}
						>
							<HugeiconsIcon icon={ArrowUp01Icon} />
						</Button>
						<Button
							variant="ghost"
							size="icon"
							className="rounded-full text-ink/70 hover:text-ink"
							aria-label="Newer match"
							onClick={() => step(-1)}
						>
							<HugeiconsIcon icon={ArrowDown01Icon} />
						</Button>
					</div>
				)}
				<Button
					variant="ghost"
					size="icon"
					className="shrink-0 rounded-full text-ink/70 hover:text-ink"
					aria-label="Close find"
					onClick={close}
				>
					<HugeiconsIcon icon={Cancel01Icon} />
				</Button>
			</search>
			{memoryOpen && memories.length > 0 && (
				<div className="message-in pointer-events-auto flex max-h-[50dvh] w-full max-w-2xl flex-col gap-1 overflow-y-auto overscroll-contain rounded-2xl bg-surface p-2 ring-1 ring-ink/12">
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
		<div className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg px-2 py-2">
			<span className="grid size-6 shrink-0 place-items-center rounded-full bg-ink/6 text-ink/70">
				<HugeiconsIcon
					icon={scope === "team" ? UserGroupIcon : AiBrain01Icon}
					className="size-3.5"
				/>
			</span>
			<div className="flex min-w-0 flex-1 basis-48 flex-col gap-0">
				<span className="text-caption font-medium wrap-break-word text-ink/70">
					{scope === "team" ? "Shared profile" : `${name}’s memory`} ·{" "}
					{source.kind !== "message"
						? `${cameFrom(source)}${fact.unverified ? ", unverified" : ""}`
						: `from your message${source.via ? ` to ${source.via}` : ""}, ${source.when}`}
				</span>
				<p dir="auto" className="text-pretty wrap-break-word text-ink/70">
					<Matched text={fact.versions.at(-1)?.text ?? ""} query={query} />
				</p>
			</div>
			{exchange && (
				<Button
					variant="outline"
					size="xs"
					className="shrink-0 @max-[28rem]/find:ms-8"
					onClick={() => onShowSource(exchange)}
				>
					Show the message
				</Button>
			)}
		</div>
	);
}

function Matched({ text, query }: { text: string; query: string }) {
	const needle = query.trim();
	const at = text.toLowerCase().indexOf(needle.toLowerCase());
	if (!needle || at < 0) return text;
	return (
		<>
			{text.slice(0, at)}
			<span className="font-medium text-ink">{text.slice(at, at + needle.length)}</span>
			{text.slice(at + needle.length)}
		</>
	);
}
