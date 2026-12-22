// The owner's New bot form: a dialog on desktop, the bottom drawer on phones.
import { useId, useRef, useState } from "react";

import { Field, shake, useCheckedForm } from "#/components/form.tsx";
import { TaskSheet } from "#/components/model-access.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";
import {
	BOT_NAME_LENGTH,
	BOT_ROLE_LENGTH,
	type BotOrder,
	type Member,
	oneLine,
} from "#/workspace-rpc.ts";

/** Orders a bot: the one made, why not, or null when no answer came back. */
export type CreateBot = (order: BotOrder) => Promise<Member | { refused: string } | null>;

// Workspace collapses spaces before it checks a length, so the form counts the same way.
const checkLength = (text: string, most: number) =>
	oneLine(text).length > most ? `Use ${most} characters or fewer.` : undefined;

/**
 * The form and what opens it. What was typed lives here, above the sheet, so it survives the
 * change between dialog and drawer when a phone is turned.
 */
export function useNewBot({
	onCreate,
	onCreated,
	returnFocus,
}: {
	onCreate: CreateBot;
	/** Called with the new bot, unless the owner closed the form first. */
	onCreated: (bot: Member) => void;
	/** Where focus goes when the form closes; true for what opened it. */
	returnFocus: () => HTMLElement | true;
}) {
	const narrow = useIsMobile();
	const formId = useId();
	const [open, setOpen] = useState(false);
	const [pending, setPending] = useState(false);
	const [refused, setRefused] = useState<{ name: string; why: string }>();
	const [lost, setLost] = useState(false);
	// Trying the same bot again is the same order, so a lost answer never makes a second one. It
	// outlasts closing the form until an answer settles it.
	const order = useRef<BotOrder>(undefined);
	const opening = useRef(0);

	const { form, bind, formProps } = useCheckedForm({
		defaultValues: { name: "", role: "" },
		check: ({ name, role }) => ({
			...(oneLine(name) ? {} : { name: "Enter a name." }),
			...(checkLength(name, BOT_NAME_LENGTH) && { name: checkLength(name, BOT_NAME_LENGTH) }),
			...(checkLength(role, BOT_ROLE_LENGTH) && { role: checkLength(role, BOT_ROLE_LENGTH) }),
		}),
		onValid: (values) => void create(values),
	});

	const nameField = () => {
		const field = formProps.ref.current?.elements.namedItem("name");
		return field instanceof HTMLElement ? field : undefined;
	};

	const create = async (typed: { name: string; role: string }) => {
		if (pending) return;
		const name = oneLine(typed.name);
		const role = oneLine(typed.role);
		const same = order.current?.name === name && order.current.role === role;
		const sent =
			same && order.current ? order.current : { operation: crypto.randomUUID(), name, role };
		order.current = sent;
		const asked = opening.current;
		setPending(true);
		setRefused(undefined);
		setLost(false);
		const made = await onCreate(sent);
		// An answer settles the order; only a lost one is sent again.
		if (made && order.current === sent) order.current = undefined;
		if (asked !== opening.current) return;
		setPending(false);
		if (!made) {
			setLost(true);
		} else if ("refused" in made) {
			setRefused({ name, why: made.refused });
			const field = nameField();
			if (field) {
				shake(field);
				field.focus();
			}
		} else {
			onCreated(made);
			setOpen(false);
		}
	};

	const change = (next: boolean) => {
		opening.current += 1;
		if (next) {
			form.reset();
			setPending(false);
			setRefused(undefined);
			setLost(false);
		}
		setOpen(next);
	};

	const sheet = (
		<TaskSheet
			open={open}
			onOpenChange={change}
			// A drawer would focus itself, leaving the keyboard a step short of the form.
			initialFocus={() => nameField() ?? true}
			finalFocus={returnFocus}
			title="New bot"
			description="Ditto can assign it work."
			actions={
				<>
					{!narrow && (
						<Button variant="ghost" className="ms-auto" onClick={() => change(false)}>
							Cancel
						</Button>
					)}
					<Button type="submit" form={formId} loading={pending}>
						Create bot
					</Button>
				</>
			}
		>
			<form {...formProps} id={formId} className="flex flex-col gap-4">
				<form.Field name="name">
					{(field) => {
						const { error, ...bound } = bind(field);
						return (
							<Field
								label="Name"
								{...bound}
								error={error ?? (refused?.name === oneLine(bound.value) ? refused.why : undefined)}
								required
								autoComplete="off"
								className={FIELD}
							/>
						);
					}}
				</form.Field>
				<form.Field name="role">
					{(field) => (
						<Field
							label="Role (optional)"
							hint="Helps Ditto pick who does what."
							{...bind(field)}
							autoComplete="off"
							className={FIELD}
						/>
					)}
				</form.Field>
				{/* Focus may already be in Name, where a screen reader wouldn't read the new error. */}
				{refused && (
					<p role="alert" className="sr-only">
						{refused.why}
					</p>
				)}
				{lost && (
					<p role="alert" className="text-caption text-destructive">
						We couldn’t create the bot. Try again.
					</p>
				)}
			</form>
		</TaskSheet>
	);
	return { openForm: () => change(true), sheet };
}

/** A touch screen zooms into a field under 16px, at any width. */
const FIELD = "pointer-coarse:text-base max-md:h-10";
