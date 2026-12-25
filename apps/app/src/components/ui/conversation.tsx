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
				received: "sm:max-w-[80%] max-w-full",
				sent: "max-w-[80%] *:data-[slot=conversation-content]:rounded-2xl *:data-[slot=conversation-content]:rounded-ee-md *:data-[slot=conversation-content]:bg-surface *:data-[slot=conversation-content]:px-4 *:data-[slot=conversation-content]:py-2",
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
					"w-fit max-w-full min-w-0 py-1 text-pretty wrap-break-word text-ink [unicode-bidi:plaintext] group-data-[align=end]/bubble:self-end",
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
