import { Ring } from "loading-dev";
import { useRef } from "react";

import { TaskSheet } from "#/components/model-access.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";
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
}: {
	running: boolean;
	power?: ComputerPower | undefined;
}) {
	const moving = power?.moving;
	const on = moving ? moving !== "stopping" : running;
	return (
		<div className="flex items-center gap-2">
			<Badge variant="secondary" role="status">
				{moving ? (
					<Ring size={10} color="currentColor" />
				) : (
					<span aria-hidden className="relative flex size-2">
						{running && (
							<span className="absolute inline-flex size-full animate-ping rounded-full bg-signal opacity-75 motion-reduce:animate-none" />
						)}
						<span
							className={`relative inline-flex size-2 rounded-full ${running ? "bg-signal" : "bg-muted-foreground/60"}`}
						/>
					</span>
				)}
				{moving ? MOVING[moving] : running ? "Running" : "Stopped"}
			</Badge>
			{power && (
				<>
					<Switch
						aria-label="Shared computer"
						checked={on}
						aria-disabled={moving ? true : undefined}
						className="aria-disabled:cursor-progress aria-disabled:opacity-50"
						onCheckedChange={(next) => {
							if (moving) return;
							if (next) power.onStart();
							else power.onStop();
						}}
					/>
					<StopAnyway power={power} />
				</>
			)}
		</div>
	);
}

const LOSING: Record<StopLoss, string> = {
	work: "A bot is using it. Stopping now cuts that work short.",
	files:
		"Your files didn’t come back when it started, so files made since then aren’t backed up. Stopping deletes them.",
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
				<p className="text-muted-foreground">It starts again when a bot needs it.</p>
			</div>
		</TaskSheet>
	);
}
