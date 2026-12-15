// What code can establish about a task's result (ADR-0008), whatever a model says of it: that a
// required file is there with the columns and rows asked for, and that the evidence quoted for a
// criterion is really in the work.
import {
	type FileRequirement,
	type Finding,
	MAX_COLUMNS,
	MAX_REQUIREMENTS,
	type Requirements,
	REQUIREMENT_LENGTH,
} from "./workspace-rpc.ts";

/** A published file as a check reads it: its text, or why there is none. */
export type FileText = { text: string } | "missing" | "too-large" | "not-text";

const isCsv = (name: string) => /\.csv$/i.test(name);

const sameText = (a: string, b: string) => plain(a) === plain(b);

/** `text` without what differs between a quote and its source: case and spacing. */
const plain = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

const isShort = (text: string) => text.trim() !== "" && text.length <= REQUIREMENT_LENGTH;

/** Why `requires` can't be checked as it stands, for the bot that asks it. */
export function whyNotRequired({ files = [], criteria = [] }: Requirements): string | undefined {
	if (files.length > MAX_REQUIREMENTS || criteria.length > MAX_REQUIREMENTS) {
		return `Give at most ${MAX_REQUIREMENTS} files and ${MAX_REQUIREMENTS} criteria.`;
	}
	if (!criteria.every(isShort)) {
		return `Give each criterion in up to ${REQUIREMENT_LENGTH} characters.`;
	}
	for (const { name, columns, rows } of files) {
		if (!isShort(name) || name.includes("/")) {
			return "Name each file as it will be published, without a folder.";
		}
		if ((columns?.length || rows !== undefined) && !isCsv(name)) {
			return `Columns and rows are only checked in a .csv file, not in ${name}. Ask for a .csv, or put it in criteria.`;
		}
		if (columns && (columns.length > MAX_COLUMNS || !columns.every(isShort))) {
			return `Name up to ${MAX_COLUMNS} columns, each in up to ${REQUIREMENT_LENGTH} characters.`;
		}
		if (rows !== undefined && (!Number.isSafeInteger(rows) || rows < 0)) {
			return "Give rows as a whole number, without the header.";
		}
	}
	return undefined;
}

/**
 * The records of CSV `text` as RFC 4180 has them, less its empty lines; null when a quote never
 * closes or stands where none may. A line of spaces is a record: its one field holds them.
 */
export function readCsv(text: string): string[][] | null {
	const records: string[][] = [];
	let record: string[] = [];
	const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\r|\n|$)/y;
	while (field.lastIndex < text.length || record.length) {
		const found = field.exec(text);
		if (!found) return null;
		const [, quoted, bare = "", end] = found;
		record.push(quoted === undefined ? bare : quoted.replaceAll('""', '"'));
		if (end === ",") continue;
		if (record.length > 1 || quoted !== undefined || bare !== "") records.push(record);
		record = [];
		if (end === "") break;
	}
	return records;
}

/** Whether code checks what a file holds, beyond that it was published. */
const readsInside = ({ columns, rows }: Pick<FileRequirement, "columns" | "rows">) =>
	Boolean(columns?.length) || rows !== undefined;

/** What published file `text` lacks of what is required of it, each in one sentence. */
function lacks({ name, columns = [], rows }: FileRequirement, text: FileText): string[] {
	if (text === "missing") return [`${name} wasn’t published.`];
	if (!readsInside({ columns, rows })) return [];
	if (text === "too-large") return [`${name} is too large to check.`];
	const records = text === "not-text" ? null : readCsv(text.text);
	if (!records) return [`${name} isn’t a valid CSV file.`];
	const [header, ...data] = records;
	// With no header there is nothing to count rows below, even none.
	if (!header) return [`${name} has no header row.`];
	const absent = columns.filter((column) => !header.some((each) => sameText(each, column)));
	const uneven = data.findIndex((record) => record.length !== header.length);
	return [
		...absent.map((column) => `${name} has no “${column}” column.`),
		...(rows !== undefined && data.length !== rows
			? [`${name} has ${data.length} rows below its header, not ${rows}.`]
			: []),
		...(uneven >= 0
			? [`Row ${uneven + 1} of ${name} doesn’t have one value for each column.`]
			: []),
	];
}

/** What the files lack of `requires`, as `read` finds each by name. Empty: nothing. */
export async function unmet(
	{ files = [] }: Requirements,
	read: (name: string) => Promise<FileText>,
): Promise<string[]> {
	const found = await Promise.all(files.map(async (file) => lacks(file, await read(file.name))));
	return found.flat();
}

/** The shortest quote that counts as evidence, in characters: less would be found in any text. */
const QUOTE_LENGTH = 8;

/**
 * Why `findings` don't show that the work meets `requires`: every criterion needs one that says
 * it is met, with a quote `sources`, the work itself, really hold. A finding that names a file is
 * held to the text `cited` has for that name alone. Without a criterion, the brief as a whole
 * counts as one, unless code checked what every required file holds: that a file is there shows
 * nothing about it.
 */
export function unproven(
	{ files = [], criteria = [] }: Requirements,
	findings: readonly Finding[],
	sources: readonly string[],
	cited: ReadonlyMap<string, string> = new Map(),
): string | undefined {
	const established = files.length > 0 && files.every(readsInside);
	const asked = criteria.length || established ? criteria : ["The brief as a whole."];
	const texts = sources.map(plain);
	for (const [index, criterion] of asked.entries()) {
		const named = `Criterion ${index + 1} (${criterion})`;
		const about = findings.filter((finding) => finding.criterion === index + 1);
		if (!about.length) return `${named} has no finding.`;
		if (!about.every(({ met }) => met)) return `${named} isn't met by your own finding.`;
		for (const { quote, file } of about) {
			const quoted = plain(quote);
			const from = file === undefined ? texts : [plain(cited.get(file) ?? "")];
			// A short quote finds itself in any text, unless it is all of one: a result of "4".
			const whole = quoted !== "" && from.some((text) => text === quoted);
			if (quoted.length < QUOTE_LENGTH && !whole) {
				return `${named} needs a longer quote from the work as evidence.`;
			}
			if (!from.some((text) => text.includes(quoted))) {
				return file === undefined
					? `${named} rests on a quote that isn't in the work.`
					: `${named} rests on a quote that isn't in ${file}.`;
			}
		}
	}
	return undefined;
}
