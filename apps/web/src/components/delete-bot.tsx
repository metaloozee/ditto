// Deleting a specialist (#128): what goes, what stays and whose work stops, then the wait, inside
// one dialog. The caller deletes, and takes the owner to Ditto's conversation.
import { Alert02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRef, useState } from "react";

import { TaskSheet } from "#/components/model-access.tsx";
import { Button } from "#/components/ui/button.tsx";
import { listNames } from "#/components/workspace.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";

/** An unfinished task the bot has a part in. Deleting the bot cancels all of it. */
export interface BotWork {
	id: string;
	title: string;
	/** What other bots are doing in it, which stops too. */
	others: readonly { bot: string; title: string }[];
}

const COPIES =
	"Cloudflare can keep recoverable copies for up to 30 days. Your model provider may keep what was sent to it.";

function stays(name: string, files: number): string {
	const rest =
		"finished tasks, messages in group threads and anything it added to your shared profile";
	if (files === 0) return `${name}’s ${rest} stay.`;
	return files === 1
		? `${name}’s published file, ${rest} stay.`
		: `${name}’s ${files} published files, ${rest} stay.`;
}

/** “Also stops Researcher’s “Check every price” and Analyst’s “Count the seats”.” */
const alsoStops = (others: BotWork["others"]) =>
	`Also stops ${listNames(others.map(({ bot, title }) => `${bot}’s “${title}”`))}.`;

function Work({ of }: { of: readonly BotWork[] }) {
	return (
		<ul className="flex flex-col gap-2">
			{of.map(({ id, title, others }) => (
				<li key={id} className="flex flex-col">
					<span className="text-pretty wrap-anywhere">{title}</span>
					{others.length > 0 && (
						<span className="text-caption text-pretty wrap-anywhere text-muted-foreground">
							{alsoStops(others)}
						</span>
					)}
				</li>
			))}
		</ul>
	);
}

export function DeleteBot({
	name,
	files,
	work,
	refused,
	open,
	onOpenChange,
	onDelete,
	onOpenWork,
}: {
	name: string;
	/** How many files it published; they stay. */
	files: number;
	work: readonly BotWork[];
	/** Why the bot can't be deleted yet, a line each, and the bot whose conversation shows it. */
	refused?: { why: readonly string[]; in: string };
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** Resolves to whether the bot is gone. */
	onDelete: () => Promise<boolean>;
	/** Leads to the work that has to finish first. */
	onOpenWork: () => void;
}) {
	const narrow = useIsMobile();
	const [state, setState] = useState<"asking" | "deleting" | "failed">("asking");
	const keep = useRef<HTMLButtonElement>(null);
	const busy = state === "deleting";
	const change = (next: boolean) => {
		if (busy) return;
		setState("asking");
		onOpenChange(next);
	};
	const confirm = async () => {
		// A loading button still takes Enter.
		if (busy) return;
		setState("deleting");
		const gone = await onDelete().catch(() => false);
		setState(gone ? "asking" : "failed");
	};

	if (refused) {
		const go = (
			<Button key="go" variant="outline" onClick={onOpenWork}>
				Open {refused.in}’s conversation
			</Button>
		);
		const close = (
			<Button key="close" variant="ghost" className="md:ms-auto" onClick={() => change(false)}>
				Close
			</Button>
		);
		return (
			<TaskSheet
				open={open}
				onOpenChange={change}
				title={`${name} still has work`}
				description={`You can delete ${name} once this is finished or cancelled.`}
				actions={narrow ? [go, close] : [close, go]}
			>
				<ul className="flex flex-col gap-2 rounded-lg bg-muted p-3">
					{refused.why.map((line) => (
						<li key={line} className="text-pretty wrap-anywhere">
							{line}
						</li>
					))}
				</ul>
			</TaskSheet>
		);
	}
	const remove = (
		<Button key="delete" variant="destructive" loading={busy} onClick={() => void confirm()}>
			Delete {name}
		</Button>
	);
	const stay = (
		<Button
			key="keep"
			ref={keep}
			variant="ghost"
			className="md:ms-auto"
			disabled={busy}
			onClick={() => change(false)}
		>
			Keep {name}
		</Button>
	);
	return (
		<TaskSheet
			open={open}
			onOpenChange={change}
			title={`Delete ${name}?`}
			description={`Its conversation, memory and settings will be deleted, and so will its working folder, with any files it hasn’t published. You can’t undo this.`}
			// Enter right after opening must never delete.
			initialFocus={() => keep.current ?? true}
			actions={narrow ? [remove, stay] : [stay, remove]}
		>
			<div className="flex flex-col gap-4">
				{work.length > 0 && (
					<section className="flex flex-col gap-2 rounded-lg bg-muted p-3">
						<h3 className="text-body font-medium">
							{work.length === 1
								? "1 unfinished task will be cancelled"
								: `${work.length} unfinished tasks will be cancelled`}
						</h3>
						<Work of={work} />
					</section>
				)}
				<p className="text-pretty">{stays(name, files)}</p>
				<p className="text-caption text-pretty text-muted-foreground">{COPIES}</p>
				{state === "failed" && (
					<p role="alert" className="flex gap-2 text-pretty text-destructive">
						<HugeiconsIcon icon={Alert02Icon} aria-hidden className="mt-0.5 size-4 shrink-0" />
						{name} wasn’t deleted, and nothing changed. Try again.
					</p>
				)}
			</div>
		</TaskSheet>
	);
}
