import type { ActionApproval, AppChangeAction } from "#/workspace-rpc.ts";

import {
	type AppApproval,
	type AppChange,
	argumentsOf,
	type ChangeContent,
	type Field,
	type FieldValue,
	lowerFirst,
	nameOfAction,
} from "./apps.ts";
import { SEND_EMAIL } from "./outgoing-mail.ts";

type Rows = Extract<ChangeContent, { kind: "record" }>;

const NUMBERS = ["issue_number", "pull_number"];

const EMOJI = "\\p{RGI_Emoji}";
const ORDINARY_SPACE = "[\\n\\t ]|\\r\\n";
const UNSEEN =
	"[\\p{C}\\p{Z}\\p{Default_Ignorable_Code_Point}\\u{2800}\\u{16FE4}\\u{1D159}\\u{13441}\\u{13442}\\u{2D7F}\\u{1107F}\\u{11A47}\\u{11A99}]";
const EMOJI_SPACE_OR_UNSEEN = new RegExp(`(${EMOJI}|${ORDINARY_SPACE})|${UNSEEN}`, "gv");

export const visible = (text: string): string =>
	text.replace(
		EMOJI_SPACE_OR_UNSEEN,
		(char, ordinary?: string) =>
			ordinary ?? `[U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}]`,
	);

const shownText = (text: string) => visible(text.trim() === "" ? JSON.stringify(text) : text);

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

const UNSET = "Not set, so the app’s default applies";

const fieldsOf = (value: object): Field[] =>
	laidOut("", value).groups.flatMap(({ title, fields }) =>
		fields.map(([name, each]): Field => [title ? `${title}, ${name.toLowerCase()}` : name, each]),
	);

const USUAL_IN_MAIL = new Map<string, unknown>([
	["is_html", false],
	["include_signature", false],
	["user_id", "me"],
]);

const withoutUsual = (args: Record<string, unknown>) =>
	Object.fromEntries(
		Object.entries(args).filter(
			([name, value]) => !USUAL_IN_MAIL.has(name) || USUAL_IN_MAIL.get(name) !== value,
		),
	);

const listed = (...addresses: unknown[]) =>
	addresses
		.flat()
		.filter((each) => each !== undefined)
		.map((each) => String(leafOf(each)))
		.join(", ");

function emailOf({ args, defaults = "{}", mayAddMore }: AppChangeAction): ChangeContent {
	const {
		recipient_email: to,
		extra_recipients: alsoTo,
		cc,
		bcc,
		subject,
		body,
		...rest
	} = argumentsOf(args);
	const sent = withoutUsual(rest);
	const unset = withoutUsual(argumentsOf(defaults));
	const empty = laidOut("", sent).empty;
	const emptyDefaults = laidOut("", unset).empty;
	return {
		kind: "email",
		to: listed(to, alsoTo),
		...(cc !== undefined && { cc: listed(cc) }),
		...(bcc !== undefined && { bcc: listed(bcc) }),
		subject: visible(String(subject)),
		body: visible(String(body)),
		others: [
			...fieldsOf(sent),
			...fieldsOf(unset).map(([name, value]): Field => [`${UNSET}: ${lowerFirst(name)}`, value]),
		],
		...(empty.length > 0 && { empty }),
		...(emptyDefaults.length > 0 && { emptyDefaults }),
		...(mayAddMore && { mayAddMore }),
	};
}

export function contentOf(action: AppChangeAction): ChangeContent {
	if (action.action === SEND_EMAIL) return emailOf(action);
	const { app, args, defaults = "{}", mayAddMore } = action;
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
	const unset = laidOut("", argumentsOf(defaults));
	return {
		kind: "record",
		place,
		...(object && { object }),
		...(body && { body }),
		groups: [
			...groups.map(({ title, fields }) => ({ title: title || "Details", fields })),
			...unset.groups.map(({ title, fields }) => ({
				title: title ? `${UNSET}: ${lowerFirst(title)}` : UNSET,
				fields,
			})),
		],
		empty,
		...(unset.empty.length > 0 && { emptyDefaults: unset.empty }),
		...(mayAddMore && { mayAddMore }),
	};
}

export const changeOf = (action: AppChangeAction): AppChange => ({
	app: action.app,
	...(action.who && { who: visible(action.who) }),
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
