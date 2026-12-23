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

export const canChange = (app: string): boolean => !REACHES_MAIL.has(app);

const isEmpty = (value: unknown) =>
	value === null ||
	value === undefined ||
	value === "" ||
	(typeof value === "object" && Object.keys(value).length === 0);

export function filledIn(
	{ properties = {} }: ActionSchema,
	args: Record<string, unknown>,
): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(properties).flatMap(([name, schema]) =>
			Object.hasOwn(args, name) || !isFields(schema) || isEmpty(schema.default)
				? []
				: [[name, schema.default]],
		),
	);
}
