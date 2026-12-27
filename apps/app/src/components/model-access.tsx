import {
	Cancel01Icon,
	ArrowUp02Icon,
	Delete02Icon,
	MoreHorizontalIcon,
	StopIcon,
	Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";

import { FieldNote } from "#/components/field-note.tsx";
import { HoodieSetting } from "#/components/hoodie.tsx";
import { removedModel } from "#/components/included-models.tsx";
import { modelGroups, ModelSelect } from "#/components/model-select.tsx";
import { Actions, Morph, Step } from "#/components/site-request.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button, buttonVariants } from "#/components/ui/button.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { ConversationBubble, ConversationContent } from "#/components/ui/conversation.tsx";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "#/components/ui/dialog.tsx";
import { Drawer, DrawerClose, DrawerContent, DrawerTitle } from "#/components/ui/drawer.tsx";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { RadioGroup, RadioGroupItem } from "#/components/ui/radio-group.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";
import { cn } from "#/lib/cn.ts";
import {
	INCLUDED,
	type Interruption,
	interruptionActions,
	type ModelAccess,
	offersPair,
	type Pair,
	pairLabel,
	pairModel,
} from "#/lib/model-access.ts";
import { troubleView } from "#/lib/model-connections.ts";

export function TaskSheet({
	open,
	onOpenChange,
	title,
	description,
	children,
	actions,
	initialFocus,
	finalFocus,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title: string;
	description?: React.ReactNode;
	children?: React.ReactNode;
	actions?: React.ReactNode;
	initialFocus?: () => HTMLElement | true;
	finalFocus?: () => HTMLElement | true;
}) {
	const narrow = useIsMobile();
	if (narrow) {
		return (
			<Drawer open={open} onOpenChange={onOpenChange}>
				<DrawerContent initialFocus={initialFocus} finalFocus={finalFocus}>
					<div className="flex flex-col gap-1">
						<DrawerTitle className="text-heading font-semibold">{title}</DrawerTitle>
						{description && <p className="text-pretty text-ink/70">{description}</p>}
					</div>
					{children && <div className="mt-4">{children}</div>}
					{actions && (
						<div className="sticky bottom-[calc(-1rem-env(safe-area-inset-bottom,0px))] mt-3 mb-[calc(-1rem-env(safe-area-inset-bottom,0px))] flex flex-col gap-2 bg-surface pt-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] *:data-[slot=button]:h-10">
							{actions}
						</div>
					)}
				</DrawerContent>
			</Drawer>
		);
	}
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent
				initialFocus={initialFocus}
				finalFocus={finalFocus}
				className="gap-0 p-4 sm:max-w-md"
			>
				<div className="flex flex-col gap-1 pe-8">
					<DialogTitle className="text-heading font-semibold">{title}</DialogTitle>
					{description && (
						<DialogDescription className="text-pretty">{description}</DialogDescription>
					)}
				</div>
				{children && <div className="mt-4">{children}</div>}
				{actions && <div className="mt-6 flex flex-wrap items-center gap-2">{actions}</div>}
			</DialogContent>
		</Dialog>
	);
}

