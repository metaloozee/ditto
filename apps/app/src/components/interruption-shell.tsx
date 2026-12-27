import { Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ReactNode } from "react";

import { Actions, Morph, Step } from "#/components/site-request.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { ConversationBubble } from "#/components/ui/conversation.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";

export function InterruptionShell({
	pair,
	cause,
	carriedOnWith,
	head,
	actions,
	children,
}: {
	pair: string;
	cause: string;
	carriedOnWith?: string;
	head: ReactNode;
	actions: ReactNode;
	children?: ReactNode;
}) {
	const narrow = useIsMobile();
	return (
		<ConversationBubble className="w-full max-w-md">
			<Card className="w-full" role="group" aria-label={pair}>
				<CardPanel className="gap-0 py-0">
					<Morph id={carriedOnWith ? "settled" : cause}>
						{carriedOnWith ? (
							<div className="flex items-center gap-3 p-4" role="status">
								<HugeiconsIcon icon={Tick02Icon} aria-hidden className="size-4 shrink-0" />
								<p className="min-w-0 text-pretty">
									Carried on with <span className="font-medium">{carriedOnWith}</span>
								</p>
							</div>
						) : (
							<Step head={head} actions={<Actions narrow={narrow}>{actions}</Actions>}>
								{children}
							</Step>
						)}
					</Morph>
				</CardPanel>
			</Card>
		</ConversationBubble>
	);
}
