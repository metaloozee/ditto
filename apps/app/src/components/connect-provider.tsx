import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { FieldNote } from "#/components/field-note.tsx";
import { shake } from "#/components/form.tsx";
import { TaskSheet } from "#/components/model-access.tsx";
import { ModelChecklist, type ModelListing } from "#/components/model-checklist.tsx";
import { ProviderTile } from "#/components/provider-mark.tsx";
import { Morph } from "#/components/site-request.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Label } from "#/components/ui/label.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";
import {
	type ConnectedModel,
	type ConnectFailure,
	connectFailure,
	type ConnectField,
	type KeyAnswer,
	type NewConnection,
	PROVIDER_KINDS,
	type ProviderAccess,
	type ProviderKind,
	providerName,
	PROVIDERS,
} from "#/lib/model-connections.ts";

export type Unsent = "unsent";

export type FieldErrors = Partial<Record<ConnectField, string>>;

export const MISSING = {
	key: "Paste your API key.",
	model: "Choose a model.",
};

export const failedAs = (
	failure: ConnectFailure,
	name: string,
	addressShown: boolean,
): FieldErrors => {
	const { field, text } = connectFailure(failure, name, { addressShown });
	return { [field]: text };
};

export function focusInvalid(form: HTMLElement | null) {
	const invalid = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
	if (!invalid) return;
	shake(invalid.closest('[data-field="model"]') ?? invalid);
	invalid.focus();
}

export function AddressField({
	value,
	onChange,
	error,
	children,
}: {
	value: string;
	onChange: (url: string) => void;
	error?: string;
	children?: React.ReactNode;
}) {
	const id = useId();
	return (
		<div className="flex flex-col gap-2">
			<Label htmlFor={id}>Address</Label>
			<Input
				id={id}
				type="url"
				inputMode="url"
				autoCapitalize="none"
				autoCorrect="off"
				autoComplete="off"
				spellCheck={false}
				enterKeyHint="next"
				placeholder="https://api.example.com/v1"
				value={value}
				onChange={(event) => onChange(event.target.value)}
				aria-invalid={error ? true : undefined}
				aria-describedby={`${id}-note`}
				className="font-mono max-md:h-10"
			/>
			<FieldNote id={`${id}-note`} error={error}>
				{children}
			</FieldNote>
		</div>
	);
}

export function KeyField({
	label = "API key",
	value,
	onChange,
	error,
	children,
}: {
	label?: string;
	value: string;
	onChange: (key: string) => void;
	error?: string;
	children: React.ReactNode;
}) {
	const id = useId();
	return (
		<div className="flex flex-col gap-2">
			<Label htmlFor={id}>{label}</Label>
			<Input
				id={id}
				type="password"
				autoComplete="off"
				autoCapitalize="none"
				autoCorrect="off"
				spellCheck={false}
				enterKeyHint="next"
				value={value}
				onChange={(event) => onChange(event.target.value)}
				aria-invalid={error ? true : undefined}
				aria-describedby={`${id}-note`}
				className="font-mono max-md:h-10"
			/>
			<FieldNote id={`${id}-note`} error={error}>
				{children}
			</FieldNote>
		</div>
	);
}

interface Draft {
	url: string;
	key: string;
	models: readonly ConnectedModel[];
	listed: ModelListing;
	accepted: boolean;
}

const EMPTY: Draft = { url: "", key: "", models: [], listed: "none", accepted: false };

export interface ConnectStart extends Partial<Draft> {
	step: "provider" | "key" | "model";
	kind?: ProviderKind;
	failure?: ConnectFailure;
}

export interface ConnectProviderProps {
	kinds?: readonly ProviderKind[];
	onCheckKey: (access: ProviderAccess) => Promise<ConnectFailure | Unsent | KeyAnswer>;
	onConnect: (asked: NewConnection) => Promise<ConnectFailure | Unsent | void>;
}

