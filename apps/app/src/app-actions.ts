import type { CatalogueAction, MailRefusal, UsableApp } from "./app-rpc.ts";
import { SEND_EMAIL } from "./lib/outgoing-mail.ts";
import type { ActionSchema, ChangeEffect } from "./workspace-rpc.ts";

export const isFields = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const schemasIn = (value: unknown): ActionSchema[] =>
	(Array.isArray(value) ? value : [value]).filter(isFields);

function pointedAt(root: ActionSchema, reference: unknown): ActionSchema[] {
	if (typeof reference !== "string" || !reference.startsWith("#/")) return [];
	const found = reference
		.slice(2)
		.split("/")
		.reduce<unknown>(
			(at, step) => (isFields(at) && Object.hasOwn(at, step) ? at[step] : undefined),
			root,
		);
	return schemasIn(found);
}

function everyForm(root: ActionSchema, schemas: ActionSchema[]): ActionSchema[] {
	const forms = new Set(schemas);
	for (const { anyOf, oneOf, allOf, $ref } of forms) {
		const more = [anyOf, oneOf, allOf].flatMap(schemasIn).concat(pointedAt(root, $ref));
		for (const each of more) forms.add(each);
	}
	return [...forms];
}

function declares(root: ActionSchema, schemas: ActionSchema[], value: unknown): boolean {
	if (typeof value !== "object" || value === null) return true;
	const forms = everyForm(root, schemas);
	if (Array.isArray(value)) {
		const items = forms.flatMap((form) => schemasIn(form.items));
		return value.every((each) => declares(root, items, each));
	}
	return Object.entries(value).every(([name, each]) => {
		const declared = forms.flatMap(({ properties }) =>
			isFields(properties) && Object.hasOwn(properties, name) ? schemasIn(properties[name]) : [],
		);
		return declared.length > 0 && declares(root, declared, each);
	});
}

export const declaresAll = (schema: ActionSchema, args: Record<string, unknown>): boolean =>
	declares(schema, [schema], args);

export const appNamed = (usable: readonly UsableApp[], handle: string) =>
	usable.find((each) => each.handle.toLowerCase() === handle.trim().toLowerCase());

const ACTION_NAME = /^[A-Z][A-Z0-9_]{0,199}$/;

export const isActionName = (asked: string): boolean => ACTION_NAME.test(asked);

const CHANGE_MARKS = ["createHint", "updateHint", "destructiveHint"];
const MARKED_READ_ONLY_BUT_CHANGES = new Set(["GITHUB_DEPENDENCY_GRAPH_GENERATE_SBOM_REPORT"]);

export const isReadOnly = ({ slug, tags }: { slug: string; tags: readonly string[] }): boolean =>
	tags.includes("readOnlyHint") &&
	!tags.some((tag) => CHANGE_MARKS.includes(tag)) &&
	!MARKED_READ_ONLY_BUT_CHANGES.has(slug);

const SAYS_IT_DELETES = /(^|[^a-z])(delete|remove|revoke|clear)([^a-z]|$)/i;

export function effectOfChange({
	slug,
	name,
	tags,
}: {
	slug: string;
	name: string;
	tags: readonly string[];
}): ChangeEffect {
	const saysSo = [slug, name].some((each) => SAYS_IT_DELETES.test(each));
	if (saysSo || tags.includes("destructiveHint")) return "delete";
	return tags.some((tag) => CHANGE_MARKS.includes(tag)) ? "change" : "unmarked";
}

const REACHES_MAIL = new Set(["gmail", "googlesuper"]);

const GOOGLE = "https://www.googleapis.com/auth";
const GMAIL_ACCESS = [`${GOOGLE}/gmail.readonly`, `${GOOGLE}/gmail.send`];
const SAYS_WHOSE_ACCOUNT = [
	"openid",
	"email",
	"profile",
	`${GOOGLE}/userinfo.email`,
	`${GOOGLE}/userinfo.profile`,
];

export const asksOnlyToReadAndSend = (scopes: readonly string[]): boolean =>
	scopes.every((each) => [...GMAIL_ACCESS, ...SAYS_WHOSE_ACCOUNT].includes(each));

const MOVES_ATTACHMENTS = /_ATTACHMENTS?(_|$)/;

export function isWithheld(action: CatalogueAction): boolean {
	const { app, slug, needs = [] } = action;
	if (!REACHES_MAIL.has(app)) return false;
	if (!isReadOnly(action) && slug !== SEND_EMAIL) return true;
	const lacksAccess =
		app === "gmail" && !needs.every((any) => any.some((each) => GMAIL_ACCESS.includes(each)));
	return lacksAccess || MOVES_ATTACHMENTS.test(slug);
}

export function refusedForMail(
	action: CatalogueAction,
	args: Record<string, unknown>,
): { refused: MailRefusal } | undefined {
	if (isWithheld(action)) return { refused: "withheld" };
	const namesAMailbox = REACHES_MAIL.has(action.app) && Object.hasOwn(args, "user_id");
	return namesAMailbox && args.user_id !== "me" ? { refused: "other-mailbox" } : undefined;
}