export function BotSettings({
	name,
	role,
	face,
	access,
	defaultPair,
	override,
	onOverrideChange,
	open,
	onOpenChange,
	onDelete,
	apps,
}: {
	name: string;
	role: string;
	face: React.ReactNode;
	access: ModelAccess;
	defaultPair: Pair | undefined;
	override: Pair | undefined;
	onOverrideChange: (pair: Pair | undefined) => void;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onDelete?: () => void;
	apps?: React.ReactNode;
}) {
	const narrow = useIsMobile();
	const header = (
		<div className="flex items-center gap-3">
			<span className="size-10 shrink-0 *:size-full!">{face}</span>
			<div className="flex min-w-0 flex-1 flex-col">
				<DrawerTitle className="line-clamp-2 font-semibold text-balance break-words">{`${name}’s settings`}</DrawerTitle>
				<span className="line-clamp-2 text-caption text-ink/70">{role}</span>
			</div>
			{onDelete && <BotMenu name={name} onDelete={onDelete} />}
			{!narrow && (
				<DrawerClose
					render={<Button variant="ghost" size="icon" className="-me-1 text-ink/70" />}
					aria-label="Close"
				>
					<HugeiconsIcon icon={Cancel01Icon} />
				</DrawerClose>
			)}
		</div>
	);
	const body = (
		<div className="flex flex-col gap-6">
			<HoodieSetting key={name} name={name} />
			<ModelSetting
				name={name}
				access={access}
				defaultPair={defaultPair}
				override={override}
				onOverrideChange={onOverrideChange}
			/>
			{apps}
		</div>
	);
	return (
		<Drawer open={open} onOpenChange={onOpenChange} swipeDirection={narrow ? "down" : "right"}>
			{narrow ? (
				<DrawerContent>
					{header}
					<div className="mt-4">{body}</div>
				</DrawerContent>
			) : (
				<DrawerContent side="end">
					<div className="shrink-0 px-4 pt-4 pb-3">{header}</div>
					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-4">
						{body}
					</div>
				</DrawerContent>
			)}
		</Drawer>
	);
}

function BotMenu({ name, onDelete }: { name: string; onDelete: () => void }) {
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<Button
						variant="ghost"
						size="icon"
						className="text-ink/70 max-md:size-10"
						aria-label={`More for ${name}`}
					/>
				}
			>
				<HugeiconsIcon icon={MoreHorizontalIcon} />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-auto">
				<DropdownMenuItem variant="destructive" className="max-md:h-10" onClick={onDelete}>
					<HugeiconsIcon icon={Delete02Icon} />
					Delete {name}…
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function ModelSetting({
	name,
	access,
	defaultPair,
	override,
	onOverrideChange,
}: {
	name: string;
	access: ModelAccess;
	defaultPair: Pair | undefined;
	override: Pair | undefined;
	onOverrideChange: (pair: Pair | undefined) => void;
}) {
	const id = useId();
	const [choosing, setChoosing] = useState(override !== undefined);
	const groups = modelGroups(access.connections, access.included);
	const [firstPickable] = groups
		.filter((group) => !group.trouble)
		.flatMap(({ connectionId, models }) =>
			models.filter((each) => !each.unavailable).map((each) => ({ connectionId, model: each.id })),
		);
	const lost = override && !offersPair(access, override) ? override : undefined;
	const usableDefault = defaultPair && offersPair(access, defaultPair) ? defaultPair : undefined;
	const removedDefault =
		defaultPair?.connectionId === INCLUDED && !usableDefault ? defaultPair : undefined;
	const choose = (next: boolean) => {
		if (next === choosing) return;
		setChoosing(next);
		onOverrideChange(next ? (override ?? usableDefault ?? firstPickable) : undefined);
	};
	return (
		<fieldset className="flex flex-col gap-3">
			<legend className="mb-1 flex w-full flex-col gap-0">
				<span className="font-semibold">Model</span>
				<span className="text-caption text-pretty text-ink/70">
					Changes apply from {name}’s next turn. A turn already running finishes on its model.
				</span>
			</legend>
			<RadioGroup
				value={choosing ? "choose" : "default"}
				onValueChange={(value) => choose(value === "choose")}
				className="-mx-2 w-auto gap-1"
			>
				<Choice
					id={`${id}-default`}
					value="default"
					label="Use the default"
					detail={
						removedDefault
							? removedModel(pairModel(access, removedDefault))
							: defaultPair
								? pairLabel(access, defaultPair)
								: "No default yet"
					}
					onSelect={() => choose(false)}
				/>
				<Choice
					id={`${id}-choose`}
					value="choose"
					label="Choose for this bot"
					detail={choosing ? undefined : "Pick a model only this bot uses."}
					control={
						choosing && (
							<>
								<ModelSelect
									groups={groups}
									value={override}
									onValueChange={onOverrideChange}
									invalid={lost !== undefined}
									aria-label={`${name}’s model`}
									aria-describedby={lost && `${id}-lost`}
								/>
								{lost && (
									<FieldNote
										id={`${id}-lost`}
										className="mt-2"
										error={
											lost.connectionId === INCLUDED
												? removedModel(pairModel(access, lost))
												: `${lost.model} is no longer offered. Choose another model.`
										}
									/>
								)}
							</>
						)
					}
					onSelect={() => choose(true)}
				/>
			</RadioGroup>
		</fieldset>
	);
}

