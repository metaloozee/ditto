import { isFields } from "./app-actions.ts";

type Fields = Record<string, unknown>;

const LISTED_TEXT_LENGTH = 3_000;
const TEXT_GOES_ON = "Fetch this email alone, by its messageId, for the whole text";

const IS_FORMATTED =
	/^\s*<(!doctype|html|head|body|meta|style|center|div|table|span|p|br|a|b|img|h[1-6])[\s/>]|<\/(html|body|div|table|td|span|p|a)>|<br\s?\/?>/i;
const TAG = /^\/?[a-z][a-z0-9]*/i;
const NEVER_SHOWN = new Set(["head", "script", "style"]);
const STARTS_A_LINE = /^\/?(p|div|br|tr|li|ul|ol|table|blockquote|hr|h[1-6])$/;
const COMMENT_END = "-->";
const ENTITY = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi;
const NAMED = new Map(
	Object.entries({
		amp: "&",
		lt: "<",
		gt: ">",
		quot: '"',
		apos: "'",
		nbsp: " ",
		lsquo: "‘",
		rsquo: "’",
		ldquo: "“",
		rdquo: "”",
		ndash: "–",
		mdash: "—",
		hellip: "…",
		euro: "€",
	}),
);

const textIn = (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined);

const fieldsIn = (value: unknown): Fields[] => (Array.isArray(value) ? value.filter(isFields) : []);

const unescaped = (text: string) =>
	text.replace(ENTITY, (whole, decimal?: string, hex?: string, name?: string) => {
		if (name) return NAMED.get(name.toLowerCase()) ?? whole;
		const point = decimal ? Number(decimal) : Number.parseInt(hex ?? "", 16);
		return point <= 0x10ffff ? String.fromCodePoint(point) : whole;
	});

function withoutMarkup(html: string): string {
	const [before = "", ...pieces] = html.split("<");
	const kept = [before];
	let hiddenUntil: string | undefined;
	for (const piece of pieces) {
		const tag = TAG.exec(piece)?.[0].toLowerCase();
		const isComment = piece.startsWith("!--");
		if (hiddenUntil === undefined && isComment) hiddenUntil = COMMENT_END;
		if (hiddenUntil === COMMENT_END) {
			const end = piece.indexOf(COMMENT_END);
			if (end < 0) continue;
			hiddenUntil = undefined;
			kept.push(piece.slice(end + COMMENT_END.length));
			continue;
		}
		if (hiddenUntil !== undefined) {
			if (tag !== hiddenUntil) continue;
			hiddenUntil = undefined;
		} else if (tag && NEVER_SHOWN.has(tag)) {
			hiddenUntil = `/${tag}`;
			continue;
		}
		if (!tag && !piece.startsWith("!")) {
			kept.push(`<${piece}`);
			continue;
		}
		const end = piece.indexOf(">");
		if (end < 0) continue;
		kept.push(tag && STARTS_A_LINE.test(tag) ? "\n" : " ", piece.slice(end + 1));
	}
	return unescaped(kept.join(""));
}

const tidy = (text: string) =>
	text
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((line) => line.replace(/[^\S\n]+/g, " ").trim())
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();

function everyPart(payload: Fields): Fields[] {
	const parts = [payload];
	for (const part of parts) for (const each of fieldsIn(part.parts)) parts.push(each);
	return parts;
}

function inlineText(parts: readonly Fields[], type: string): string | undefined {
	for (const { mimeType, filename, body } of parts) {
		const data = isFields(body) && !filename && mimeType === type ? textIn(body.data) : undefined;
		if (!data) continue;
		try {
			const bytes = atob(data.replaceAll("-", "+").replaceAll("_", "/"));
			const text = textIn(
				new TextDecoder().decode(Uint8Array.from(bytes, (each) => each.charCodeAt(0))),
			);
			if (text) return text;
		} catch {
			continue;
		}
	}
	return undefined;
}

function readableText(given: string | undefined, parts: readonly Fields[]): string {
	if (given && !IS_FORMATTED.test(given)) return tidy(given);
	const plain = inlineText(parts, "text/plain");
	if (plain) return tidy(plain);
	const formatted = given ?? inlineText(parts, "text/html");
	return formatted ? tidy(withoutMarkup(formatted)) : "";
}

function attachmentsIn(listed: unknown, parts: readonly Fields[]): string[] {
	const named = (Array.isArray(listed) ? listed : []).map((each: unknown) =>
		isFields(each) ? (textIn(each.filename) ?? textIn(each.name)) : textIn(each),
	);
	const inParts = parts.map(({ filename }) => textIn(filename));
	return [...new Set([...named, ...inParts])].filter((name) => name !== undefined);
}

function emailInShort(email: Fields, isAlone: boolean): Fields {
	const payload = isFields(email.payload) ? email.payload : {};
	const headers = fieldsIn(payload.headers);
	const header = (wanted: string) =>
		textIn(headers.find(({ name }) => String(name).toLowerCase() === wanted)?.value);
	const parts = everyPart(payload);
	const text = readableText(textIn(email.messageText), parts);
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
		link: email.display_url,
		attachments: attachmentsIn(email.attachmentList, parts),
		text: isCut ? text.slice(0, LISTED_TEXT_LENGTH).replace(/[\uD800-\uDBFF]$/, "") : text,
		...(isCut && { textGoesOn: TEXT_GOES_ON }),
	};
}

export function mailInShort(fields: Fields, isAlone: boolean): Fields {
	if (typeof fields.messageId === "string" || isFields(fields.payload)) {
		return emailInShort(fields, isAlone);
	}
	const { display_url: link, ...others } = fields;
	return link === undefined ? fields : { ...others, link };
}
