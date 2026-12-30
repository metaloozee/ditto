import { Settings02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Ring } from "loading-dev";
import type * as React from "react";

import { ScreenFrame } from "#/components/bot-screen.tsx";
import { type ComputerPower, ComputerPowerControl } from "#/components/computer-power.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "#/components/ui/tabs.tsx";
import { cn } from "#/lib/cn.ts";

export interface PanelTab {
	id: "files" | "memory" | "schedules";
	label: string;
	count?: number;
	waiting?: string;
	content: React.ReactNode;
}

export function ComputerPanel({
	name,
	running,
	power,
	using,
	screen,
	tabs = [],
	tab,
	onTabChange,
	actions,
	onOpenSettings,
}: {
	name: string;
	running: boolean;
	power?: ComputerPower;
	using?: readonly string[];
	screen?: React.ReactNode;
	tabs?: readonly PanelTab[];
	tab?: PanelTab["id"];
	onTabChange?: (tab: PanelTab["id"]) => void;
	actions?: React.ReactNode;
	onOpenSettings?: () => void;
}) {
	const chosen = tabs.find(({ id }) => id === tab) ?? tabs[0];
	const isCrowded = tabs.length > 2;
	const starting = power?.moving === "starting";
	const settings = onOpenSettings && (
		<PanelAction
			icon={Settings02Icon}
			name={`${name}’s settings`}
			onClick={onOpenSettings}
			isBare={isCrowded}
		>
			Settings
		</PanelAction>
	);
	return (
		<div className="@container flex h-[calc(85dvh-4rem)] flex-col gap-4 lg:h-full">
			<ComputerPowerControl running={running} power={power} using={using} />
			{starting ? (
				<div className="shrink-0">
					<ScreenFrame>
						<p className="grid size-full place-items-center bg-ink/6 px-4 text-ink/70">
							<span className="flex items-center gap-2">
								<Ring size={14} color="currentColor" />
								Bringing your files back
							</span>
						</p>
					</ScreenFrame>
				</div>
			) : (
				screen && <div className="shrink-0">{screen}</div>
			)}
			{tabs.length === 1 && chosen ? (
				<section aria-label={chosen.label} className="flex min-h-60 flex-1 flex-col gap-3">
					<div className="flex shrink-0 items-center justify-between gap-2">
						<h3 className="flex h-8 items-center gap-2 font-medium max-md:h-10">
							{chosen.label}
							<Count of={chosen.count} />
						</h3>
						<span className="flex items-center">
							{actions}
							{settings}
						</span>
					</div>
					{chosen.content}
				</section>
			) : chosen ? (
				<Tabs
					value={chosen.id}
					onValueChange={(next: PanelTab["id"]) => onTabChange?.(next)}
					className="min-h-60 flex-1 gap-3"
				>
					<div className="flex shrink-0 items-center justify-between gap-2">
						<TabsList aria-label="In this panel" className="max-md:h-10!">
							{tabs.map(({ id, label, count, waiting }) => (
								<TabsTrigger key={id} value={id} className={isCrowded ? "gap-1 px-2" : "px-3"}>
									{label}
									<Count of={count} className={cn(isCrowded && "@max-[20rem]:hidden")} />
									{waiting && (
										<span className="size-2 rounded-full bg-accent" title={waiting}>
											<span className="sr-only">{waiting}</span>
										</span>
									)}
								</TabsTrigger>
							))}
						</TabsList>
						<span className="flex items-center">
							{actions}
							{settings}
						</span>
					</div>
					{tabs.map(({ id, content }) => (
						<TabsContent key={id} value={id} className="flex min-h-0 flex-col">
							{content}
						</TabsContent>
					))}
				</Tabs>
			) : (
				<span className="flex items-center justify-end">
					{actions}
					{settings}
				</span>
			)}
		</div>
	);
}

function Count({ of, className }: { of: number | undefined; className?: string }) {
	if (!of) return null;
	return (
		<span className={cn("text-caption font-normal text-ink/70 tabular-nums", className)}>{of}</span>
	);
}

export function PanelAction({
	icon,
	name,
	onClick,
	isBare = false,
	children,
}: {
	icon: typeof Settings02Icon;
	name: string;
	onClick: () => void;
	isBare?: boolean;
	children: string;
}) {
	return (
		<Button
			variant="ghost"
			aria-label={name}
			onClick={onClick}
			className="-me-2 px-2 text-ink/70 hover:text-ink max-md:h-10"
		>
			<HugeiconsIcon icon={icon} />
			<span className={isBare ? "hidden" : "@max-[19rem]:hidden"}>{children}</span>
		</Button>
	);
}
