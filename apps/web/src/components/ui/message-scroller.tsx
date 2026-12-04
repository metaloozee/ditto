import { ScrollArea } from "@base-ui/react/scroll-area";
// Adapted from shadcn's message-scroller (ui.shadcn.com/docs/components/base/message-scroller)
// onto Ditto's tokens, with Base UI's overlay scrollbar in place of the native one.
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { MessageScroller as MessageScrollerPrimitive } from "@shadcn/react/message-scroller";
import { cn } from "cn";
import type * as React from "react";

import { Button } from "#/components/ui/button.tsx";

const MessageScrollerProvider = MessageScrollerPrimitive.Provider;

/**
 * Fills its parent. The scrollbar floats over the content, above anything the parent layers
 * on top (a progressive blur), and shows only while the reader hovers or scrolls.
 */
function MessageScroller({
	className,
	children,
	...props
}: React.ComponentProps<typeof MessageScrollerPrimitive.Root>) {
	return (
		<MessageScrollerPrimitive.Root
			data-slot="message-scroller"
			className={cn("relative flex size-full min-h-0 flex-col", className)}
			{...props}
		>
			<ScrollArea.Root className="relative flex min-h-0 flex-1 flex-col">
				{children}
				<ScrollArea.Scrollbar className="absolute inset-y-1 end-1 z-20 flex w-1 justify-center opacity-0 transition-opacity duration-300 ease-out data-hovering:opacity-100 data-hovering:duration-150 data-scrolling:opacity-100 data-scrolling:duration-0">
					<ScrollArea.Thumb className="w-full rounded-full bg-muted-foreground/25" />
				</ScrollArea.Scrollbar>
			</ScrollArea.Root>
		</MessageScrollerPrimitive.Root>
	);
}

/** `preserveScrollOnPrepend` keeps the reader's place when earlier messages load above them. */
function MessageScrollerViewport({
	className,
	preserveScrollOnPrepend,
	...props
}: React.ComponentProps<typeof ScrollArea.Viewport> & { preserveScrollOnPrepend?: boolean }) {
	return (
		<ScrollArea.Viewport
			data-slot="message-scroller-viewport"
			className={cn(
				"min-h-0 flex-1 overscroll-contain outline-none data-pending-scroll:invisible",
				className,
			)}
			render={(viewport) => (
				<MessageScrollerPrimitive.Viewport
					{...viewport}
					preserveScrollOnPrepend={preserveScrollOnPrepend}
				/>
			)}
			{...props}
		/>
	);
}

/**
 * Its block padding is where an anchored message comes to rest: a sent message rises to the
 * top padding, and a spacer holds the rest of the view clear for the reply.
 */
function MessageScrollerContent({
	className,
	...props
}: React.ComponentProps<typeof MessageScrollerPrimitive.Content>) {
	return (
		<MessageScrollerPrimitive.Content
			data-slot="message-scroller-content"
			className={cn("flex h-max min-h-full flex-col gap-4", className)}
			{...props}
		/>
	);
}

/** One turn. Mark the owner's turns `scrollAnchor`, so each one they send rises to the top. */
function MessageScrollerItem({
	className,
	...props
}: React.ComponentProps<typeof MessageScrollerPrimitive.Item>) {
	return (
		<MessageScrollerPrimitive.Item
			data-slot="message-scroller-item"
			className={cn("min-w-0 shrink-0", className)}
			{...props}
		/>
	);
}

/** Shown only while there's more in its direction. The caller positions it. */
function MessageScrollerButton({
	direction = "end",
	className,
	children,
	...props
}: React.ComponentProps<typeof MessageScrollerPrimitive.Button>) {
	return (
		<MessageScrollerPrimitive.Button
			data-slot="message-scroller-button"
			direction={direction}
			className={cn(
				"rounded-full shadow-md ring-1 ring-foreground/10 transition-[opacity,translate,scale] duration-200 ease-(--ease-out-strong) data-[active=false]:pointer-events-none data-[active=false]:scale-95 data-[active=false]:opacity-0 data-[active=false]:duration-150 data-[direction=end]:data-[active=false]:translate-y-1 data-[direction=start]:data-[active=false]:-translate-y-1 data-[direction=start]:[&_svg]:rotate-180",
				className,
			)}
			render={<Button variant="secondary" size="icon" />}
			{...props}
		>
			{children ?? (
				<>
					<HugeiconsIcon icon={ArrowDown01Icon} />
					<span className="sr-only">
						{direction === "end" ? "Scroll to latest" : "Scroll to start"}
					</span>
				</>
			)}
		</MessageScrollerPrimitive.Button>
	);
}

export {
	MessageScroller,
	MessageScrollerButton,
	MessageScrollerContent,
	MessageScrollerItem,
	MessageScrollerProvider,
	MessageScrollerViewport,
};
