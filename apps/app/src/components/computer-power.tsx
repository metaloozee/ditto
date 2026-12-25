import { ComputerIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Ring } from "loading-dev";
import { useRef } from "react";

import { TaskSheet } from "#/components/model-access.tsx";
import { Button } from "#/components/ui/button.tsx";
import { listNames } from "#/components/workspace.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";
import { cn } from "#/lib/cn.ts";
import type { StopLoss } from "#/workspace-rpc.ts";

export type PowerMove = "starting" | "stopping" | "restarting";

export interface ComputerPower {
	moving?: PowerMove | undefined;
	confirming: boolean;
	losing: readonly StopLoss[];
	onStart: () => void;
	onStop: () => void;
	onStopAnyway: () => void;
	onKeepRunning: () => void;
}

const MOVING: Record<PowerMove, string> = {
	starting: "Starting…",
	stopping: "Stopping…",
	restarting: "Restarting…",
};

export function ComputerPowerControl({
	running,
	power,
	using = [],
}: {
	running: boolean;
	power?: ComputerPower | undefined;
	using?: readonly string[] | undefined;
}) {
	const moving = power?.moving;
	const on = moving ? moving !== "starting" : running;
	const detail = moving
		? undefined
		: !running
			? "starts when a bot needs it"
			: using.length > 0
				? `${listNames([...using])} ${using.length === 1 ? "is" : "are"} using it`
				: "ready for any bot";
	return (
		<div className="flex shrink-0 items-center gap-3">
			<span
				aria-hidden
				className={cn(
					"grid size-10 shrink-0 place-items-center rounded-lg bg-ink/6",
					running ? "text-ink" : "text-ink/50",
				)}
			>
				{moving ? (
					<Ring size={18} color="currentColor" />
				) : (
					<HugeiconsIcon icon={ComputerIcon} className="size-5" />
				)}
			</span>
			<div className="min-w-0 flex-1">
				<h2 className="text-body font-medium">Shared computer</h2>
				<p className="line-clamp-2 text-caption text-ink/70">
					<span role="status">{moving ? MOVING[moving] : running ? "Running" : "Stopped"}</span>
					{detail && ` · ${detail}`}
				</p>
			</div>
			{power && (
				<>
					<Button
						variant="outline"
						aria-label={on ? "Stop computer" : "Start computer"}
						aria-disabled={moving ? true : undefined}
						className="aria-disabled:cursor-progress aria-disabled:opacity-50 max-md:h-10"
						onClick={() => {
							if (moving) return;
							if (on) power.onStop();
							else power.onStart();
						}}
					>
						{on ? "Stop" : "Start"}
					</Button>
					<StopAnyway power={power} />
				</>
			)}
		</div>
	);
}

const LOSING: Record<StopLoss, string> = {
	work: "A bot is using it. Stopping now cuts that work short.",
	files: "Your latest files aren’t backed up. Stopping deletes them.",
};

function StopAnyway({ power }: { power: ComputerPower }) {
	const narrow = useIsMobile();
	const keep = useRef<HTMLButtonElement>(null);
	const stop = (
		<Button key="stop" variant="destructive" onClick={power.onStopAnyway}>
			Stop computer
		</Button>
	);
	const stay = (
		<Button
			key="keep"
			ref={keep}
			variant="ghost"
			className="md:ms-auto"
			onClick={power.onKeepRunning}
		>
			Keep it running
		</Button>
	);
	return (
		<TaskSheet
			open={power.confirming}
			onOpenChange={(open) => {
				if (!open) power.onKeepRunning();
			}}
			title="Stop the computer?"
			initialFocus={() => keep.current ?? true}
			actions={narrow ? [stop, stay] : [stay, stop]}
		>
			<div className="flex flex-col gap-3 text-pretty">
				{power.losing.map((loss) => (
					<p key={loss}>{LOSING[loss]}</p>
				))}
				<p className="text-ink/70">It starts again when a bot needs it.</p>
			</div>
		</TaskSheet>
	);
}
