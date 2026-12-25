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
					<div className="flex flex-col pb-8">
						{["w-10", "w-24", "w-12"].map((width, index) => (
							<div key={index} className="flex h-10 items-center gap-4 ps-2">
								<Skeleton className="size-6 shrink-0 rounded-lg" />
								<Skeleton className={cn("h-3.5 shrink-0", width)} />
							</div>
						))}
					</div>
					<FaceSkeleton name="w-16" caption="w-32" />
					<FaceSkeleton name="w-24" caption="w-24" />
				</div>
				<div className="flex h-10 items-center gap-4 ps-1">
					<Skeleton className="size-8 shrink-0 rounded-full" />
					<Skeleton className="h-3.5 w-24 shrink-0" />
				</div>
			</div>
			<div className="flex min-w-0 flex-1 flex-col md:border-s">
				<div className="flex h-36 shrink-0 flex-col items-center pt-4">
					<Skeleton className="size-24 rounded-[30%]" />
					<Skeleton className="-mt-4 h-8 w-20 rounded-full bg-surface ring-1 ring-ink/12" />
				</div>
				<div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 py-6">
					<Skeleton className="h-4 w-2/5" />
					<Skeleton className="h-4 w-3/5" />
				</div>
			</div>
		</div>
	);
}
