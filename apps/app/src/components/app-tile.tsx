import { Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { useState } from "react";

import { Input } from "#/components/ui/input.tsx";
import type { ShownApp } from "#/lib/apps.ts";

const SIZES = {
	20: ["size-5 rounded-[6px] text-[0.6875rem]", "size-3.5"],
	24: ["size-6 rounded-[8px] text-[0.75rem]", "size-4"],
	32: ["size-8 rounded-lg text-sm", "size-5"],
	48: ["size-12 rounded-xl text-heading [box-shadow:var(--button-drop)]", "size-7 rounded-[4px]"],
} as const;

export function AppTile({
	app,
	size = 32,
	className,
}: {
	app: ShownApp;
	size?: keyof typeof SIZES;
	className?: string;
}) {
	const [broken, setBroken] = useState<string>();
	const [tile, logo] = SIZES[size];
	return (
		<span
			aria-hidden
			className={cn(
				"grid shrink-0 place-items-center bg-white font-semibold text-black outline-1 -outline-offset-1 outline-black/10 select-none",
				tile,
				className,
			)}
		>
			{broken === app.logo ? (
				app.name[0]
			) : (
				<img
					src={app.logo}
					alt=""
					loading="lazy"
					decoding="async"
					draggable={false}
					onError={() => setBroken(app.logo)}
					className={cn("object-contain", logo)}
				/>
			)}
		</span>
	);
}

export function SearchField({
	label,
	value,
	onChange,
	className,
}: {
	label: string;
	value: string;
	onChange: (next: string) => void;
	className?: string;
}) {
	return (
		<div className={cn("relative", className)}>
			<HugeiconsIcon
				icon={Search01Icon}
				aria-hidden
				className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
			/>
			<Input
				type="search"
				aria-label={label}
				placeholder={label}
				autoComplete="off"
				autoCorrect="off"
				autoCapitalize="none"
				spellCheck={false}
				enterKeyHint="search"
				value={value}
				onChange={(event) => onChange(event.target.value)}
				className="ps-8 max-md:h-10"
			/>
		</div>
	);
}
