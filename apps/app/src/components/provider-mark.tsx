import { ChatGptIcon, Globe02Icon, ServerStack01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { BrandIcon } from "#/components/brand-icons.tsx";
import { cn } from "#/lib/cn.ts";
import type { ProviderKind } from "#/lib/model-connections.ts";

export type ModelSource = ProviderKind | "included";

const ICONS = { openai: ChatGptIcon, custom: Globe02Icon, included: ServerStack01Icon };

export function ProviderMark({ source, className }: { source: ModelSource; className?: string }) {
	const classes = cn("size-4 shrink-0", className);
	if (source === "opencode" || source === "openrouter")
		return <BrandIcon brand={source} className={classes} />;
	return <HugeiconsIcon icon={ICONS[source]} aria-hidden className={classes} />;
}

export function ProviderTile({ source }: { source: ModelSource }) {
	return (
		<span
			aria-hidden
			className="grid size-8 shrink-0 place-items-center rounded-lg bg-ink/6 text-ink/70"
		>
			<ProviderMark source={source} />
		</span>
	);
}
