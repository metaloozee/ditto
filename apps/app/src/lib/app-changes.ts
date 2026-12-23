import type { ActionApproval, AppChangeAction } from "#/workspace-rpc.ts";

import {
	type AppApproval,
	type AppChange,
	argumentsOf,
	type ChangeContent,
	type Field,
	type FieldValue,
	nameOfAction,
} from "./apps.ts";

type Rows = Extract<ChangeContent, { kind: "record" }>;

const NUMBERS = ["issue_number", "pull_number"];

const UNSEEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\u115F\u1160\u2800\u3164\uFFA0]/gu;
const HARMLESS = new Set(["\n", "\t", "\r", "\u200D"]);

const visible = (text: string): string =>
	text.replace(UNSEEN, (char) =>
		HARMLESS.has(char)
			? char
			: `[U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}]`,
	);

const shownText = (text: string) => (text.trim() === "" ? JSON.stringify(text) : visible(text));

function labelOf(key: string): string {
	const words = visible(key).replaceAll("_", " ");
	return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

const isBranch = (value: unknown): value is object => typeof value === "object" && value !== null;

const isEmpty = (value: unknown) =>
	value === null || value === "" || (isBranch(value) && Object.keys(value).length === 0);

function leafOf(value: unknown): FieldValue {
	if (typeof value === "string") return shownText(value);
	return typeof value === "number" || typeof value === "boolean" ? value : JSON.stringify(value);
}

function laidOut(title: string, value: object): { groups: Rows["groups"] & {}; empty: string[] } {
	const fields: Field[] = [];
	const groups: { title: string; fields: readonly Field[] }[] = [];
	const empty: string[] = [];
	for (const [key, each] of Object.entries(value)) {
		const label = Array.isArray(value) ? `${Number(key) + 1}` : labelOf(key);
		const path = title ? `${title}, ${label.toLowerCase()}` : label;
		if (isEmpty(each)) empty.push(path);
		else if (Array.isArray(each) && !each.some(isBranch)) {
			fields.push([label, each.map((one) => String(leafOf(one)))]);
		} else if (isBranch(each)) {
			const inner = laidOut(path, each);
			groups.push(...inner.groups);
			empty.push(...inner.empty);
		} else fields.push([label, leafOf(each)]);
	}
	return { groups: [...(fields.length ? [{ title, fields }] : []), ...groups], empty };
}

const titled = (groups: Rows["groups"] & {}, untitled: string) =>
	groups.map(({ title, fields }) => ({ title: title || untitled, fields }));

export function contentOf({ app, args, defaults = "{}" }: AppChangeAction): ChangeContent {
	const rest = argumentsOf(args);
	const taken = (key: string) => {
		const value = rest[key];
		delete rest[key];
		return visible(String(value));
	};
	const isText = (key: string) => typeof rest[key] === "string" && rest[key].trim() !== "";
	const isInRepository = isText("owner") && isText("repo");
	const place = isInRepository ? `${taken("owner")}/${taken("repo")}` : app.name;
	const number = NUMBERS.find((key) => typeof rest[key] === "number");
	const object = number ? `#${taken(number)}` : isText("title") ? taken("title") : undefined;
	const body = isText("body") ? taken("body") : undefined;
	const { groups, empty } = laidOut("", rest);
	return {
		kind: "record",
		place,
		...(object && { object }),
		...(body && { body }),
		groups: [
			...titled(groups, "Details"),
			...titled(laidOut("", argumentsOf(defaults)).groups, "Not set, so the default is sent"),
		],
		empty,
	};
}

export const changeOf = (action: AppChangeAction): AppChange => ({
	app: action.app,
	...(action.who && { who: action.who }),
	action: nameOfAction(action.action),
	effect: action.effect,
	content: contentOf(action),
});

export const approvalOf = (
	{ status, always, tooLate }: ActionApproval,
	action: AppChangeAction,
): AppApproval => ({
	change: changeOf(action),
	status,
	...(always && { always }),
	...(tooLate && { tooLate }),
});
