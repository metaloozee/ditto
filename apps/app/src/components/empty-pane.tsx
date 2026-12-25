import type { CSSProperties, ReactNode } from "react";

export function EmptyPane({
	art,
	title,
	action,
	children,
}: {
	art: ReactNode;
	title: string;
	action?: ReactNode;
	children: ReactNode;
}) {
	return (
		<div
			role="status"
			className="flex flex-1 flex-col items-center justify-center gap-8 pb-[12dvh] text-center"
		>
			<div aria-hidden className="message-in origin-bottom!">
				{art}
			</div>
			<div
				className="message-in flex w-full max-w-sm origin-top! flex-col items-center gap-2"
				style={{ "--enter-delay": "70ms" } as CSSProperties}
			>
				<p className="max-w-full text-heading">{title}</p>
				<p className="max-w-full text-balance text-ink/70">{children}</p>
				{action && <div className="flex max-w-full pt-3">{action}</div>}
			</div>
		</div>
	);
}

export function GhostLines({ widths }: { widths: readonly string[] }) {
	return (
		<span className="flex min-w-0 flex-1 flex-col gap-2">
			{widths.map((width) => (
				<span key={width} className="h-2 rounded-full bg-ink/12" style={{ width }} />
			))}
		</span>
	);
}
