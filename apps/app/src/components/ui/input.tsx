import { Input as InputPrimitive } from "@base-ui/react/input";
import * as React from "react";

import { cn } from "#/lib/cn.ts";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
	return (
		<InputPrimitive
			type={type}
			data-slot="input"
			className={cn(
				"h-8 w-full min-w-0 rounded-lg field px-2 py-1 text-heading font-normal transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-body file:font-medium file:text-ink placeholder:text-ink/70 focus-visible:border-accent focus-visible:ring-3 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger aria-invalid:ring-3 aria-invalid:ring-danger/50 md:text-body",
				className,
			)}
			{...props}
		/>
	);
}

export { Input };
