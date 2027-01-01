import { isFields } from "./app-actions.ts";
import { mailInShort } from "./app-mail.ts";
import type { AppFailure, ChangeAnswer } from "./app-rpc.ts";
import type { ReadPart } from "./workspace-rpc.ts";

type Fields = Record<string, unknown>;

interface Telling {
	inShort: (fields: Fields, isWhole: boolean, who?: string) => unknown;
	asides: ReadonlySet<string>;
}

const PART_LENGTH = 16_000;
const DETAIL_LENGTH = 500;

const ADDRESSES_ONLY_A_PROGRAM_NEEDS = /_url$|^(node_id|gravatar_id|s3url)$/;

const GITHUB: Telling = {
	inShort: (fields, isWhole) => {
		if (isWhole) return fields;
		if (typeof fields.login === "string") return fields.login;
		if (typeof fields.full_name === "string" && "owner" in fields) return fields.full_name;
		if (typeof fields.name === "string" && "color" in fields) return fields.name;
		if (typeof fields.total_count === "number" && "+1" in fields) return fields.total_count;
		return fields;
	},
	asides: new Set([
		"performed_via_github_app",
		"sub_issues_summary",
		"issue_dependencies_summary",
		"author_association",
		"_links",
	]),
};

const GMAIL: Telling = {
	inShort: mailInShort,
	asides: new Set([
		"composio_execution_message",
		"historyId",
		"labelIds",
		"preview",
		"raw",
		"resultSizeEstimate",
		"sizeEstimate",
	]),
};

const PLAIN: Telling = { inShort: (fields) => fields, asides: new Set() };

const TELLINGS = new Map([
	["github", GITHUB],
	["gmail", GMAIL],
]);

function trimmed(value: unknown, telling: Telling, who?: string, isWhole = false): unknown {
	if (value === null || value === "") return undefined;
	if (Array.isArray(value)) {
		const kept = value
			.map((each) => trimmed(each, telling, who))
			.filter((each) => each !== undefined);
		return kept.length ? kept : undefined;
	}
	if (!isFields(value)) return value;
	const short = telling.inShort(value, isWhole, who);
	if (!isFields(short)) return short;
	const kept = Object.entries(short).flatMap(([name, each]) => {
		const isLeftOut =
			telling.asides.has(name) ||
			(name !== "html_url" && ADDRESSES_ONLY_A_PROGRAM_NEEDS.test(name)) ||
			(name === "url" && "html_url" in short);
		const left = isLeftOut ? undefined : trimmed(each, telling, who);
		return left === undefined ? [] : [[name, left] as const];
	});
	return kept.length ? Object.fromEntries(kept) : undefined;
}

const isEmptyListing = (raw: unknown, left: unknown): boolean =>
	isFields(raw) &&
	isFields(left) &&
	Object.values(raw).some((each) => Array.isArray(each) && each.length === 0) &&
	Object.values(left).every((each) => each === 0 || each === false);

export function shaped(app: string, data: unknown, who?: string): string | null {
	const left = trimmed(data, TELLINGS.get(app) ?? PLAIN, who, true);
	return left === undefined || isEmptyListing(data, left) ? null : JSON.stringify(left);
}

export function partOf(whole: string, from = 0): ReadPart {
	const end = from + PART_LENGTH;
	if (end >= whole.length) return { text: whole.slice(from) };
	const splitsCharacter = /[\uD800-\uDBFF]/.test(whole[end - 1] ?? "");
	const next = splitsCharacter ? end - 1 : end;
	return { text: whole.slice(from, next), next };
}

function parsed(text: unknown): unknown {
	if (typeof text !== "string") return text;
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return undefined;
	}
}

function statusOf(data: unknown, error: unknown): number | undefined {
	const { status_code: code, http_error: http } = isFields(data) ? data : {};
	const said = parsed(error);
	const { status, code: errorCode } = isFields(said) ? said : {};
	const leading = typeof http === "string" ? /^\d{3}/.exec(http)?.[0] : undefined;
	return [code, leading, status, errorCode]
		.map(Number)
		.find((each) => Number.isInteger(each) && each >= 400 && each < 600);
}

interface Answered {
	result_type: string;
	data?: unknown;
	error?: unknown;
}

export function readAnswer(answer: Answered): { data: unknown } | AppFailure {
	const { result_type: type, data, error } = answer;
	if (type === "completed") return { data };
	if (type !== "failed") return { failed: "unclassified" };
	const told = `${JSON.stringify(data) ?? ""} ${typeof error === "string" ? error : ""}`;
	const status = statusOf(data, error);
	if (status === 429 || (status === 403 && /rate[ _]?limit|quota exceeded/i.test(told)))
		return { failed: "limited" };
	if (status === 401) return { failed: "access-lost" };
	if (status === 403) return { failed: "no-permission" };
	if (status === 404 || status === 410) return { failed: "not-found" };
	if (status === 400 || status === 422) {
		return { failed: "bad-arguments", detail: told.trim().slice(0, DETAIL_LENGTH) };
	}
	return { failed: status !== undefined && status >= 500 ? "unavailable" : "unclassified" };
}

export function readChange(app: string, answer: Answered, who?: string): ChangeAnswer {
	const { result_type: type, data, error } = answer;
	if (type === "completed") return error ? { lost: true } : { changed: shaped(app, data, who) };
	const status = type === "failed" ? statusOf(data, error) : undefined;
	const isKnownRefusal = status !== undefined && status < 500 && status !== 408;
	const read = readAnswer(answer);
	return isKnownRefusal && "failed" in read ? { refused: read } : { lost: true };
}