export function ConnectProviderSheet({
	open,
	onOpenChange,
	finalFocus,
	start = { step: "provider" },
	kinds = PROVIDER_KINDS,
	onCheckKey,
	onConnect,
}: ConnectProviderProps & {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	finalFocus?: () => HTMLElement | true;
	start?: ConnectStart;
}) {
	const { step: firstStep, kind: firstKind = "openai", failure, ...typed } = start;
	const narrow = useIsMobile();
	const body = useRef<HTMLDivElement>(null);
	const [step, setStep] = useState(firstStep);
	const [kind, setKind] = useState(firstKind);
	const [drafts, setDrafts] = useState<Partial<Record<ProviderKind, Draft>>>({
		[firstKind]: { ...EMPTY, ...typed },
	});
	const draft = drafts[kind] ?? EMPTY;
	const name = providerName(kind, draft.url);
	const [errors, setErrors] = useState<FieldErrors>(() =>
		failure ? failedAs(failure, name, kind === "custom") : {},
	);
	const [pending, setPending] = useState(false);

	const edit = (change: Partial<Draft>, field: ConnectField) => {
		setDrafts((now) => ({ ...now, [kind]: { ...EMPTY, ...now[kind], ...change } }));
		setErrors((now) => ({ ...now, [field]: undefined }));
	};
	const go = (next: ConnectStart["step"], provider = kind) => {
		flushSync(() => {
			setKind(provider);
			setStep(next);
			setErrors({});
		});
		const typing = next === "key" || (next === "model" && !narrow);
		const target = next === "provider" ? `[data-kind="${provider}"]` : typing && "input";
		(target ? body.current?.querySelector<HTMLElement>(target) : body.current)?.focus();
	};
	const refuse = (found: FieldErrors) => {
		flushSync(() => {
			setErrors(found);
			if (found.url || found.key) setStep("key");
		});
		focusInvalid(body.current);
	};
	const attempt = async <T,>(ask: () => Promise<T>) => {
		setPending(true);
		try {
			return await ask();
		} finally {
			setPending(false);
		}
	};
	const forward = async () => {
		const access = { kind, url: draft.url.trim(), key: draft.key.trim() };
		if (step === "key") {
			const missing: FieldErrors = {
				...(kind === "custom" && !access.url && failedAs("AddressRefused", name, true)),
				...(!access.key && { key: MISSING.key }),
			};
			if (Object.keys(missing).length > 0) return refuse(missing);
			const answer = await attempt(() => onCheckKey(access));
			if (answer === "unsent") return;
			if (typeof answer === "string") return refuse(failedAs(answer, name, kind === "custom"));
			edit(answer, "key");
			return go("model");
		}
		if (draft.models.length === 0) return refuse({ model: MISSING.model });
		const refused = await attempt(() => onConnect({ ...access, models: draft.models }));
		if (refused === "unsent") return;
		if (refused) return refuse(failedAs(refused, name, kind === "custom"));
		onOpenChange(false);
	};

	const titles = {
		provider: "Choose a provider",
		key: kind === "custom" ? "Connect another provider" : `Connect ${name}`,
		model: "Choose what your bots can use",
	};
	const descriptions = {
		provider: "You use your own key, and the provider bills you.",
		key: undefined,
		model: draft.accepted ? `${name} accepted your key.` : undefined,
	};
	return (
		<TaskSheet
			open={open}
			onOpenChange={(next) => (next || !pending) && onOpenChange(next)}
			finalFocus={finalFocus}
			title={titles[step]}
			description={descriptions[step]}
			actions={
				step !== "provider" && (
					<>
						<Button loading={pending} onClick={() => void forward()}>
							{step === "key" ? "Continue" : "Connect"}
						</Button>
						<Button
							variant="ghost"
							disabled={pending}
							onClick={() => go(step === "model" ? "key" : "provider")}
						>
							Back
						</Button>
					</>
				)
			}
		>
			<div
				ref={body}
				role="group"
				aria-label={titles[step]}
				tabIndex={-1}
				className="-mx-2 -my-1 outline-none"
			>
				<Morph id={step}>
					<div className="px-2 py-1">
						{step === "provider" && (
							<ul className="-mx-2 flex flex-col">
								{kinds.map((each) => (
									<li key={each}>
										<button
											type="button"
											data-kind={each}
											onClick={() => go("key", each)}
											className="flex w-full cursor-pointer touch-manipulation items-center gap-3 rounded-lg p-2 text-start transition-[background-color,scale] duration-150 ease-out outline-none select-none hover:bg-ink/6 focus-visible:ring-3 focus-visible:ring-accent/50 focus-visible:ring-inset active:scale-[0.98] active:bg-ink/6"
										>
											<ProviderTile source={each} />
											<span className="flex min-w-0 flex-1 flex-col">
												<span className="font-medium">{PROVIDERS[each].name}</span>
												<span className="text-caption text-pretty text-ink/70">
													{PROVIDERS[each].line}
												</span>
											</span>
											<HugeiconsIcon
												icon={ArrowRight01Icon}
												aria-hidden
												className="size-4 shrink-0 text-ink/70 rtl:-scale-x-100"
											/>
										</button>
									</li>
								))}
							</ul>
						)}
						{step === "key" && (
							<form
								noValidate
								className="flex flex-col gap-4"
								onSubmit={(event) => {
									event.preventDefault();
									if (!pending) void forward();
								}}
							>
								{kind === "custom" && (
									<AddressField
										value={draft.url}
										onChange={(url) => edit({ url }, "url")}
										error={errors.url}
									>
										The base URL from the provider’s API docs. It usually ends in /v1.
									</AddressField>
								)}
								<KeyField
									value={draft.key}
									onChange={(key) => edit({ key }, "key")}
									error={errors.key}
								>
									Ditto keeps it encrypted and only sends it to this provider.
								</KeyField>
								<button type="submit" hidden />
							</form>
						)}
						{step === "model" && (
							<ModelChecklist
								value={draft.models}
								onChange={(models) => edit({ models }, "model")}
								listed={draft.listed}
								error={errors.model}
							/>
						)}
					</div>
				</Morph>
			</div>
		</TaskSheet>
	);
}
