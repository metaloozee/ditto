import { Popover } from "@base-ui/react/popover";
import { Search01Icon, Tick02Icon, UnfoldMoreIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";

import { type ModelSource, ProviderMark } from "#/components/provider-mark.tsx";
import { buttonVariants } from "#/components/ui/button.tsx";
import { cn } from "#/lib/cn.ts";
import { INCLUDED, type Pair, samePair } from "#/lib/model-access.ts";
import {
	type IncludedMonth,
	isDown,
	type ModelConnection,
	resetDay,
	troubleView,
	type TroubleView,
} from "#/lib/model-connections.ts";

export interface ModelGroup {
	connectionId: string;
	name: string;
	source: ModelSource;
	models: readonly { id: string; name: string; unavailable?: boolean }[];
	trouble?: Pick<TroubleView, "label" | "detail" | "fix">;
}

export type ChosenModel = Pair & { name?: string };

export function modelGroups(
	connections: readonly ModelConnection[],
	included?: IncludedMonth,
): ModelGroup[] {
	const own = connections.map(({ id, name, kind, models, trouble, resetsAt }): ModelGroup => ({
		connectionId: id,
		name,
		source: kind,
		models: models.map((each) => ({ id: each.id, name: each.id })),
		trouble: trouble && troubleView({ name, trouble, resetsAt }),
	}));
	if (!included) return own;
	const group: ModelGroup = {
		connectionId: INCLUDED,
		name: "Included",
		source: "included",
		models: included.models,
		trouble: included.reached
			? {
					label: "Limit reached",
					detail: `Back on ${resetDay(included.resetsAt)}.`,
				}
			: isDown(included)
				? { detail: "Not available right now. Ditto keeps checking." }
				: undefined,
	};
	return [group, ...own];
}

const SEARCH_FROM = 8;

export function chosenName(groups: readonly ModelGroup[], value: ChosenModel): string {
	const group = groups.find((each) => each.connectionId === value.connectionId);
	return group?.models.find((each) => each.id === value.model)?.name ?? value.name ?? value.model;
}

export function ModelSelect({
	groups,
	value,
	onValueChange,
	defaultOpen = false,
	invalid = false,
	className,
	...labelling
}: {
	groups: readonly ModelGroup[];
	value: ChosenModel | undefined;
	onValueChange: (pair: Pair) => void;
	defaultOpen?: boolean;
	invalid?: boolean;
	className?: string;
	"aria-label"?: string;
	"aria-labelledby"?: string;
	"aria-describedby"?: string;
}) {
	const id = useId();
	const [open, setOpen] = useState(defaultOpen);
	const current = groups.find((each) => each.connectionId === value?.connectionId);
	const name = value && chosenName(groups, value);
	return (
		<Popover.Root open={open} onOpenChange={setOpen}>
			<Popover.Trigger
				{...labelling}
				aria-labelledby={
					labelling["aria-labelledby"] && `${labelling["aria-labelledby"]} ${id}-value`
				}
				title={name}
				className={cn(
					"flex h-8 w-full min-w-0 cursor-pointer touch-manipulation items-center gap-2 rounded-lg field px-2 text-start text-body transition-colors outline-none select-none focus-visible:border-accent focus-visible:ring-3 focus-visible:ring-accent/50 data-popup-open:border-accent/50 max-md:h-10",
					invalid && "border-danger",
					className,
				)}
			>
				<span id={`${id}-value`} className="flex min-w-0 flex-1 items-center gap-2">
					{name ? (
						<>
							{current && <ProviderMark source={current.source} className="text-ink/70" />}
							<span className="min-w-0 truncate">{name}</span>
							<span className="max-w-2/5 shrink-0 truncate text-caption text-ink/70">
								{current?.name ?? (value?.connectionId === INCLUDED ? "Included" : "Disconnected")}
							</span>
						</>
					) : (
						<span className="truncate text-ink/70">Choose a model</span>
					)}
				</span>
				<HugeiconsIcon icon={UnfoldMoreIcon} className="size-4 shrink-0 text-ink/70" />
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner
					side="bottom"
					align="start"
					sideOffset={6}
					collisionPadding={16}
					className="z-50"
				>
					<Popover.Popup
						aria-label="Models"
						className="pop-motion flex w-(--anchor-width) max-w-(--available-width) min-w-72 flex-col overflow-hidden rounded-xl bg-surface text-ink ring-1 ring-ink/12 outline-none"
					>
						<ModelPicker
							groups={groups}
							value={value}
							onClose={() => setOpen(false)}
							onPick={(pair) => {
								onValueChange(pair);
								setOpen(false);
							}}
						/>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function GroupHeading({
	id,
	group,
	children,
}: {
	id: string;
	group: ModelGroup;
	children?: React.ReactNode;
}) {
	return (
		<div className="sticky top-0 flex h-9 items-center gap-2 bg-surface px-2 text-caption text-ink/70">
			<ProviderMark source={group.source} />
			<span id={id} className="flex-1 truncate font-medium">
				{group.name}
			</span>
			{children}
		</div>
	);
}

function ModelPicker({
	groups,
	value,
	onPick,
	onClose,
}: {
	groups: readonly ModelGroup[];
	value: ChosenModel | undefined;
	onPick: (pair: Pair) => void;
	onClose: () => void;
}) {
	const id = useId();
	const [query, setQuery] = useState("");
	const sought = query.trim().toLowerCase();
	const usable = groups.filter((group) => !group.trouble);
	const hasSearch = usable.reduce((sum, { models }) => sum + models.length, 0) >= SEARCH_FROM;
	const found = usable.flatMap((group) => {
		const models = group.name.toLowerCase().includes(sought)
			? group.models
			: group.models.filter(({ name }) => name.toLowerCase().includes(sought));
		return models.length > 0 ? [{ ...group, models }] : [];
	});
	const troubled = sought ? [] : groups.filter((group) => group.trouble);
	const options = found.flatMap(({ connectionId, models }) =>
		models.filter((each) => !each.unavailable).map(({ id: model }) => ({ connectionId, model })),
	);
	const [active, setActive] = useState(() =>
		Math.max(
			0,
			options.findIndex((pair) => samePair(pair, value)),
		),
	);
	const at = Math.min(active, options.length - 1);
	const optionId = (index: number) => `${id}-option-${index}`;
	const scrollTo = (index: number) =>
		document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });

	if (groups.length === 0) {
		return (
			<div className="flex flex-col items-start gap-1 p-4">
				<p className="font-medium">No models yet</p>
				<p className="text-caption text-pretty text-ink/70">
					Connect one in Model access, and its models appear here.
				</p>
				<Link
					to="/settings"
					search={{ section: "models" }}
					onClick={onClose}
					className={cn(buttonVariants({ variant: "link", size: "xs" }), "h-auto px-0")}
				>
					Open Model access
				</Link>
			</div>
		);
	}

	const onKeyDown = (event: React.KeyboardEvent) => {
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			if (options.length === 0) return;
			const next = (at + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
			setActive(next);
			scrollTo(next);
		} else if (event.key === "Enter" && event.target === event.currentTarget) {
			event.preventDefault();
			const pair = options[at];
			if (pair) onPick(pair);
		}
	};
	const activeOption = options.length > 0 ? optionId(at) : undefined;
	return (
		<>
			{hasSearch && (
				<label className="flex h-11 shrink-0 items-center gap-2 px-3 text-ink/70 focus-within:text-ink">
					<HugeiconsIcon icon={Search01Icon} className="size-4 shrink-0" />
					<input
						autoFocus
						type="search"
						role="combobox"
						aria-expanded
						aria-controls={`${id}-list`}
						aria-activedescendant={activeOption}
						aria-label="Search models"
						placeholder="Search models"
						autoComplete="off"
						autoCorrect="off"
						spellCheck={false}
						enterKeyHint="go"
						value={query}
						onChange={(event) => {
							setQuery(event.target.value);
							setActive(0);
						}}
						onKeyDown={onKeyDown}
						className="min-w-0 flex-1 bg-transparent text-heading font-normal text-ink outline-none placeholder:text-ink/70 md:text-body [&::-webkit-search-cancel-button]:hidden"
					/>
				</label>
			)}
			<div className="flex max-h-80 flex-col gap-2 overflow-y-auto overscroll-contain px-1 pb-1">
				{found.length > 0 && (
					<div
						id={`${id}-list`}
						role="listbox"
						aria-label="Models"
						{...(hasSearch
							? {}
							: { tabIndex: 0, "aria-activedescendant": activeOption, onKeyDown })}
						className="flex flex-col gap-2 outline-none"
					>
						{found.map((group) => (
							<div
								key={group.connectionId}
								role="group"
								aria-labelledby={`${id}-${group.connectionId}`}
							>
								<GroupHeading id={`${id}-${group.connectionId}`} group={group} />
								{group.models.map(({ id: model, name, unavailable }) => {
									const pair = { connectionId: group.connectionId, model };
									const index = options.findIndex((each) => samePair(each, pair));
									const chosen = samePair(pair, value);
									if (unavailable) {
										return (
											<div
												key={model}
												role="option"
												aria-selected={chosen}
												aria-disabled
												title={name}
												className="flex h-9 shrink-0 items-center gap-2 ps-8 pe-2 text-ink/70 select-none max-md:h-11"
											>
												<span className="min-w-0 flex-1 truncate">{name}</span>
												<span className="shrink-0 text-caption">Unavailable</span>
											</div>
										);
									}
									return (
										<div
											key={model}
											id={optionId(index)}
											ref={index === at && chosen ? intoView : undefined}
											role="option"
											aria-selected={chosen}
											data-active={index === at || undefined}
											title={name}
											onPointerMove={() => setActive(index)}
											onClick={() => onPick(pair)}
											className="flex h-9 shrink-0 cursor-pointer scroll-mt-12 touch-manipulation items-center gap-2 rounded-lg ps-8 pe-2 select-none active:bg-ink/6 data-active:bg-ink/6 max-md:h-11"
										>
											<span className="min-w-0 flex-1 truncate">{name}</span>
											{chosen && (
												<HugeiconsIcon icon={Tick02Icon} aria-hidden className="size-4 shrink-0" />
											)}
										</div>
									);
								})}
							</div>
						))}
					</div>
				)}
				{troubled.map((group) => (
					<section key={group.connectionId} aria-labelledby={`${id}-${group.connectionId}`}>
						<GroupHeading id={`${id}-${group.connectionId}`} group={group}>
							<span className="shrink-0">{group.trouble?.label}</span>
						</GroupHeading>
						<div className="flex items-center gap-3 ps-8 pe-2 pb-1 text-caption text-ink/70">
							<p className="flex-1 text-pretty">{group.trouble?.detail}</p>
							{group.trouble?.fix?.kind === "reconnect" && (
								<Link
									to="/settings"
									search={{ section: "models" }}
									onClick={onClose}
									className={cn(buttonVariants({ variant: "outline", size: "sm" }), "max-md:h-10")}
								>
									{group.trouble.fix.label}
								</Link>
							)}
						</div>
					</section>
				))}
				{sought && found.length === 0 && (
					<p className="px-2 py-3 text-ink/70">No models match “{query.trim()}”.</p>
				)}
			</div>
		</>
	);
}

const intoView = (option: HTMLElement | null) => option?.scrollIntoView({ block: "nearest" });