const keepArrowsFromRadios = (event: React.KeyboardEvent) => {
	if (event.key.startsWith("Arrow")) event.stopPropagation();
};

function Choice({
	id,
	value,
	label,
	detail,
	control,
	onSelect,
}: {
	id: string;
	value: string;
	label: string;
	detail?: React.ReactNode;
	control?: React.ReactNode;
	onSelect: () => void;
}) {
	return (
		<div
			onClick={(event) => {
				if (!(event.target as Element).closest("[data-choice-control]")) onSelect();
			}}
			className="flex cursor-pointer touch-manipulation gap-3 rounded-lg p-2 transition-[background-color] duration-150 ease-out select-none has-data-checked:bg-ink/6 [@media(hover:hover)_and_(pointer:fine)]:not-has-data-checked:hover:bg-ink/6"
		>
			<RadioGroupItem
				id={id}
				value={value}
				aria-labelledby={`${id}-label`}
				className="relative top-0.5"
			/>
			<div className="flex min-w-0 flex-1 flex-col">
				<span id={`${id}-label`} className="font-medium">
					{label}
				</span>
				{detail && <span className="text-caption text-ink/70">{detail}</span>}
				{control && (
					<div data-choice-control onKeyDown={keepArrowsFromRadios} className="mt-2 cursor-auto">
						{control}
					</div>
				)}
			</div>
		</div>
	);
}

export function QueuedBubble({
	children,
	onSteer,
}: {
	children: React.ReactNode;
	onSteer?: () => void;
}) {
	return (
		<ConversationBubble variant="sent">
			<ConversationContent>{children}</ConversationContent>
			<span className="flex items-center gap-1 self-end ps-1 pe-1">
				<span className="text-caption text-ink/70">Queued</span>
				{onSteer && (
					<Button variant="ghost" size="xs" onClick={onSteer}>
						Steer now
					</Button>
				)}
			</span>
		</ConversationBubble>
	);
}

export function SteeredBubble({ name, children }: { name: string; children: React.ReactNode }) {
	return (
		<ConversationBubble variant="sent">
			<ConversationContent>{children}</ConversationContent>
			<span className="self-end pe-1 text-caption wrap-anywhere text-ink/70">
				Steered · {name} read it mid-reply
			</span>
		</ConversationBubble>
	);
}

export function UnsentNotice({
	name,
	count,
	onDismiss,
}: {
	name: string;
	count: number;
	onDismiss: () => void;
}) {
	return (
		<div
			role="status"
			className="pointer-events-auto flex min-h-9.5 max-w-full items-center gap-2 rounded-2xl bg-surface py-1 ps-4 pe-1 text-caption ring-1 ring-ink/12"
		>
			<span className="min-w-0 text-pretty wrap-anywhere">
				{count === 1
					? `${name} stopped before reading this, so it’s back in your message.`
					: `${name} stopped before reading these, so they’re back in your message.`}
			</span>
			<Button
				variant="ghost"
				size="icon-xs"
				className="shrink-0 rounded-full"
				aria-label="Dismiss"
				onClick={onDismiss}
			>
				<HugeiconsIcon icon={Cancel01Icon} />
			</Button>
		</div>
	);
}

