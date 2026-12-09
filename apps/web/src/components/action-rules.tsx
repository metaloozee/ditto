import { Add01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { useId, useRef, useState } from "react";

import { shake } from "#/components/auth.tsx";
import { TaskSheet } from "#/components/model-access.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Label } from "#/components/ui/label.tsx";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "#/components/ui/select.tsx";
import type { ActionRule } from "#/workspace-rpc.ts";

type Effect = ActionRule["effect"];

/** Each effect's name, in the order ADR-0015 applies them. */
const EFFECTS: [Effect, string][] = [
	["deny", "Never allow"],
	["ask", "Ask first"],
	["allow", "Allow"],
];

/** The rule Ditto ships with, so every fill asks until the owner removes it. */
const BUILT_IN = "rule-fills-ask-first";

/** What a rule covers, as the owner would say it. */
function coverOf({ kind, pattern }: Pick<ActionRule, "kind" | "pattern">): string {
	if (kind === "shell") return pattern;
	return pattern === "*"
		? "Fill any saved login"
		: `Fill the saved login for ${new URL(pattern).host}`;
}

const addedOn = (at: string) =>
	`Added ${new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;

/**
 * Settings: the owner's action rules (ADR-0015), grouped by what they do, in the order they
 * apply. A rule decides before the reviewer; anything no rule covers goes to the reviewer, which
 * asks the owner when it's unsure.
 */
export function ActionRulesSection({
	rules,
	onAdd,
	onRemove,
	initialAdding = false,
}: {
	/** Null when they couldn't be read. */
	rules: readonly ActionRule[] | null;
	/** Answers why the rule wasn't added, or nothing once it was. */
	onAdd: (rule: Pick<ActionRule, "effect" | "kind" | "pattern">) => Promise<string | void>;
	onRemove: (id: string) => void;
	/** For `/design`: open on the add dialog. */
	initialAdding?: boolean;
}) {
	const id = useId();
	const [adding, setAdding] = useState(initialAdding);
	const [removing, setRemoving] = useState<ActionRule>();
	return (
		<section aria-labelledby={`${id}-heading`} className="flex flex-col gap-4">
			<div className="flex flex-col gap-1">
				<h2 id={`${id}-heading`}>Action rules</h2>
				<p className="text-pretty text-muted-foreground">
					Rules decide before Ditto’s reviewer. Anything they don’t cover, the reviewer lets through
					or asks you about.
				</p>
			</div>
			{rules === null && (
				<Card>
					<CardPanel className="px-4 py-3 text-caption text-muted-foreground">
						Your rules couldn’t be loaded.
					</CardPanel>
				</Card>
			)}
			{EFFECTS.map(([effect, name]) => {
				const grouped = (rules ?? []).filter((rule) => rule.effect === effect);
				if (grouped.length === 0) return null;
				return (
					<div
						key={effect}
						role="group"
						aria-labelledby={`${id}-${effect}`}
						className="flex flex-col gap-2"
					>
						<h3 id={`${id}-${effect}`} className="text-caption font-medium text-muted-foreground">
							{name}
						</h3>
						<Card>
							{grouped.map((rule) => (
								<CardPanel
									key={rule.id}
									className="flex-row flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
								>
									<div className="flex min-w-0 flex-1 basis-40 flex-col">
										<span
											className={cn(
												"wrap-break-word",
												rule.kind === "shell" ? "font-mono text-sm" : "font-medium",
											)}
										>
											{coverOf(rule)}
										</span>
										<span className="text-caption text-muted-foreground tabular-nums">
											{rule.id === BUILT_IN ? "Built in" : addedOn(rule.createdAt)}
										</span>
									</div>
									<Button size="sm" variant="outline" onClick={() => setRemoving(rule)}>
										Remove<span className="sr-only"> the rule {coverOf(rule)}</span>
									</Button>
								</CardPanel>
							))}
						</Card>
					</div>
				);
			})}
			<Card>
				<CardPanel className="gap-0 py-0">
					<button
						type="button"
						onClick={() => setAdding(true)}
						className="flex w-full cursor-pointer touch-manipulation items-center gap-3 px-4 py-3 text-start transition-[background-color] duration-150 ease-out outline-none select-none focus-visible:bg-accent [@media(hover:hover)_and_(pointer:fine)]:hover:bg-accent"
					>
						<span
							aria-hidden
							className="grid size-8 shrink-0 place-items-center rounded-lg border border-dashed border-panel-border text-muted-foreground"
						>
							<HugeiconsIcon icon={Add01Icon} />
						</span>
						<span className="font-medium">Add a rule</span>
					</button>
				</CardPanel>
			</Card>
			<TaskSheet
				open={adding}
				onOpenChange={setAdding}
				title="Add a rule"
				description="For a bot’s shell commands. A rule matches the whole command."
			>
				<AddRuleForm
					onCancel={() => setAdding(false)}
					onAdd={async (rule) => {
						const refused = await onAdd(rule);
						if (!refused) setAdding(false);
						return refused;
					}}
				/>
			</TaskSheet>
			<TaskSheet
				open={removing !== undefined}
				onOpenChange={(open) => !open && setRemoving(undefined)}
				title="Remove this rule?"
				description={
					removing ? (
						<>
							<span className={cn(removing.kind === "shell" && "font-mono")}>
								{coverOf(removing)}
							</span>{" "}
							goes back to Ditto’s reviewer, which lets it through or asks you.
						</>
					) : undefined
				}
				actions={
					<>
						<Button
							variant="destructive"
							onClick={() => {
								if (removing) onRemove(removing.id);
								setRemoving(undefined);
							}}
						>
							Remove
						</Button>
						<Button variant="ghost" onClick={() => setRemoving(undefined)}>
							Cancel
						</Button>
					</>
				}
			/>
		</section>
	);
}

function AddRuleForm({
	onCancel,
	onAdd,
}: {
	onCancel: () => void;
	onAdd: (rule: Pick<ActionRule, "effect" | "kind" | "pattern">) => Promise<string | void>;
}) {
	const id = useId();
	const field = useRef<HTMLInputElement>(null);
	const [effect, setEffect] = useState<Effect>("deny");
	const [pattern, setPattern] = useState("");
	const [attempted, setAttempted] = useState(false);
	const [pending, setPending] = useState(false);
	/** Why the last rule sent wasn't added, until the form changes. */
	const [refused, setRefused] = useState<string>();
	const error = attempted && !pattern.trim() ? "Enter the command the rule is for." : refused;
	const refocus = () => {
		if (!field.current) return;
		shake(field.current);
		field.current.focus();
	};
	return (
		<form
			noValidate
			className="flex flex-col gap-4"
			onSubmit={async (event) => {
				event.preventDefault();
				setAttempted(true);
				if (!pattern.trim()) return refocus();
				setPending(true);
				try {
					const reason = await onAdd({ effect, kind: "shell", pattern: pattern.trim() });
					if (reason) {
						setRefused(reason);
						refocus();
					}
				} finally {
					setPending(false);
				}
			}}
		>
			<div className="flex flex-col gap-1.5">
				<Label id={`${id}-effect`}>What Ditto does</Label>
				<Select
					value={effect}
					onValueChange={(next) => {
						const found = EFFECTS.find(([each]) => each === next);
						if (found) setEffect(found[0]);
						setRefused(undefined);
					}}
				>
					<SelectTrigger className="w-full" aria-labelledby={`${id}-effect`}>
						<SelectValue>
							{(value: Effect) => EFFECTS.find(([each]) => each === value)?.[1]}
						</SelectValue>
					</SelectTrigger>
					<SelectContent
						alignItemWithTrigger={false}
						align="start"
						className="duration-200 ease-out-strong data-closed:duration-150"
					>
						<SelectGroup>
							{EFFECTS.map(([each, name]) => (
								<SelectItem key={each} value={each} className="h-8">
									{name}
								</SelectItem>
							))}
						</SelectGroup>
					</SelectContent>
				</Select>
			</div>
			<div className="flex flex-col gap-1.5">
				<Label htmlFor={`${id}-pattern`}>Command</Label>
				<Input
					ref={field}
					id={`${id}-pattern`}
					name="pattern"
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellCheck={false}
					placeholder="git push *"
					className="font-mono"
					value={pattern}
					onChange={(event) => {
						setPattern(event.target.value);
						setRefused(undefined);
					}}
					aria-invalid={error ? true : undefined}
					aria-describedby={`${id}-pattern-note`}
				/>
				<p
					id={`${id}-pattern-note`}
					className={cn(
						"text-caption text-pretty",
						error ? "text-destructive" : "text-muted-foreground",
					)}
				>
					{error ?? "* matches any text, so git push * covers every push."}
				</p>
			</div>
			<div className="mt-2 flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch max-sm:*:data-[slot=button]:h-10">
				<Button type="submit" loading={pending}>
					Add rule
				</Button>
				<Button type="button" variant="ghost" onClick={onCancel}>
					Cancel
				</Button>
			</div>
		</form>
	);
}
