import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";

import { cn } from "#/lib/cn.ts";

function Conversation({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="conversation"
			className={cn(
				"flex min-w-0 flex-col gap-1 [&>[data-align=end]+[data-align=start]]:mt-3 [&>[data-align=start]+[data-align=end]]:mt-3",
				className,
			)}
			{...props}
		/>
	);
}

const bubbleVariants = cva(
	"group/bubble flex w-fit min-w-0 flex-col gap-1 data-[align=end]:self-end",
	{
		variants: {
			variant: {
				received:
					"sm:max-w-[80%] max-w-full [&:not(:has(+[data-align=start]))>[data-slot=conversation-content]:not(:has(~[data-slot=conversation-content]))]:rounded-es-md",
				sent: "max-w-[80%] [&:not(:has(+[data-align=end]))>[data-slot=conversation-content]:not(:has(~[data-slot=conversation-content]))]:rounded-ee-md",
			},
		},
		defaultVariants: { variant: "received" },
	},
);

function ConversationBubble({
	variant = "received",
	className,
	...props
}: React.ComponentProps<"div"> & VariantProps<typeof bubbleVariants>) {
	return (
		<div
			data-slot="conversation-bubble"
			data-variant={variant}
			data-align={variant === "sent" ? "end" : "start"}
			className={cn(bubbleVariants({ variant }), className)}
			{...props}
		/>
	);
}

function ConversationContent({ className, render, ...props }: useRender.ComponentProps<"div">) {
	return useRender({
		defaultTagName: "div",
		props: mergeProps<"div">(
			{
				className: cn(
					"w-fit max-w-full min-w-0 rounded-2xl bg-surface px-4 py-2 text-heading font-normal text-pretty wrap-break-word text-ink [unicode-bidi:plaintext] group-data-[align=end]/bubble:self-end group-data-[variant=sent]/bubble:bg-sent group-data-[variant=sent]/bubble:text-on-sent group-data-[variant=sent]/bubble:selection:bg-on-sent group-data-[variant=sent]/bubble:selection:text-sent",
					className,
				),
			},
			props,
		),
		render,
		state: { slot: "conversation-content" },
	});
}

export { Conversation, ConversationBubble, ConversationContent };
