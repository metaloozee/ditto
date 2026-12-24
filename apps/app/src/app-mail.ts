import { isFields } from "./app-actions.ts";
import { bareAddress, type Link, textOfHtml } from "./html-text.ts";

type Fields = Record<string, unknown>;

const LISTED_TEXT_LENGTH = 3_000;
const TEXT_GOES_ON = "Fetch this email alone, by its messageId, for the whole text";

const LONGEST_PART = 1_000_000;
const DEEPEST_PART = 20;
const TEXT_IS_CUT =
	"Too long or too deeply nested to read whole, so some of this email's text may be missing";

const IS_A_PAGE = /^\s*<(!doctype html|html|head|body)[\s>]/i;
const POINTS_ELSEWHERE =
	/\b(view|read|open|see)\b.{0,60}\b(browser|online)\b|\bhtml\b.{0,40}\b(email|mail|message|version|client|viewer)|support.{0,20}\bhtml\b/is;
const STUB_LENGTH = 400;
const LEGACY = "windows-1252";

const textIn = (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined);

const fieldsIn = (value: unknown): Fields[] => (Array.isArray(value) ? value.filter(isFields) : []);

const headerOf = (part: Fields, wanted: string) =>
	textIn(fieldsIn(part.headers).find(({ name }) => String(name).toLowerCase() === wanted)?.value);

const tidy = (text: string) =>
	text
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((line) => line.trimEnd())
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.replace(/^\n+|\n+$/g, "");

function everyPart(payload: Fields): Fields[] {
	const parts = [payload];
	for (const part of parts) for (const each of fieldsIn(part.parts)) parts.push(each);
	return parts;
}

const ENCODES_ASCII_ITS_OWN_WAY = /^iso-2022/;
const IS_UTF16 = /^(utf-?16|ucs-?2|unicode$)/;

function byteOrderOf(bytes: Uint8Array): "utf-16be" | "utf-16le" {
	if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
	if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
	let leading = 0;
	for (const [at, byte] of bytes.entries()) if (byte === 0) leading += at % 2 === 0 ? 1 : -1;
	return leading > 0 ? "utf-16be" : "utf-16le";
}

function decoded(bytes: Uint8Array, charset = LEGACY): string {
	const isWide = IS_UTF16.test(charset);
	if (!ENCODES_ASCII_ITS_OWN_WAY.test(charset) && !(isWide && bytes.includes(0))) {
		try {
			return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
		} catch {
			if (/^utf-?8$/.test(charset)) return new TextDecoder().decode(bytes);
		}
	}
	try {
		const isOrdered = /[bl]e$/.test(charset);
		return new TextDecoder(isWide && !isOrdered ? byteOrderOf(bytes) : charset).decode(bytes);
	} catch {
		return new TextDecoder(LEGACY).decode(bytes);
	}
}

