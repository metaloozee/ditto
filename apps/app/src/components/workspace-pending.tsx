import * as React from "react";

import { Skeleton } from "#/components/ui/skeleton.tsx";
import { cn } from "#/lib/cn.ts";
import { getSidebarPinned } from "#/lib/workspace.ts";

function FaceSkeleton({ name, caption }: { name: string; caption: string }) {
	return (
		<div className="flex h-10 items-center gap-3">
			<Skeleton className="size-10 shrink-0 rounded-xl" />
			<div className="flex shrink-0 flex-col gap-2">
				<Skeleton className={cn("h-3.5", name)} />
				<Skeleton className={cn("h-3", caption)} />
			</div>
		</div>
	);
}

const BUBBLES = [
	"h-10 w-2/5 self-end",
	"h-16 w-3/5",
	"h-10 w-1/3 self-end",
	"h-22 w-7/12",
	"h-16 w-1/2 self-end",
	"h-10 w-2/5",
];

export function MessagesSkeleton({ className }: { className?: string }) {
	return (
		<div aria-hidden className={cn("flex flex-col gap-4", className)}>
			{BUBBLES.map((bubble, index) => (
				<Skeleton key={index} className={cn("shrink-0 rounded-2xl", bubble)} />
			))}
		</div>
	);
}

export function WorkspacePending() {
	const [pinned] = React.useState(getSidebarPinned);
	return (
		<div className="flex h-dvh bg-ground" aria-busy="true">
			<span className="sr-only" role="status">
				Opening your workspace
			</span>
			<div
				className={cn(
					"hidden shrink-0 flex-col justify-between overflow-hidden px-4 py-3 md:flex",
					pinned ? "w-64" : "w-18",
				)}
			>
				<div className="flex flex-col gap-2">
					<FaceSkeleton name="w-12" caption="w-24" />
					<div className="flex flex-col gap-1 pb-8">
						{["w-10", "w-24", "w-12"].map((width, index) => (
							<div key={index} className="flex h-10 items-center gap-3">
								<span className={cn("flex w-10 shrink-0", !pinned && "justify-center")}>
									<Skeleton className="size-6 rounded-lg" />
								</span>
								<Skeleton className={cn("h-3.5 shrink-0", width)} />
							</div>
						))}
					</div>
					<FaceSkeleton name="w-16" caption="w-32" />
					<FaceSkeleton name="w-24" caption="w-24" />
				</div>
				<div className="flex h-10 items-center gap-3">
					<span className={cn("flex w-10 shrink-0", !pinned && "justify-center")}>
						<Skeleton className="size-8 rounded-full" />
					</span>
					<Skeleton className="h-3.5 w-24 shrink-0" />
				</div>
			</div>
			<div className="flex min-w-0 flex-1 flex-col md:border-s">
				<div className="flex h-36 shrink-0 flex-col items-center pt-4">
					<Skeleton className="size-24 rounded-[30%]" />
					<Skeleton className="-mt-4 h-8 w-20 rounded-full bg-surface ring-1 ring-ink/12" />
				</div>
				<div className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col px-4 pb-4">
					<MessagesSkeleton className="min-h-0 flex-1 justify-end overflow-hidden pt-6 pb-6" />
					<Skeleton className="h-13 shrink-0 rounded-full max-md:h-14" />
				</div>
			</div>
		</div>
	);
}
