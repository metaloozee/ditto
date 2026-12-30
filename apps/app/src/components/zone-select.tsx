import { Combobox } from "@base-ui/react/combobox";
import { Search01Icon, Tick02Icon, UnfoldMoreIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { cn } from "#/lib/cn.ts";
import { cityOf, isSameZone, zoneInWords } from "#/lib/schedule-words.ts";

const regionOf = (zone: string) => zone.split("/").slice(0, -1).join(", ").replaceAll("_", " ");

const wordsOf = (zone: string) => `${cityOf(zone)} ${regionOf(zone)}`;

function zonesAfter(first: readonly string[]): string[] {
	const others = Intl.supportedValuesOf("timeZone")
		.filter((zone) => !first.some((each) => isSameZone(each, zone)))
		.sort((a, b) => cityOf(a).localeCompare(cityOf(b)));
	return [...new Set([...first, ...others])];
}

export function ZoneSelect({
	value,
	here,
	onValueChange,
	className,
}: {
	value: string;
	here: string;
	onValueChange: (zone: string) => void;
	className?: string;
}) {
	const zones = zonesAfter([value, here]);
	return (
		<Combobox.Root
			items={zones}
			value={value}
			itemToStringLabel={wordsOf}
			onValueChange={(zone) => zone && onValueChange(zone)}
			autoHighlight
		>
			<Combobox.Trigger
				aria-label={`Time zone, ${zoneInWords(value)}`}
				className={cn(
					"flex h-8 max-w-full min-w-0 cursor-pointer touch-manipulation items-center gap-2 rounded-lg field px-2 text-body transition-colors outline-none select-none focus-visible:border-accent focus-visible:ring-3 focus-visible:ring-accent/50 data-popup-open:border-accent/50",
					className,
				)}
			>
				<span className="min-w-0 truncate">{zoneInWords(value)}</span>
				<HugeiconsIcon icon={UnfoldMoreIcon} aria-hidden className="size-4 shrink-0 text-ink/70" />
			</Combobox.Trigger>
			<Combobox.Portal>
				<Combobox.Positioner align="start" sideOffset={6} collisionPadding={16} className="z-50">
					<Combobox.Popup
						aria-label="Time zones"
						className="pop-motion flex max-h-[min(22rem,var(--available-height))] w-72 max-w-(--available-width) flex-col overflow-hidden rounded-xl bg-surface text-ink ring-1 ring-ink/12 outline-none"
					>
						<label className="flex h-11 shrink-0 items-center gap-2 px-3 text-ink/70 focus-within:text-ink">
							<HugeiconsIcon icon={Search01Icon} aria-hidden className="size-4 shrink-0" />
							<Combobox.Input
								aria-label="Search time zones"
								placeholder="Search by city"
								autoCorrect="off"
								spellCheck={false}
								className="min-w-0 flex-1 bg-transparent text-heading font-normal text-ink outline-none placeholder:text-ink/70 md:text-body"
							/>
						</label>
						<Combobox.Empty className="px-3 pb-3 text-pretty text-ink/70 empty:p-0">
							No city matches. Try a bigger one nearby.
						</Combobox.Empty>
						<Combobox.List className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-1 empty:p-0">
							{(zone: string) => (
								<Combobox.Item
									key={zone}
									value={zone}
									className="flex h-9 cursor-pointer touch-manipulation items-center gap-2 rounded-lg px-2 select-none data-highlighted:bg-ink/6 max-md:h-11"
								>
									<span className="shrink-0">{cityOf(zone)}</span>
									<span className="min-w-0 flex-1 truncate text-caption text-ink/70">
										{regionOf(zone)}
									</span>
									<Combobox.ItemIndicator className="shrink-0">
										<HugeiconsIcon icon={Tick02Icon} aria-hidden className="size-4" />
									</Combobox.ItemIndicator>
								</Combobox.Item>
							)}
						</Combobox.List>
					</Combobox.Popup>
				</Combobox.Positioner>
			</Combobox.Portal>
		</Combobox.Root>
	);
}