const NOT_FOLLOWED = [
	"if",
	"then",
	"else",
	"not",
	"contains",
	"prefixItems",
	"patternProperties",
	"additionalProperties",
	"unevaluatedProperties",
	"unevaluatedItems",
	"additionalItems",
	"dependentSchemas",
	"dependencies",
	"$dynamicRef",
	"$recursiveRef",
];

function mayHoldDefaults(root: ActionSchema, value: unknown, seen = new Set<unknown>()): boolean {
	if (typeof value !== "object" || value === null || seen.has(value)) return false;
	seen.add(value);
	if (isFields(value)) {
		if (["default", "$dynamicRef", "$recursiveRef"].some((key) => Object.hasOwn(value, key))) {
			return true;
		}
		if (typeof value.$ref === "string") {
			const found = pointedAt(root, value.$ref);
			if (found.length === 0 || mayHoldDefaults(root, found, seen)) return true;
		}
	}
	return Object.values(value).some((each) => mayHoldDefaults(root, each, seen));
}

const isNull = ({ type }: ActionSchema) => type === "null";

function certainForms(root: ActionSchema, schemas: ActionSchema[]) {
	const forms = new Set(schemas);
	let isCertain = true;
	for (const form of forms) {
		for (const each of schemasIn(form.allOf)) forms.add(each);
		if (form.$ref !== undefined) {
			const found = pointedAt(root, form.$ref);
			if (found.length === 0) isCertain = false;
			for (const each of found) forms.add(each);
		}
		for (const choice of [form.anyOf, form.oneOf]) {
			const [only, ...others] = schemasIn(choice).filter((each) => !isNull(each));
			const nulls = schemasIn(choice).filter(isNull);
			if (only && others.length === 0 && !mayHoldDefaults(root, nulls)) forms.add(only);
			else if (mayHoldDefaults(root, choice)) isCertain = false;
		}
		if (NOT_FOLLOWED.some((key) => key in form && mayHoldDefaults(root, { [key]: form[key] }))) {
			isCertain = false;
		}
	}
	const defaults = [...forms].flatMap((form) =>
		Object.hasOwn(form, "default") ? [JSON.stringify(form.default)] : [],
	);
	const agree = new Set(defaults).size <= 1;
	return { forms: [...forms], isCertain: isCertain && agree };
}

interface FilledIn {
	defaults: Record<string, unknown>;
	mayAddMore: boolean;
}

function filledInside(
	root: ActionSchema,
	{ forms, isCertain }: ReturnType<typeof certainForms>,
	value: object,
	within: readonly ActionSchema[],
): FilledIn {
	const filled: FilledIn = { defaults: {}, mayAddMore: !isCertain };
	const inside = [...within, ...forms];
	const enter = (name: string, schemas: ReturnType<typeof certainForms>, each: object) => {
		const inner = filledInside(root, schemas, each, inside);
		if (Object.keys(inner.defaults).length > 0) filled.defaults[name] = inner.defaults;
		filled.mayAddMore ||= inner.mayAddMore;
	};
	if (Array.isArray(value)) {
		const items = certainForms(
			root,
			forms.flatMap((form) => (Array.isArray(form.items) ? [] : schemasIn(form.items))),
		);
		if (forms.some((form) => Array.isArray(form.items) && mayHoldDefaults(root, form.items))) {
			filled.mayAddMore = true;
		}
		for (const [at, each] of value.entries()) {
			if (typeof each === "object" && each !== null) enter(`${at + 1}`, items, each);
		}
		return filled;
	}
	const given = new Map(Object.entries(value));
	const names = new Set(
		forms.flatMap(({ properties }) => (isFields(properties) ? Object.keys(properties) : [])),
	);
	for (const name of names) {
		if (name === "__proto__") {
			filled.mayAddMore = true;
			continue;
		}
		const declared = certainForms(
			root,
			forms.flatMap(({ properties }) =>
				isFields(properties) && Object.hasOwn(properties, name) ? schemasIn(properties[name]) : [],
			),
		);
		const each = given.get(name);
		if (given.has(name)) {
			if (typeof each === "object" && each !== null) enter(name, declared, each);
			continue;
		}
		const withDefault = declared.forms.find((form) => Object.hasOwn(form, "default"));
		if (!withDefault) {
			const added = declared.forms.filter((form) => !inside.includes(form));
			if (added.length === declared.forms.length) enter(name, declared, {});
			else if (added.some((form) => mayHoldDefaults(root, { ...form, $ref: undefined }))) {
				filled.mayAddMore = true;
			}
			continue;
		}
		const { default: sent } = withDefault;
		filled.defaults[name] = sent;
		if (!declared.isCertain) filled.mayAddMore = true;
		if (typeof sent === "object" && sent !== null) {
			const more = filledInside(root, declared, sent, inside);
			if (more.mayAddMore || Object.keys(more.defaults).length > 0) filled.mayAddMore = true;
		}
	}
	return filled;
}

export const filledIn = (schema: ActionSchema, args: Record<string, unknown>): FilledIn =>
	filledInside(schema, certainForms(schema, [schema]), args, []);
