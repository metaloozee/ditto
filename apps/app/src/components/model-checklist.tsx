import { Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useState } from "react";

import { FieldNote } from "#/components/field-note.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import { Label } from "#/components/ui/label.tsx";
import { cn } from "#/lib/cn.ts";
import {
	type ConnectedModel,
	LARGEST_CONTEXT_WINDOW,
	readTokens,
	SMALLEST_CONTEXT_WINDOW,
	SUGGESTED_CONTEXT_WINDOW,
} from "#/lib/model-connections.ts";

const grouped = (tokens: number) => tokens.toLocaleString("en-US");

function ContextWindow({
	model,
	onChange,
}: {
	model: ConnectedModel;
	onChange: (contextWindow: number) => void;
}) {
	const [text, setText] = useState(grouped(model.contextWindow));
	return (
		<input
			inputMode="numeric"
			autoComplete="off"
			enterKeyHint="done"
			aria-label={`Context window of ${model.id}, in tokens`}
			value={text}
			onChange={(event) => {
				setText(event.target.value);
				const tokens = readTokens(event.target.value);
				if (tokens && isUsableWindow(tokens)) onChange(tokens);
			}}
			onBlur={() => setText(grouped(model.contextWindow))}
			className="h-8 w-24 shrink-0 rounded-sm bg-ink/6 px-2 text-end text-heading font-normal tabular-nums outline-none hover:bg-ink/12 focus-visible:ring-3 focus-visible:ring-accent/50 max-md:h-10 md:text-body"
		/>
	);
}

const isUsableWindow = (tokens: number | undefined) =>
	tokens !== undefined && tokens >= SMALLEST_CONTEXT_WINDOW && tokens <= LARGEST_CONTEXT_WINDOW;

export type ModelListing = readonly string[] | "loading" | "none";

const HINTS = {
	loading: "Asking the provider which models it has…",
	none: "This provider doesn’t list its models. Type the ID it uses.",
};

export function ModelChecklist({
	value,
	onChange,
	listed,
	error,
}: {
	value: readonly ConnectedModel[];
	onChange: (models: ConnectedModel[]) => void;
	listed: ModelListing;
	error?: string;
}) {
	const id = useId();
	const [query, setQuery] = useState("");
	const [pinned, setPinned] = useState(() => value.map((each) => each.id));
	const offered = typeof listed === "string" ? [] : listed;
	const sought = query.trim();
	const all = [...new Set([...pinned, ...offered])];
	const shown = all.filter((each) => each.toLowerCase().includes(sought.toLowerCase()));
	const isNew = sought !== "" && !all.includes(sought);
	const chosen = (model: string) => value.find((each) => each.id === model);
	const choose = (model: string) => {
		if (!chosen(model))
			onChange([...value, { id: model, contextWindow: SUGGESTED_CONTEXT_WINDOW }]);
	};
	const chooseSought = (model: string) => {
		if (!all.includes(model)) setPinned((now) => [model, ...now]);
		choose(model);
		setQuery("");
	};
	const first = value[0]?.id;
	return (
		<div
			role="group"
			aria-labelledby={`${id}-label`}
			aria-describedby={`${id}-note`}
			className="flex flex-col gap-2"
		>
			<div className="flex items-baseline justify-between gap-2">
				<Label id={`${id}-label`} htmlFor={id}>
					Models
				</Label>
				<span aria-live="polite" className="text-caption text-ink/70 tabular-nums">
					{value.length > 0 && `${value.length} chosen`}
				</span>
			</div>
			<div
				data-field="model"
				className={cn(
					"flex flex-col overflow-hidden rounded-xl field transition-colors has-[[type=search]:focus-visible]:border-accent has-[[type=search]:focus-visible]:ring-3 has-[[type=search]:focus-visible]:ring-accent/50",
					error &&
						"border-danger has-[[type=search]:focus-visible]:border-danger has-[[type=search]:focus-visible]:ring-danger/50",
				)}
			>
				<label className="flex h-10 shrink-0 items-center gap-2 px-3 text-ink/70 focus-within:text-ink max-md:h-11">
					<HugeiconsIcon icon={Search01Icon} aria-hidden className="size-4 shrink-0" />
					<input
						id={id}
						type="search"
						autoComplete="off"
						autoCapitalize="none"
						autoCorrect="off"
						spellCheck={false}
						enterKeyHint="done"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						onKeyDown={(event) => {
							if (event.key !== "Enter" || !sought) return;
							event.preventDefault();
							chooseSought(all.includes(sought) ? sought : (shown[0] ?? sought));
						}}
						placeholder={offered.length > 0 ? "Search, or type an ID" : "Type a model ID"}
						aria-invalid={error ? true : undefined}
						aria-describedby={`${id}-note`}
						className="min-w-0 flex-1 bg-transparent text-heading font-normal text-ink outline-none placeholder:text-ink/70 md:text-body [&::-webkit-search-cancel-button]:hidden"
					/>
				</label>
				{(shown.length > 0 || isNew) && (
					<div className="flex max-h-[min(15rem,30dvh)] flex-col overflow-y-auto overscroll-contain px-1 pb-1">
						{shown.length > 0 && (
							<ul className="flex flex-col">
								{shown.map((model) => {
									const picked = chosen(model);
									return (
										<li
											key={model}
											className="flex min-h-10 shrink-0 items-center gap-2 rounded-lg pe-1 transition-colors duration-150 hover:bg-ink/6 active:bg-ink/6 max-md:min-h-12"
										>
											<label className="flex min-w-0 flex-1 cursor-pointer touch-manipulation items-center gap-3 self-stretch py-2 ps-2 select-none">
												<Checkbox
													checked={picked !== undefined}
													onCheckedChange={(checked) =>
														checked
															? choose(model)
															: onChange(value.filter((each) => each.id !== model))
													}
												/>
												<span className="min-w-0 font-mono wrap-anywhere">{model}</span>
											</label>
											{picked && (
												<ContextWindow
													model={picked}
													onChange={(contextWindow) =>
														onChange(
															value.map((each) =>
																each.id === model ? { ...each, contextWindow } : each,
															),
														)
													}
												/>
											)}
										</li>
									);
								})}
							</ul>
						)}
						{isNew && (
							<Button
								type="button"
								variant="ghost"
								className="h-auto min-h-10 w-full justify-start px-2 text-start whitespace-normal wrap-anywhere max-md:min-h-12"
								onClick={() => chooseSought(sought)}
							>
								<span className="min-w-0">Use “{sought}”</span>
							</Button>
						)}
					</div>
				)}
			</div>
			<FieldNote id={`${id}-note`} error={error}>
				{value.length > 1
					? `Ditto tries ${first} before saving. The others are tried when a bot first uses them.`
					: typeof listed === "string"
						? HINTS[listed]
						: "The number is the context window, in tokens."}
			</FieldNote>
		</div>
	);
}
