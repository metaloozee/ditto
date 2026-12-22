import * as React from "react";

import { sentAt } from "#/components/conversation-history.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { Switch } from "#/components/ui/switch.tsx";

const facts = (count: number) => `${count} ${count === 1 ? "fact" : "facts"}`;

export function lastTidiedOf(
	last: { bot: string; at: string; merged: number; dropped: number },
	now = new Date(),
): string {
	const { day, time } = sentAt(last.at, now);
	const when = `${day.replace(/^(Today|Yesterday)$/, (word) => word.toLowerCase())}, ${time}`;
	const changes = [
		...(last.merged ? [`merged ${facts(last.merged)}`] : []),
		...(last.dropped ? [`dropped ${facts(last.dropped)}`] : []),
	];
	return [
		`${last.bot} last tidied ${when}`,
		...(changes.length ? changes : ["nothing to change"]),
	].join(" · ");
}

export function IdleBotsSection({
	on,
	onChange,
	lastTidied,
	initialTurnedOff = false,
}: {
	on: boolean;
	onChange: (on: boolean) => void;
	lastTidied?: string;
	initialTurnedOff?: boolean;
}) {
	const id = React.useId();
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
