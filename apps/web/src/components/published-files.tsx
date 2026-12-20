import { Download04Icon, File02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";

import type { TurnPublication } from "#/bot-rpc.ts";
import { buttonVariants } from "#/components/ui/button.tsx";

const UNITS = ["B", "KB", "MB", "GB"] as const;

/** `bytes` as people read a file's size: "35 B", "12 KB", "4.2 MB". */
export function fileSize(bytes: number): string {
	let size = bytes;
	let unit = 0;
	while (size >= 1024 && unit < UNITS.length - 1) {
		size /= 1024;
		unit++;
	}
	const shown = unit > 0 && size < 10 ? size.toFixed(1).replace(/\.0$/, "") : Math.round(size);
	return `${shown} ${UNITS[unit]}`;
}

/**
 * The files a turn published, as chips under its reply: pressing one opens the file in a new
 * tab, its icon downloads it. Both use the owner's link, so they work with the computer stopped.
 * A file the owner has deleted keeps its place and name, crossed out.
 */
export function PublishedFiles({
	files,
}: {
	files: readonly (TurnPublication & { deleted?: boolean })[];
}) {
	if (files.length === 0) return null;
	return (
		<ul aria-label="Published files" className="flex max-w-[80%] flex-wrap gap-1.5 self-start">
			{files.map((file) =>
				file.deleted ? (
					<li
						key={file.link}
						title={file.name}
						className="flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full border border-dashed border-input px-2.5 text-caption text-muted-foreground"
					>
						<HugeiconsIcon icon={File02Icon} className="size-3.5 shrink-0" />
						<s className="truncate">{file.name}</s>
						<span className="shrink-0">{" · Deleted"}</span>
					</li>
				) : (
					// The download icon sits over the pill's end, since one link can't hold another.
					<li key={file.link} className="relative flex max-w-full min-w-0">
						<a
							href={file.link}
							target="_blank"
							rel="noopener"
							title={file.name}
							className={cn(
								buttonVariants({ variant: "outline", size: "sm" }),
								"max-w-full min-w-0 gap-1.5 rounded-full ps-2.5 pe-8 text-caption font-medium",
							)}
						>
							<HugeiconsIcon icon={File02Icon} className="size-3.5 text-muted-foreground" />
							<span className="truncate">{file.name}</span>
							<span className="shrink-0 text-muted-foreground tabular-nums">
								{` · ${fileSize(file.bytes)}`}
							</span>
						</a>
						<a
							href={file.link}
							download={file.name}
							aria-label={`Download ${file.name}`}
							className={cn(
								buttonVariants({ variant: "ghost", size: "icon-xs" }),
								"absolute end-0.5 top-0.5 rounded-full text-muted-foreground",
							)}
						>
							<HugeiconsIcon icon={Download04Icon} />
						</a>
					</li>
				),
			)}
		</ul>
	);
}
