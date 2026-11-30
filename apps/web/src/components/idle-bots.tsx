import * as React from "react";

import { Card, CardPanel } from "#/components/ui/card.tsx";
import { Switch } from "#/components/ui/switch.tsx";

/**
 * Settings, under Model access: whether a bot may start a model turn of its own, while the
 * owner is away, to tidy its memory. Off by default, for every bot at once. The line under the
 * switch always says when the owner's model connections can be used without a message from
 * them, so turning it on is an informed choice and turning it off is final.
 */
export function IdleBotsSection({
	on,
	onChange,
	lastTidied,
	initialTurnedOff = false,
}: {
	on: boolean;
	onChange: (on: boolean) => void;
	/** The latest idle tidy-up, as the owner would say it: "Ditto last tidied today, 3:10 AM · merged 2 facts". */
	lastTidied?: string;
	/** For `/design`: open on the moment after the owner switched it back off. */
	initialTurnedOff?: boolean;
}) {
	const id = React.useId();
	// Switched off during this visit: say that it holds from now, and what happens to a turn
	// already running.
	const [turnedOff, setTurnedOff] = React.useState(initialTurnedOff);
	const caption = on
		? "After an hour with no messages, a bot may start one short turn on its own model to merge duplicates and drop stale facts. It counts toward that connection’s limits."
		: turnedOff
			? "Off. No bot starts an idle turn from now; one already running finishes."
			: "Off. Bots only use your models when you message them.";
	return (
		<section aria-labelledby={`${id}-heading`} className="flex flex-col gap-4">
			<div className="flex flex-col gap-1">
				<h2 id={`${id}-heading`}>Idle bots</h2>
				<p className="text-muted-foreground">
					Whether bots may use your models when you haven’t messaged them.
				</p>
			</div>
			<Card>
				<CardPanel className="gap-1.5 px-4">
					{/* The whole row is the switch's label, so the text takes the pointer and the tap too. */}
					<label className="flex cursor-pointer items-start justify-between gap-4">
						<span className="flex min-w-0 flex-col gap-0.5">
							<span id={`${id}-title`} className="font-medium">
								Let idle bots tidy their memory
							</span>
							<span
								id={`${id}-caption`}
								role="status"
								className="text-caption text-pretty text-muted-foreground"
							>
								{caption}
							</span>
						</span>
						<Switch
							checked={on}
							aria-labelledby={`${id}-title`}
							aria-describedby={`${id}-caption`}
							onCheckedChange={(next) => {
								setTurnedOff(!next);
								onChange(next);
							}}
							className="mt-0.5"
						/>
					</label>
					{on && lastTidied && (
						<p className="text-caption wrap-break-word text-muted-foreground tabular-nums">
							{lastTidied}
						</p>
					)}
				</CardPanel>
			</Card>
		</section>
	);
}
