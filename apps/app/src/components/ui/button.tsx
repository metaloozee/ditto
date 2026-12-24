import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { Ring } from "loading-dev";
import { Children } from "react";

import { cn } from "#/lib/cn.ts";

const buttonVariants = cva(
	"group/button inline-flex max-w-full shrink-0 cursor-pointer items-center justify-center rounded-lg border border-transparent bg-clip-padding text-body font-medium whitespace-nowrap transition-[scale,color,background-color,border-color,box-shadow] duration-200 ease-out will-change-transform outline-none select-none focus-visible:border-accent focus-visible:ring-3 focus-visible:ring-accent/50 active:not-aria-[haspopup]:not-disabled:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-danger aria-invalid:ring-3 aria-invalid:ring-danger/50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
	{
		variants: {
			variant: {
				default: "bg-ink text-ground hover:bg-ink/70",
				outline:
					"border-ink/12 text-ink hover:border-ink/50 hover:bg-ink/6 aria-expanded:border-ink/50 aria-expanded:bg-ink/6",
				secondary: "bg-ink/12 text-ink hover:border-ink/50 aria-expanded:border-ink/50",
				ghost: "hover:bg-ink/6 hover:text-ink aria-expanded:bg-ink/6 aria-expanded:text-ink",
				destructive:
					"bg-danger/12 text-danger hover:border-danger/50 focus-visible:border-danger/50 focus-visible:ring-danger/50",
				link: "text-accent underline-offset-4 hover:underline",
			},
			size: {
				default: "h-8 gap-2 px-3 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
				xs: "h-6 gap-1 px-2 text-caption has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3",
				sm: "h-7 gap-1 px-3 text-caption has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3.5",
				lg: "h-9 gap-2 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
				icon: "size-8",
				"icon-xs": "size-6 [&_svg:not([class*='size-'])]:size-3",
				"icon-sm": "size-7",
				"icon-lg": "size-9",
			},
		},
		defaultVariants: {
			variant: "default",
			size: "default",
		},
	},
);

const isText = (child: unknown) => typeof child === "string" || typeof child === "number";

function Button({
	className,
	variant = "default",
	size = "default",
	loading = false,
	children,
	...props
}: ButtonPrimitive.Props &
	VariantProps<typeof buttonVariants> & {
		loading?: boolean;
	}) {
	const parts = Children.toArray(children);
	const label =
		parts.length > 0 && parts.every(isText) ? (
			<span className="truncate">{children}</span>
		) : (
			children
		);
	return (
		<ButtonPrimitive
			data-slot="button"
			data-variant={variant}
			data-loading={loading || undefined}
			aria-busy={loading || undefined}
			className={cn(
				buttonVariants({ variant, size, className }),
				loading && "pointer-events-none relative",
			)}
			{...props}
		>
			{loading ? (
				<>
					<span className="inline-flex min-w-0 items-center gap-[inherit] opacity-0">{label}</span>
					<span className="absolute inset-0 grid place-items-center">
						<Ring size={16} color="currentColor" />
					</span>
				</>
			) : (
				label
			)}
		</ButtonPrimitive>
	);
}

export { Button, buttonVariants };