function contentOf(part: Fields): string | undefined {
	const data = isFields(part.body) ? textIn(part.body.data) : undefined;
	if (!data) return undefined;
	const type = headerOf(part, "content-type") ?? "";
	const charset = /charset\s*=\s*["']?([^\s"';]+)/i.exec(type)?.[1]?.toLowerCase();
	try {
		const bytes = atob(data.replaceAll("-", "+").replaceAll("_", "/"));
		return decoded(
			Uint8Array.from(bytes, (each) => each.charCodeAt(0)),
			charset,
		);
	} catch {
		return undefined;
	}
}

const isAttached = (part: Fields) =>
	textIn(part.filename) !== undefined ||
	/^\s*attachment/i.test(headerOf(part, "content-disposition") ?? "");

const typeOf = ({ mimeType }: Fields) => String(mimeType).toLowerCase();

const isText = (part: Fields) =>
	["text/plain", "text/html"].includes(typeOf(part)) && !isAttached(part);

interface Reading {
	text: string;
	isFormatted: boolean;
	links: readonly Link[];
	isCut: boolean;
}

const cutTo = (length: number, text: string) =>
	text.length > length ? text.slice(0, length).replace(/[\uD800-\uDBFF]$/, "") : text;

function read(content: string, isFormatted: boolean): Reading {
	const source = cutTo(LONGEST_PART, content);
	const { text, links } = isFormatted ? textOfHtml(source) : { text: source, links: [] };
	return { text: tidy(text), isFormatted, links, isCut: source.length < content.length };
}

const wordsIn = (text: string) =>
	text
		.replace(/https?:\/\/\S+/g, "")
		.replace(/\s+/g, " ")
		.trim();

function isStub(plain: string, formatted: string): boolean {
	const words = wordsIn(plain);
	if (words.length * 2 < wordsIn(formatted).length) return true;
	return words.length < STUB_LENGTH && POINTS_ELSEWHERE.test(words);
}

const AROUND_AN_ADDRESS = new Set("()[]{}\"'“”‘’.,;:!?*");

function addressesIn(text: string): Set<string> {
	const found = text.split(/[\s<>]+/).map((word) => {
		let from = 0;
		let to = word.length;
		while (from < to && AROUND_AN_ADDRESS.has(word[from] ?? "")) from += 1;
		while (to > from && AROUND_AN_ADDRESS.has(word[to - 1] ?? "")) to -= 1;
		return bareAddress(word.slice(from, to));
	});
	return new Set(found);
}

function withLinksOf({ links }: Reading, plain: Reading): string {
	const given = addressesIn(plain.text);
	const missing = new Map<string, Link>();
	for (const link of links) {
		const address = bareAddress(link.address);
		if (!given.has(address) && !missing.has(address)) missing.set(address, link);
	}
	if (missing.size === 0) return plain.text;
	const listed = [...missing.values()].map(({ label, address }) =>
		label ? `${label} (${address})` : address,
	);
	return [`${plain.text}\n\nLinks only in the formatted version:`, ...listed].join("\n");
}

function fullestOf(readings: readonly Reading[]): Reading | undefined {
	const plain = readings.find(({ isFormatted }) => !isFormatted);
	const formatted = readings.filter(({ isFormatted }) => isFormatted).at(-1);
	if (!plain || !formatted) return plain ?? formatted;
	if (isStub(plain.text, formatted.text)) return formatted;
	return { ...plain, text: withLinksOf(formatted, plain) };
}

function readingOf(part: Fields, depth = 0): Reading {
	const nothing = { text: "", isFormatted: false, links: [], isCut: false };
	if (isAttached(part)) return nothing;
	if (isText(part)) return read(contentOf(part) ?? "", typeOf(part) === "text/html");
	const parts = fieldsIn(part.parts);
	if (depth === DEEPEST_PART) return { ...nothing, isCut: parts.length > 0 };
	const all = parts.map((each) => readingOf(each, depth + 1));
	const isCut = all.some((each) => each.isCut);
	const readings = all.filter(({ text }) => text !== "");
	if (typeOf(part) === "multipart/alternative") {
		return { ...(fullestOf(readings) ?? nothing), isCut };
	}
	return {
		text: readings.map(({ text }) => text).join("\n\n"),
		isFormatted: readings.some(({ isFormatted }) => isFormatted),
		links: readings.flatMap(({ links }) => links),
		isCut,
	};
}

function readableText(given: string | undefined, payload: Fields): Reading {
	const texts = everyPart(payload).filter(isText);
	const inParts = readingOf(payload);
	const isWhole = texts.every(
		(part) => contentOf(part) !== undefined || !isFields(part.body) || !part.body.size,
	);
	if (!given || (inParts.text && isWhole)) return inParts;
	const isFormatted = texts.length
		? texts.every((part) => typeOf(part) === "text/html")
		: IS_A_PAGE.test(given);
	const alternative = read(given, isFormatted);
	return alternative.text.length > inParts.text.length ? alternative : inParts;
}

function attachmentsIn(listed: unknown, parts: readonly Fields[]): string[] {
	const named = (Array.isArray(listed) ? listed : []).map((each: unknown) =>
		isFields(each) ? (textIn(each.filename) ?? textIn(each.name)) : textIn(each),
	);
	const inParts = parts.map(({ filename }) => textIn(filename));
	return [...new Set([...named, ...inParts])].filter((name) => name !== undefined);
}

const IS_ADDRESS = /^[^\s@]+@[^\s@]+$/;
const OPENS_FIRST_ACCOUNT = /^https:\/\/mail\.google\.com\/mail\/u\/\d+\/?(?=#|$)/;

const linkTo = (link: unknown, mailbox: string | undefined) =>
	typeof link === "string" && mailbox && IS_ADDRESS.test(mailbox)
		? link.replace(
				OPENS_FIRST_ACCOUNT,
				() => `https://mail.google.com/mail/?authuser=${encodeURIComponent(mailbox)}`,
			)
		: link;

function emailInShort(email: Fields, isAlone: boolean, mailbox: string | undefined): Fields {
	const payload = isFields(email.payload) ? email.payload : {};
	const header = (wanted: string) => headerOf(payload, wanted);
	const { text, isCut } = readableText(textIn(email.messageText), payload);
	const goesOn = !isAlone && text.length > LISTED_TEXT_LENGTH;
	return {
		messageId: email.messageId ?? email.id,
		threadId: email.threadId,
		from: textIn(email.sender) ?? header("from"),
		to: textIn(email.to) ?? header("to"),
		cc: header("cc"),
		bcc: header("bcc"),
		date: textIn(email.messageTimestamp) ?? header("date"),
		subject: textIn(email.subject) ?? header("subject"),
		link: linkTo(email.display_url, mailbox),
		attachments: attachmentsIn(email.attachmentList, everyPart(payload)),
		text: isAlone ? text : cutTo(LISTED_TEXT_LENGTH, text),
		...(goesOn && { textGoesOn: TEXT_GOES_ON }),
		...(isCut && { textIsCut: TEXT_IS_CUT }),
	};
}

export function mailInShort(fields: Fields, isAlone: boolean, mailbox?: string): Fields {
	if (typeof fields.messageId === "string" || isFields(fields.payload)) {
		return emailInShort(fields, isAlone, mailbox);
	}
	const { display_url: link, ...others } = fields;
	return link === undefined ? fields : { ...others, link: linkTo(link, mailbox) };
}
