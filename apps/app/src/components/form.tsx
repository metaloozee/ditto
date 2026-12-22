import { useForm, useStore, type AnyFieldApi } from "@tanstack/react-form";
import { useId, useRef, type ChangeEvent, type ComponentProps, type FormEvent } from "react";

import { Input } from "#/components/ui/input.tsx";
import { Label } from "#/components/ui/label.tsx";

export function Field({
	label,
	hint,
	error,
	...props
}: { label: string; hint?: string; error?: string } & ComponentProps<"input">) {
	const id = useId();
	const hintId = `${id}-hint`;
	const errorId = `${id}-error`;
	const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(" ");
	return (
		<div className="flex flex-col gap-2">
			<Label htmlFor={id}>{label}</Label>
			<Input
				id={id}
				aria-invalid={error ? true : undefined}
				aria-describedby={describedBy || undefined}
				{...props}
			/>
			{hint && (
				<p id={hintId} className="text-caption text-muted-foreground">
					{hint}
				</p>
			)}
			{error && (
				<p id={errorId} className="text-caption text-destructive">
					{error}
				</p>
			)}
		</div>
	);
}

export type Values = Record<string, string>;
export type Errors<T extends Values> = Partial<Record<keyof T & string, string>>;

const trimmed = <T extends Values>(value: T) =>
	Object.fromEntries(Object.entries(value).map(([k, v]) => [k, v.trim()])) as T;

const SHAKE = [0, -6, 5, -3, 2, 0].map((x) => ({ transform: `translateX(${x}px)` }));

export function shake(el: Element) {
	if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
	el.animate(SHAKE, { duration: 320, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
}

export function useCheckedForm<T extends Values>({
	defaultValues,
	check,
	onValid,
}: {
	defaultValues: T;
	check: (value: T) => Errors<T>;
	onValid: (value: T) => void;
}) {
	const ref = useRef<HTMLFormElement>(null);
	const validate = ({ value }: { value: T }) => {
		const fields = check(trimmed(value));
		return Object.keys(fields).length > 0 ? { fields } : undefined;
	};
	const form = useForm({
		defaultValues,
		validators: { onChange: validate, onSubmit: validate },
		onSubmit: ({ value }) => onValid(trimmed(value)),
		onSubmitInvalid: ({ value }) => {
			const fields = Object.keys(check(trimmed(value)))
				.map((name) => ref.current?.elements.namedItem(name))
				.filter((el) => el instanceof HTMLElement);
			fields.forEach(shake);
			fields[0]?.focus();
		},
	});
	const attempted = useStore(form.store, (state) => state.submissionAttempts > 0);
	const bind = (field: AnyFieldApi) => {
		const [error] = field.state.meta.errors;
		return {
			name: field.name,
			value: String(field.state.value),
			onChange: (e: ChangeEvent<HTMLInputElement>) => field.handleChange(e.target.value),
			onBlur: field.handleBlur,
			error: attempted && typeof error === "string" ? error : undefined,
		};
	};
	const formProps = {
		ref,
		noValidate: true,
		method: "post",
		onSubmit: (e: FormEvent<HTMLFormElement>) => {
			e.preventDefault();
			void form.handleSubmit();
		},
	};
	return { form, bind, formProps };
}
