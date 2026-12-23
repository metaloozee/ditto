import { isFields } from "./app-actions.ts";
import { textOfHtml } from "./html-text.ts";

type Fields = Record<string, unknown>;

const LISTED_TEXT_LENGTH = 3_000;
const TEXT_GOES_ON = "Fetch this email alone, by its messageId, for the whole text";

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

function decoded(bytes: Uint8Array, charset = LEGACY): string {
	const said = charset.toLowerCase();
	if (!said.startsWith("iso-2022")) {
		try {
			return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
		} catch {
			if (/^utf-?8$/.test(said)) return new TextDecoder().decode(bytes);
		}
	}
	try {
		return new TextDecoder(said).decode(bytes);
	} catch {
		return new TextDecoder(LEGACY).decode(bytes);
	}
}

function contentOf(part: Fields): string | undefined {
	const data = isFields(part.body) ? textIn(part.body.data) : undefined;
	if (!data) return undefined;
	const charset = /charset\s*=\s*"?([^\s";]+)/i.exec(headerOf(part, "content-type") ?? "")?.[1];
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

function fullestOf(readings: readonly Reading[]): Reading | undefined {
	const plain = readings.find(({ isFormatted }) => !isFormatted);
	const formatted = readings.filter(({ isFormatted }) => isFormatted).at(-1);
	if (!plain || !formatted) return plain ?? formatted;
	return isStub(plain.text, formatted.text) ? formatted : plain;
}

function readingOf(part: Fields): Reading | undefined {
	if (isAttached(part)) return undefined;
	if (isText(part)) {
		const content = contentOf(part) ?? "";
		const isFormatted = typeOf(part) === "text/html";
		const text = tidy(isFormatted ? textOfHtml(content) : content);
		return text ? { text, isFormatted } : undefined;
	}
	const readings = fieldsIn(part.parts).flatMap((each) => readingOf(each) ?? []);
	if (typeOf(part) === "multipart/alternative") return fullestOf(readings);
	if (readings.length === 0) return undefined;
	return {
		text: readings.map(({ text }) => text).join("\n\n"),
		isFormatted: readings.some(({ isFormatted }) => isFormatted),
	};
}

function readableText(given: string | undefined, payload: Fields): string {
	const texts = everyPart(payload).filter(isText);
	const read = readingOf(payload)?.text ?? "";
	const isWhole = texts.every(
		(part) => contentOf(part) !== undefined || !isFields(part.body) || !part.body.size,
	);
	if (!given || (read && isWhole)) return read;
	const isFormatted = texts.length
		? texts.every((part) => typeOf(part) === "text/html")
		: IS_A_PAGE.test(given);
	const alternative = tidy(isFormatted ? textOfHtml(given) : given);
	return alternative.length > read.length ? alternative : read;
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
	const text = readableText(textIn(email.messageText), payload);
	const isCut = !isAlone && text.length > LISTED_TEXT_LENGTH;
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
		text: isCut ? text.slice(0, LISTED_TEXT_LENGTH).replace(/[\uD800-\uDBFF]$/, "") : text,
		...(isCut && { textGoesOn: TEXT_GOES_ON }),
	};
}

export function mailInShort(fields: Fields, isAlone: boolean, mailbox?: string): Fields {
	if (typeof fields.messageId === "string" || isFields(fields.payload)) {
		return emailInShort(fields, isAlone, mailbox);
	}
	const { display_url: link, ...others } = fields;
	return link === undefined ? fields : { ...others, link: linkTo(link, mailbox) };
}
