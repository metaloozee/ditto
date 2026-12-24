import * as React from "react";

import { cn } from "#/lib/cn.ts";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
	return (
		<textarea
			data-slot="textarea"
			className={cn(
				"flex field-sizing-content min-h-16 w-full rounded-lg field px-2 py-2 text-heading font-normal transition-colors outline-none placeholder:text-ink/70 focus-visible:border-accent focus-visible:ring-3 focus-visible:ring-accent/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger aria-invalid:ring-3 aria-invalid:ring-danger/50 md:text-body",
				className,
			)}
			{...props}
		/>
	);
}

export { Textarea };