export function InterruptionCard({
	access,
	interruption,
	turnPair,
	defaultPair,
	settledPair,
	onResume,
	onCheck,
}: {
	access: ModelAccess;
	interruption: Interruption;
	turnPair: Pair;
	defaultPair: Pair | undefined;
	settledPair?: Pair;
	onResume?: (pair: Pair) => void;
	onCheck?: () => Promise<void> | void;
}) {
	const narrow = useIsMobile();
	const settled = interruption === "Settled" ? (settledPair ?? turnPair) : undefined;
	const [checking, setChecking] = useState(false);
	const connection = access.connections.find((each) => each.id === turnPair.connectionId);
	const current: Interruption = settled ? "Settled" : interruption;
	const stopped = current === "Settled" ? undefined : current;
	const view =
		stopped &&
		troubleView({
			name: connection?.name ?? "The model provider",
			trouble: stopped,
			resetsAt: connection?.resetsAt,
		});
	const actions = interruptionActions(current, turnPair, defaultPair);

	return (
		<ConversationBubble className="w-full max-w-md">
			<Card className="w-full" role="group" aria-label={pairLabel(access, turnPair)}>
				<CardPanel className="gap-0 py-0">
					<Morph id={current}>
						{settled ? (
							<div className="flex items-center gap-3 p-4" role="status">
								<HugeiconsIcon icon={Tick02Icon} aria-hidden className="size-4 shrink-0" />
								<p className="min-w-0 text-pretty">
									Carried on with <span className="font-medium">{pairLabel(access, settled)}</span>
								</p>
							</div>
						) : (
							<Step
								head={
									<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
										<span className="min-w-0 font-medium">{pairLabel(access, turnPair)}</span>
										{view?.label && <Badge variant="secondary">{view.label}</Badge>}
									</div>
								}
								actions={
									<Actions narrow={narrow}>
										{actions.map((action) => {
											switch (action.kind) {
												case "resume":
													return (
														<Button
															key="resume"
															title={`Resume on ${pairLabel(access, action.pair)}`}
															className="max-w-full shrink"
															onClick={() => {
																onResume?.(action.pair);
															}}
														>
															<span className="truncate">
																Resume on {pairLabel(access, action.pair)}
															</span>
														</Button>
													);
												case "settings":
													return (
														<Link
															key="settings"
															to="/settings"
															search={{ section: "models" }}
															className={buttonVariants({
																variant: actions.length > 1 ? "ghost" : "outline",
															})}
														>
															Model settings
														</Link>
													);
												case "check":
													return (
														<Button
															key="check"
															variant="outline"
															loading={checking}
															onClick={async () => {
																setChecking(true);
																try {
																	await onCheck?.();
																} finally {
																	setChecking(false);
																}
															}}
														>
															Check again
														</Button>
													);
												case "reconnect":
													return (
														<Link
															key="reconnect"
															to="/settings"
															search={{ section: "models" }}
															className={buttonVariants()}
														>
															Reconnect
														</Link>
													);
											}
										})}
									</Actions>
								}
							>
								{view?.detail && <p className="text-pretty text-ink/70">{view.detail}</p>}
							</Step>
						)}
					</Morph>
				</CardPanel>
			</Card>
		</ConversationBubble>
	);
}

export type ComposerMode = "soon" | "opening" | "no-model" | "no-bots" | "ready" | "running";

export const COMPOSER_PLACEHOLDERS: Record<ComposerMode, (name: string) => string> = {
	soon: () => "Chat is on its way",
	opening: (name) => `Message ${name}`,
	"no-model": (name) => `Connect a model in Settings to message ${name}`,
	"no-bots": () => "Add a bot to keep talking",
	ready: (name) => `Message ${name}`,
	running: (name) => `Message ${name}`,
};

export function SendOrStop({ mode, onStop }: { mode: ComposerMode; onStop?: () => void }) {
	const running = mode === "running";
	const icon = (shown: boolean) =>
		cn(
			"col-start-1 row-start-1 transition-[scale,opacity,filter] duration-300 ease-out-strong motion-reduce:transition-[opacity]",
			shown
				? "scale-100 opacity-100 blur-none"
				: "scale-25 opacity-0 blur-[4px] motion-reduce:scale-100 motion-reduce:blur-none",
		);
	return (
		<Button
			type="button"
			onClick={(event) => (running ? onStop?.() : event.currentTarget.form?.requestSubmit())}
			size="icon-lg"
			className="grid rounded-full max-md:size-10"
			aria-label={running ? "Stop" : "Send"}
			disabled={mode === "soon" || mode === "no-model" || mode === "no-bots"}
		>
			<HugeiconsIcon icon={ArrowUp02Icon} aria-hidden className={icon(!running)} />
			<HugeiconsIcon icon={StopIcon} aria-hidden className={icon(running)} />
		</Button>
	);
}
