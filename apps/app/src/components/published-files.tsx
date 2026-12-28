import { Download04Icon, File02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import type { TurnPublication } from "#/bot-rpc.ts";
import { buttonVariants } from "#/components/ui/button.tsx";
import { cn } from "#/lib/cn.ts";

const UNITS = ["B", "KB", "MB", "GB"] as const;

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

export function PublishedFiles({
	files,
}: {
	files: readonly (TurnPublication & { deleted?: boolean })[];
}) {
	if (files.length === 0) return null;
	return (
		<ul
			aria-label="Published files"
			className="flex max-w-full flex-wrap gap-2 self-start max-md:gap-y-4"
		>
			{files.map((file) =>
				file.deleted ? (
					<li
						key={file.link}
						title={file.name}
						className="flex h-7 max-w-full min-w-0 items-center gap-2 rounded-full border border-dashed border-ink/50 px-2 text-caption text-ink/70"
					>
						<HugeiconsIcon icon={File02Icon} className="size-3.5 shrink-0" />
						<s className="truncate">{file.name}</s>
						<span className="shrink-0">{" · Deleted"}</span>
					</li>
				) : (
					<li key={file.link} className="relative flex max-w-full min-w-0">
						<a
							href={file.link}
							target="_blank"
							rel="noopener"
							title={file.name}
							className={cn(
								buttonVariants({ variant: "outline", size: "sm" }),
								"max-w-full min-w-0 gap-2 rounded-full ps-2 pe-8 text-caption font-medium max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-2",
							)}
						>
							<HugeiconsIcon icon={File02Icon} className="size-3.5 text-ink/70" />
							<span className="truncate">{file.name}</span>
							<span className="shrink-0 text-ink/70 tabular-nums">
								{` · ${fileSize(file.bytes)}`}
							</span>
						</a>
						<a
							href={file.link}
							download={file.name}
							aria-label={`Download ${file.name}`}
							className={cn(
								buttonVariants({ variant: "ghost", size: "icon-xs" }),
								"absolute end-0.5 top-0.5 z-10 rounded-full text-ink/70 max-md:after:absolute max-md:after:-inset-2.5",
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
