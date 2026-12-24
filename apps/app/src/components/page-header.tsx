import type { ReactNode } from "react";

export function PageHeader({
	title,
	live,
	children,
}: {
	title: string;
	live?: boolean;
	children?: ReactNode;
}) {
	return (
		<header className="flex flex-col gap-1">
			<h2 className="text-title">{title}</h2>
			{(children || live) && (
				<p className="text-pretty text-ink/70" role={live ? "status" : undefined}>
					{children}
				</p>
			)}
		</header>
	);
}
