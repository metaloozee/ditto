import type { ActionSchema } from "./workspace-rpc.ts";

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const schemasIn = (value: unknown): ActionSchema[] =>
	(Array.isArray(value) ? value : [value]).filter(isObject);

function pointedAt(root: ActionSchema, reference: unknown): ActionSchema[] {
	if (typeof reference !== "string" || !reference.startsWith("#/")) return [];
	const found = reference
		.slice(2)
		.split("/")
		.reduce<unknown>(
			(at, step) => (isObject(at) && Object.hasOwn(at, step) ? at[step] : undefined),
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
			isObject(properties) && Object.hasOwn(properties, name) ? schemasIn(properties[name]) : [],
		);
		return declared.length > 0 && declares(root, declared, each);
	});
}

export const declaresAll = (schema: ActionSchema, args: Record<string, unknown>): boolean =>
	declares(schema, [schema], args);
