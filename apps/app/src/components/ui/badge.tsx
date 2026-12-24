import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "#/lib/cn.ts";

const badgeVariants = cva(
	"group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-4xl border border-transparent px-2 py-1 text-caption font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow] focus-visible:border-accent focus-visible:ring-[3px] focus-visible:ring-accent/50 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 aria-invalid:border-danger aria-invalid:ring-danger/50 [&>svg]:pointer-events-none [&>svg]:size-3!",
	{
		variants: {
			variant: {
				default: "bg-ink text-ground [a]:hover:bg-ink/70",
				secondary: "bg-ink/6 text-ink [a]:hover:bg-ink/12",
				destructive: "bg-danger/12 text-danger focus-visible:ring-danger/50 [a]:hover:bg-danger/12",
				outline: "border-ink/12 text-ink [a]:hover:bg-ink/6 [a]:hover:text-ink/70",
				ghost: "hover:bg-ink/6 hover:text-ink/70",
				link: "text-accent underline-offset-4 hover:underline",
			},
		},
		defaultVariants: {
			variant: "default",
		},
	},
);

function Badge({
	className,
	variant = "default",
	render,
	...props
}: useRender.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
	return useRender({
		defaultTagName: "span",
		props: mergeProps<"span">(
			{
				className: cn(badgeVariants({ variant }), className),
			},
			props,
		),
		render,
		state: {
			slot: "badge",
			variant,
		},
	});
}

export { Badge, badgeVariants };
