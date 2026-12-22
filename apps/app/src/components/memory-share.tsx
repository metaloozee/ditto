import { SquareLock02Icon, Tick02Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { Ring } from "loading-dev";

import { Morph } from "#/components/site-request.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { ConversationBubble } from "#/components/ui/conversation.tsx";

/**
 * Under a reply that saved something privately: what was kept, whose it is, a way to see it.
 * One quiet caption line, like the rows in the memory sheet.
 */
export function MemoryReceipt({ name, onView }: { name: string; onView: () => void }) {
	return (
		// Inline flow, not flex, so a wrapped line keeps the lock, the words and View together.
		<p className="ps-1 text-caption text-pretty wrap-break-word text-muted-foreground">
			<HugeiconsIcon icon={SquareLock02Icon} className="me-1.5 inline size-3.5 align-[-0.15em]" />
			Saved to {name}’s memory · only {name} uses it{" "}
			<Button
				variant="link"
				size="xs"
				className="ms-0.5 h-auto px-0 align-baseline"
				onClick={onView}
			>
				View
			</Button>
		</p>
	);
}

/**
 * Under a reply that followed a shared preference: what the reply did about it, that it came
 * from the shared profile, and a way to see it there. One quiet caption line, like the receipt.
 */
export function ProfileCaption({ how, onView }: { how: string; onView: () => void }) {
	return (
		<p className="ps-1 text-caption text-pretty wrap-break-word text-muted-foreground">
			<HugeiconsIcon icon={UserGroupIcon} className="me-1.5 inline size-3.5 align-[-0.15em]" />
			{how}, from your shared profile{" "}
			<Button
				variant="link"
				size="xs"
				className="ms-0.5 h-auto px-0 align-baseline"
				onClick={onView}
			>
				View
			</Button>
		</p>
	);
}

export type ShareState = "pending" | "shared" | "undone";

/**
 * Posted by the specialist when the owner asks for a preference to apply to everyone. It names
 * the shared profile, says that Ditto is the one changing it, and settles with View and Undo.
 * Same anatomy as the interruption card: a head, the preference, a line on what it does.
 */
export function ShareCard({
	state,
	preference,
	from,
	onView,
	onUndo,
	onShareAgain,
}: {
	state: ShareState;
	preference: string;
	/** The bot that passed it on. */
	from: string;
	/** Opens Ditto's memory, where the shared profile lives. */
	onView: () => void;
	onUndo: () => void;
	onShareAgain: () => void;
}) {
	return (
		<ConversationBubble className="w-full max-w-md">
			<Card className="w-full" role="group" aria-label="Shared profile">
				<CardPanel className="gap-0 px-4 py-0">
					<Morph id={state}>
						<div className="flex flex-col gap-3 py-4">
							<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
								<span className="flex items-center gap-2 font-medium whitespace-nowrap">
									<HugeiconsIcon icon={UserGroupIcon} className="size-4 text-muted-foreground" />
									Shared profile
								</span>
								<span
									role="status"
									className="flex items-center gap-1.5 text-caption whitespace-nowrap text-muted-foreground"
								>
									{state === "pending" ? (
										<>
											<Ring size={12} color="currentColor" />
											Ditto is adding it
										</>
									) : state === "shared" ? (
										<>
											<HugeiconsIcon icon={Tick02Icon} className="size-3.5 text-success" />
											Added by Ditto
										</>
									) : (
										"Not shared"
									)}
								</span>
							</div>
							<p
								dir="auto"
								className={cn(
									"text-pretty wrap-break-word",
									state === "undone" && "text-muted-foreground",
								)}
							>
								{preference}
							</p>
							<p className="text-caption text-pretty wrap-break-word text-muted-foreground">
								{state === "pending"
									? `${from} passed this to Ditto, who keeps the preferences every bot shares.`
									: state === "shared"
										? `Every bot uses this from its next message. It moved out of ${from}’s own memory.`
										: `Taken back out. ${from} still keeps it for itself.`}
							</p>
							{state !== "pending" && (
								<div className="flex flex-wrap gap-2">
									{state === "shared" ? (
										<>
											<Button variant="outline" size="sm" onClick={onView}>
												View in Ditto’s memory
											</Button>
											<Button variant="ghost" size="sm" onClick={onUndo}>
												Undo
											</Button>
										</>
									) : (
										<Button variant="outline" size="sm" onClick={onShareAgain}>
											Share again
										</Button>
									)}
								</div>
							)}
						</div>
					</Morph>
				</CardPanel>
			</Card>
		</ConversationBubble>
	);
}
