import { Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { Actions, Morph, Step } from "#/components/site-request.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button, buttonVariants } from "#/components/ui/button.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { ConversationBubble } from "#/components/ui/conversation.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";
import { cn } from "#/lib/cn.ts";
import {
	INCLUDED,
	type Interruption,
	type ModelAccess,
	offeredPair,
	type Pair,
} from "#/lib/model-access.ts";
import {
	dollars,
	type IncludedMonth,
	isDown,
	nameList,
	resetDay,
} from "#/lib/model-connections.ts";

const deploymentReached = (resetsAt: Date) =>
	`This deployment has used its included models for this month. They’re back on ${resetDay(resetsAt)}.`;

const unavailable = (names: readonly string[]) =>
	`${nameList(names)} ${names.length === 1 ? "isn’t" : "aren’t"} available right now. Ditto keeps checking.`;

function monthView(month: IncludedMonth, ownModels: boolean): { badge?: string; note?: string } {
	const day = resetDay(month.resetsAt);
	if (month.reached === "account") {
		return {
			badge: "Limit reached",
			note: ownModels
				? `Back on ${day}. Until then, choose one of your own models.`
				: `Back on ${day}. Until then, connect a provider to use your own models.`,
		};
	}
	if (month.reached === "deployment") {
		return { note: deploymentReached(month.resetsAt) };
	}
	if (isDown(month)) {
		return { note: "Not available right now. Ditto keeps checking." };
	}
	const down = month.models.filter((each) => each.unavailable).map((each) => each.name);
	return { note: down.length > 0 ? unavailable(down) : undefined };
}

export function IncludedModels({ month, ownModels }: { month: IncludedMonth; ownModels: boolean }) {
	const { used, limit, models, resetsAt, reached } = month;
	const { badge, note } = monthView(month, ownModels);
	return (
		<section aria-label="Included models" className="flex flex-col gap-3">
			<div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
				<div className="flex min-w-0 flex-col">
					<div className="flex flex-wrap items-center gap-2 text-caption text-ink/70">
						<span>Included models{limit !== undefined && ", this month"}</span>
						{badge && <Badge variant="secondary">{badge}</Badge>}
					</div>
					{limit !== undefined ? (
						<p className="text-title font-semibold tabular-nums">
							{dollars(used)}
							<span className="text-body font-normal text-ink/70"> of {dollars(limit)}</span>
						</p>
					) : (
						!reached && <p className="text-heading">No limit</p>
					)}
				</div>
				{limit !== undefined && !reached && (
					<p className="text-caption text-ink/70">Starts over {resetDay(resetsAt)}</p>
				)}
			</div>
			{limit !== undefined && <Meter used={used} limit={limit} />}
			<p className="text-caption text-pretty wrap-anywhere text-ink/70">
				{note && <span className="block text-ink">{note}</span>}
				{nameList(models.map((each) => each.name))}
			</p>
		</section>
	);
}

function Meter({ used, limit }: { used: number; limit: number }) {
	return (
		<div
			role="meter"
			aria-label="Included models used this month"
			aria-valuemin={0}
			aria-valuemax={limit}
			aria-valuenow={Math.min(used, limit)}
			aria-valuetext={`${dollars(used)} of ${dollars(limit)}`}
			className="h-1 w-full overflow-hidden rounded-full bg-ink/12"
		>
			<div
				style={{ transform: `scaleX(${limit > 0 ? Math.min(1, used / limit) : 1})` }}
				className="h-full origin-left bg-ink transition-transform duration-300 ease-out-strong motion-reduce:transition-none rtl:origin-right"
			/>
		</div>
	);
}

export type IncludedStop =
	| { cause: "account" | "deployment"; resetsAt: Date }
	| { cause: "unavailable" | "removed" };

export function includedStop(
	access: ModelAccess,
	pair: Pair,
	interruption: Interruption,
): IncludedStop | undefined {
	if (pair.connectionId !== INCLUDED) return undefined;
	const offered = offeredPair(access, pair);
	if (!offered) return { cause: "removed" };
	const { reached, resetsAt } = access.included ?? {};
	if (reached && resetsAt) return { cause: reached, resetsAt };
	const model = access.included?.models.find(({ id }) => id === offered.model);
	return model?.unavailable || interruption === "Unavailable"
		? { cause: "unavailable" }
		: undefined;
}

export const removedModel = (name: string) =>
	`${name} is no longer included here. Choose another model.`;

function stopText(stop: IncludedStop, model: string): string {
	switch (stop.cause) {
		case "account":
			return `You’ve used this month’s included models. This reply carries on ${resetDay(stop.resetsAt)}, or you can move it to your own model.`;
		case "deployment":
			return deploymentReached(stop.resetsAt);
		case "unavailable":
			return unavailable([model]);
		case "removed":
			return removedModel(model);
	}
}

export function IncludedInterruption({
	model,
	stop,
	resumePair,
	carriedOnWith,
	onResume,
	onCheck,
}: {
	model: string;
	stop: IncludedStop;
	resumePair?: string;
	carriedOnWith?: string;
	onResume: () => Promise<void> | void;
	onCheck: () => Promise<void> | void;
}) {
	const narrow = useIsMobile();
	const [busy, setBusy] = useState(false);
	const run = async (action: () => Promise<void> | void) => {
		setBusy(true);
		try {
			await action();
		} finally {
			setBusy(false);
		}
	};
	const settings = (label: string, variant: "default" | "ghost") => (
		<Link
			to="/settings"
			search={{ section: "models" }}
			data-slot="button"
			className={cn(buttonVariants({ variant }), "max-md:min-h-10")}
		>
			{label}
		</Link>
	);
	const actions =
		stop.cause === "unavailable" ? (
			<Button
				variant="outline"
				className="max-md:min-h-10"
				loading={busy}
				onClick={() => void run(onCheck)}
			>
				Check again
			</Button>
		) : resumePair ? (
			<>
				<Button
					title={`Resume on ${resumePair}`}
					className="max-w-full shrink max-md:min-h-10"
					loading={busy}
					onClick={() => void run(onResume)}
				>
					Resume on {resumePair}
				</Button>
				{settings("Model settings", "ghost")}
			</>
		) : (
			settings(stop.cause === "removed" ? "Model settings" : "Connect a provider", "default")
		);
	const pair = `${model} · Included`;
	return (
		<ConversationBubble className="w-full max-w-md">
			<Card className="w-full" role="group" aria-label={pair}>
				<CardPanel className="gap-0 py-0">
					<Morph id={carriedOnWith ? "settled" : stop.cause}>
						{carriedOnWith ? (
							<div className="flex items-center gap-3 p-4" role="status">
								<HugeiconsIcon icon={Tick02Icon} aria-hidden className="size-4 shrink-0" />
								<p className="min-w-0 text-pretty">
									Carried on with <span className="font-medium">{carriedOnWith}</span>
								</p>
							</div>
						) : (
							<Step
								head={<span className="min-w-0 font-medium">{pair}</span>}
								actions={<Actions narrow={narrow}>{actions}</Actions>}
							>
								<p className="text-pretty text-ink/70">{stopText(stop, model)}</p>
							</Step>
						)}
					</Morph>
				</CardPanel>
			</Card>
		</ConversationBubble>
	);
}
