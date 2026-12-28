import { Alert02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { cn } from "#/lib/cn.ts";

export function FieldNote({
	id,
	error,
	children,
	className,
}: {
	id: string;
	error?: string;
	children?: React.ReactNode;
	className?: string;
}) {
	return (
		<p
			id={id}
			role={error ? "alert" : undefined}
			className={cn(
				"text-caption text-pretty wrap-anywhere empty:hidden",
				error ? "text-danger" : "text-ink/70",
				className,
			)}
		>
			{error ? (
				<>
					<HugeiconsIcon
						icon={Alert02Icon}
						aria-hidden
						className="me-1 inline-block size-3.5 align-text-bottom"
					/>
					{error}
				</>
			) : (
				children
			)}
		</p>
	);
}
