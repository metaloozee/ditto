import { Collapsible } from "@base-ui/react/collapsible";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Ring } from "loading-dev";

import { AppTile } from "#/components/app-tile.tsx";
import { accountName, type AppUse } from "#/lib/apps.ts";
import { cn } from "#/lib/cn.ts";

const WORDS = {
	read: { stem: "Read", doing: "ing", did: "" },
	change: { stem: "Chang", doing: "ing", did: "ed" },
} as const;

function sentence({ app, kind, phase, at, problem }: AppUse) {
	const { stem, doing, did } = WORDS[kind];
	if (phase === "failed") return problem ?? `${app.name} didn’t answer`;
	if (phase === "earlier") return `${app.name}, from ${at}`;
	return `${stem}${phase === "working" ? doing : did} ${app.name}`;
}

const Ending = ({ on, children }: { on: boolean; children: string }) => (
	<span
		className={cn(
			"inline-grid shrink-0 transition-[grid-template-columns,opacity] duration-250 ease-out-strong motion-reduce:transition-none",
			on ? "grid-cols-[1fr]" : "grid-cols-[0fr] opacity-0",
		)}
	>
		<span className="overflow-hidden">{children}</span>
	</span>
);

function Label({ use }: { use: AppUse }) {
	const { app, kind, phase, at } = use;
	if (phase === "failed") return <span className="min-w-0 truncate">{sentence(use)}</span>;
	if (phase === "earlier") {
		return (
			<span className="flex min-w-0 gap-1">
				<span className="truncate">{app.name}</span>
				<span className="shrink-0 font-normal text-ink/70 tabular-nums">from {at}</span>
			</span>
		);
	}
	const { stem, doing, did } = WORDS[kind];
	return (
		<span className="inline-flex min-w-0 whitespace-pre">
			{stem}
			<Ending on={phase === "working"}>{doing}</Ending>
			{did && <Ending on={phase === "done"}>{did}</Ending>}
			<span className="overflow-hidden text-ellipsis"> {app.name}</span>
		</span>
	);
}

const GLYPHS = {
	done: { path: "M3.4 6.3 5.2 8.1 8.7 4.2", fill: "bg-ink" },
	failed: { path: "M6 3.1v3.4M6 8.9v.01", fill: "bg-danger" },
	earlier: { path: "M6 3.4V6.2L7.8 7.3", fill: "bg-ink/50" },
} as const;

const SPOT = "col-start-1 row-start-1 grid size-3 place-items-center";

function Badge({ phase }: { phase: AppUse["phase"] }) {
	const working = phase === "working";
	return (
		<span className="absolute -end-1 -bottom-1 grid size-3">
			<span
				className={cn(
					SPOT,
					"transition-[opacity,scale] duration-150 ease-out motion-reduce:scale-100",
					!working && "scale-50 opacity-0",
				)}
			>
				{working && <Ring size={12} color="currentColor" />}
			</span>
			{(["done", "failed", "earlier"] as const).map((each) => (
				<span
					key={each}
					data-badge={each === phase ? each : undefined}
					className={cn(
						SPOT,
						"rounded-full text-ground transition-[opacity,scale] duration-300 ease-out-strong motion-reduce:scale-100",
						GLYPHS[each].fill,
						each !== phase && "scale-50 opacity-0",
					)}
				>
					<svg viewBox="0 0 12 12" fill="none" className="size-3">
						<path
							d={GLYPHS[each].path}
							pathLength={1}
							stroke="currentColor"
							strokeWidth={1.5}
							strokeLinecap="round"
							strokeLinejoin="round"
							strokeDasharray={each === "done" ? 1 : undefined}
							strokeDashoffset={each === "done" && phase !== "done" ? 1 : 0}
							className="transition-[stroke-dashoffset] delay-100 duration-250 ease-out-strong motion-reduce:transition-none"
						/>
					</svg>
				</span>
			))}
		</span>
	);
}

export function AppUseChip({ use }: { use: AppUse }) {
	const { app, phase, steps, at } = use;
	const said = sentence(use);
	return (
		<Collapsible.Root className="flex w-full flex-col items-start">
			<Collapsible.Trigger
				aria-label={said}
				className="group/use relative flex min-h-9 max-w-full cursor-pointer touch-manipulation items-center gap-2 rounded-[14px] bg-ink/6 ps-2 pe-2 text-caption font-medium transition-[background-color,scale] duration-150 ease-out outline-none select-none [-webkit-tap-highlight-color:transparent] after:absolute after:inset-x-0 after:-inset-y-1 focus-visible:ring-3 focus-visible:ring-accent/50 active:scale-[0.97] [@media(hover:hover)_and_(pointer:fine)]:hover:bg-ink/12"
			>
				<span aria-hidden className="relative shrink-0">
					<AppTile app={app} size={24} />
					<Badge phase={phase} />
				</span>
				<Label use={use} />
				<HugeiconsIcon
					icon={ArrowDown01Icon}
					aria-hidden
					strokeWidth={2}
					className="-ms-1 size-3.5 shrink-0 text-ink/70 transition-[rotate] duration-200 ease-out-strong group-data-panel-open/use:rotate-180 motion-reduce:transition-none"
				/>
			</Collapsible.Trigger>
			<span role="status" className="sr-only">
				{said}
			</span>
			<Collapsible.Panel className="h-(--collapsible-panel-height) w-full max-w-md overflow-hidden transition-[height,opacity] duration-250 ease-out-strong data-ending-style:h-0 data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
				<dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-[14px] border border-ink/12 px-4 py-3 text-caption">
					<dt className="text-ink/70">Account</dt>
					<dd className="wrap-anywhere">{accountName(use)}</dd>
					<dt className="text-ink/70">
						{phase === "working" ? "Now" : phase === "failed" ? "Tried" : "Did"}
					</dt>
					<dd>
						<ul className="flex flex-col gap-0">
							{steps.map((step, index) => (
								<li key={`${index} ${step}`} className="text-pretty wrap-anywhere">
									{step}
								</li>
							))}
						</ul>
					</dd>
					{at && phase !== "working" && (
						<>
							<dt className="text-ink/70">When</dt>
							<dd className="text-pretty tabular-nums first-letter:uppercase">
								{phase === "earlier" ? `${at}. ${app.name} wasn’t asked again.` : at}
							</dd>
						</>
					)}
				</dl>
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}
