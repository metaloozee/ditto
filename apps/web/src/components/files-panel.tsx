// Every file the workspace's bots published (#128, #132), one step into the bot panel from its
// Files tile.
import { ScrollArea } from "@base-ui/react/scroll-area";
import {
	ArrowLeft01Icon,
	Delete02Icon,
	Download04Icon,
	Folder01Icon,
	MoreHorizontalIcon,
	Search01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { fileSize } from "#/components/published-files.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";

export interface WorkspaceFile {
	link: string;
	name: string;
	bytes: number;
	/** The bot that published it. A deleted bot keeps its name here. */
	bot: { name: string; deleted?: boolean };
	/** The day it was published, as the reader says it, and the time. */
	day: string;
	time: string;
}

/** Where the question on a file's row stands. */
type Question = "asking" | "deleting" | "failed";

/** Below this many, every file is found faster by looking. */
const SEARCH_FROM = 9;

const byName = ({ bot }: WorkspaceFile) => (bot.deleted ? `${bot.name} (deleted)` : bot.name);

export function FilesPanel({
	files: read,
	failed,
	onRetry,
	onBack,
	onDelete,
}: {
	/** Newest first; undefined until they are read. */
	files: readonly WorkspaceFile[] | undefined;
	/** They couldn't be read. Files read before stay listed. */
	failed?: boolean;
	onRetry?: () => void;
	onBack: () => void;
	/** Resolves to whether the file is gone. */
	onDelete: (file: WorkspaceFile) => Promise<boolean>;
}) {
	const files = read ?? [];
	const [query, setQuery] = useState("");
	// Each file has its own question, kept here so one that's off the list doesn't lose its answer.
	const [asked, setAsked] = useState<ReadonlyMap<string, Question>>(new Map());
	const ask = (link: string, question?: Question) =>
		setAsked((was) => {
			const next = new Map(was);
			if (question) next.set(link, question);
			else next.delete(link);
			return next;
		});
	const back = useRef<HTMLButtonElement>(null);
	const list = useRef<HTMLDivElement>(null);
	useEffect(() => back.current?.focus({ preventScroll: true }), []);

	const words = query.trim().toLowerCase();
	const found = words
		? files.filter((file) => `${file.name} ${file.bot.name}`.toLowerCase().includes(words))
		: files;
	const days = [...new Set(found.map((file) => file.day))].map((day) => ({
		day,
		files: found.filter((file) => file.day === day),
	}));
	// Focus stays in the list when the row that had it changes. In the same commit, or the phone's
	// drawer takes it first.
	const focusNext = useRef<{ link?: string }>(undefined);
	useLayoutEffect(() => {
		if (!focusNext.current) return;
		const { link } = focusNext.current;
		focusNext.current = undefined;
		const row =
			link && list.current?.querySelector(`[data-file="${CSS.escape(link)}"] [aria-haspopup]`);
		(row instanceof HTMLElement ? row : back.current)?.focus();
	}, [asked]);
	const remove = async (file: WorkspaceFile) => {
		// A loading button still takes Enter.
		if (asked.get(file.link) === "deleting") return;
		ask(file.link, "deleting");
		const at = found.indexOf(file);
		const next = found[at + 1] ?? found[at - 1];
		if (!(await onDelete(file).catch(() => false))) return ask(file.link, "failed");
		const row = list.current?.querySelector(`[data-file="${CSS.escape(file.link)}"]`);
		const held = document.activeElement;
		// The owner may have gone on to another file meanwhile.
		if (held === document.body || row?.contains(held)) focusNext.current = { link: next?.link };
		ask(file.link);
	};

	return (
		<section
			aria-labelledby="files-title"
			className="flex min-h-0 flex-1 flex-col transition-[opacity,translate] duration-300 ease-out-strong starting:translate-x-4 starting:opacity-0 motion-reduce:starting:translate-x-0"
		>
			<header className="flex shrink-0 flex-col gap-3 px-4 pb-3 lg:pt-4">
				<div className="flex items-center gap-2">
					<Button
						ref={back}
						variant="ghost"
						size="icon"
						className="-ms-1.5 text-muted-foreground max-md:size-10"
						aria-label="Back to the computer"
						onClick={onBack}
					>
						<HugeiconsIcon icon={ArrowLeft01Icon} />
					</Button>
					<h2 id="files-title" className="min-w-0 flex-1 text-heading font-semibold">
						Published files
					</h2>
					{files.length > 0 && (
						<span role="status" className="text-caption text-muted-foreground tabular-nums">
							{words ? `${found.length} of ${files.length}` : files.length}
							<span className="sr-only"> files</span>
						</span>
					)}
				</div>
				{files.length >= SEARCH_FROM && (
					<div className="relative">
						<HugeiconsIcon
							icon={Search01Icon}
							className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
						/>
						<Input
							type="search"
							aria-label="Find a file"
							placeholder="File or bot name"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
							className="ps-8 max-md:h-10 [&::-webkit-search-cancel-button]:hidden"
						/>
					</div>
				)}
			</header>
			{failed && (
				<p
					role="alert"
					className={`shrink-0 px-6 text-center text-pretty text-muted-foreground ${read ? "pb-3" : "py-12"}`}
				>
					{read ? "The file list didn’t refresh." : "Your files didn’t load."}{" "}
					<Button variant="link" size="sm" className="h-auto px-0 align-baseline" onClick={onRetry}>
						Try again
					</Button>
				</p>
			)}
			{!read ? (
				!failed && (
					<div aria-busy className="flex flex-col gap-2 px-4">
						<span className="sr-only" role="status">
							Loading files
						</span>
						<Skeleton className="h-11" />
						<Skeleton className="h-11" />
						<Skeleton className="h-11" />
					</div>
				)
			) : files.length === 0 ? (
				<Nothing />
			) : found.length === 0 ? (
				<div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
					<p className="text-pretty wrap-anywhere">No files match “{query.trim()}”</p>
					<Button variant="outline" size="sm" className="max-md:h-10" onClick={() => setQuery("")}>
						Clear search
					</Button>
				</div>
			) : (
				<ScrollArea.Root className="relative flex min-h-0 flex-1 flex-col">
					<ScrollArea.Viewport
						ref={list}
						// The last row fades out while there's more below it.
						className="min-h-0 flex-1 overscroll-contain outline-none [mask-image:linear-gradient(to_top,transparent,black_min(3rem,var(--scroll-area-overflow-y-end,0px)))] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
					>
						<ScrollArea.Content className="flex flex-col gap-2 px-4 pb-4" style={{ minWidth: 0 }}>
							{days.map((group) => (
								<section key={group.day} aria-label={group.day}>
									<h3 className="sticky top-0 z-10 bg-popover py-1.5 text-caption font-medium text-muted-foreground lg:bg-background">
										{group.day}
									</h3>
									<ul className="flex flex-col">
										{group.files.map((file) => {
											const question = asked.get(file.link);
											return question ? (
												<Ask
													key={file.link}
													file={file}
													state={question}
													onKeep={() => {
														focusNext.current = { link: file.link };
														ask(file.link);
													}}
													onDelete={() => void remove(file)}
												/>
											) : (
												<Row
													key={file.link}
													file={file}
													onAsk={() => {
														ask(file.link, "asking");
														// After the menu that asked has given focus back.
														window.setTimeout(() => {
															const row = `[data-file="${CSS.escape(file.link)}"]`;
															list.current
																?.querySelector<HTMLElement>(`${row} [data-keep]`)
																?.focus();
														}, 50);
													}}
												/>
											);
										})}
									</ul>
								</section>
							))}
						</ScrollArea.Content>
					</ScrollArea.Viewport>
					{/* Floats over the panel's edge, only while the list is hovered or scrolled. */}
					<ScrollArea.Scrollbar className="absolute inset-y-1 end-1 z-20 flex w-1 justify-center opacity-0 transition-opacity duration-300 ease-out data-hovering:opacity-100 data-hovering:duration-150 data-scrolling:opacity-100 data-scrolling:duration-0">
						<ScrollArea.Thumb className="w-full rounded-full bg-muted-foreground/25" />
					</ScrollArea.Scrollbar>
				</ScrollArea.Root>
			)}
		</section>
	);
}

function Row({ file, onAsk }: { file: WorkspaceFile; onAsk: () => void }) {
	return (
		<li
			data-file={file.link}
			className="relative -mx-2 flex min-h-13 items-center gap-2 rounded-lg ps-2 pe-1 transition-[background-color] duration-150 ease-out [contain-intrinsic-size:auto_3.25rem] [content-visibility:auto] hover:bg-foreground/4"
		>
			<div className="grid min-w-0 flex-1 py-1.5 leading-tight">
				<a
					href={file.link}
					target="_blank"
					rel="noopener"
					title={file.name}
					// The link covers its whole row, under the row's menu.
					className="truncate font-medium outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
				>
					{file.name}
				</a>
				<span className="truncate text-caption text-muted-foreground tabular-nums">
					{byName(file)} · {fileSize(file.bytes)} · {file.time}
				</span>
			</div>
			<DropdownMenu>
				<DropdownMenuTrigger
					render={
						<Button
							variant="ghost"
							size="icon"
							className="relative z-1 shrink-0 text-muted-foreground max-md:size-10"
							aria-label={`More for ${file.name}`}
						/>
					}
				>
					<HugeiconsIcon icon={MoreHorizontalIcon} />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-40 max-md:*:h-10">
					<DropdownMenuItem render={<a href={file.link} download={file.name} />}>
						<HugeiconsIcon icon={Download04Icon} />
						Download
					</DropdownMenuItem>
					<DropdownMenuItem variant="destructive" onClick={onAsk}>
						<HugeiconsIcon icon={Delete02Icon} />
						Delete…
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
		</li>
	);
}

/** Asks in the row's own place, so the list stays where the owner was reading it. */
function Ask({
	file,
	state,
	onKeep,
	onDelete,
}: {
	file: WorkspaceFile;
	state: Question;
	onKeep: () => void;
	onDelete: () => void;
}) {
	return (
		<li
			role="group"
			data-file={file.link}
			aria-label={`Delete ${file.name}?`}
			className="-mx-2 my-1 flex flex-col gap-3 rounded-lg bg-muted p-3"
			onKeyDown={(event) => {
				if (event.key !== "Escape" || state === "deleting") return;
				event.stopPropagation();
				onKeep();
			}}
		>
			<div>
				<p className="font-medium wrap-anywhere">Delete {file.name}?</p>
				<p className="text-caption text-pretty text-muted-foreground">
					You can’t undo this. Links to it stop working.
				</p>
				{state === "failed" && (
					<p role="alert" className="mt-1 text-caption text-pretty text-destructive">
						The file wasn’t deleted. Try again.
					</p>
				)}
			</div>
			<div className="flex gap-2 max-md:*:h-10">
				<Button variant="destructive" size="sm" loading={state === "deleting"} onClick={onDelete}>
					Delete file
				</Button>
				<Button
					data-keep
					variant="ghost"
					size="sm"
					disabled={state === "deleting"}
					onClick={onKeep}
				>
					Keep file
				</Button>
			</div>
		</li>
	);
}

const Nothing = () => (
	<div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
		<span className="grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
			<HugeiconsIcon icon={Folder01Icon} className="size-5" />
		</span>
		<p className="font-medium">No published files yet</p>
		<p className="max-w-64 text-caption text-pretty text-muted-foreground">
			Ask a bot to publish a file and it appears here. It stays even if you delete the bot.
		</p>
	</div>
);
