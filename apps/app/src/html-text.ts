import { withoutEntities } from "./html-entities.ts";

const TAG = /^\/?[a-z][a-z\d]*/i;
const TAG_NAME_LENGTH = 20;
const NEVER_SHOWN = /^(title|script|style)$/;
const STARTS_A_LINE = /^\/?(p|div|br|tr|li|ul|ol|table|blockquote|hr|pre|h[1-6])$/;
const STARTS_A_CELL = /^t[dh]$/;
const LEADS_SOMEWHERE = /^(https?|mailto|tel):/i;
const NAME = /[^\s"'=<>/]+/g;
const GIVEN = /\s*=\s*/y;
const UNQUOTED = /[^\s"'>]+/y;

function matchAt(pattern: RegExp, text: string, at: number): string | undefined {
	pattern.lastIndex = at;
	return pattern.exec(text)?.[0];
}

function attributeOf(tag: string, wanted: string): string | undefined {
	let at = 0;
	for (;;) {
		const name = matchAt(NAME, tag, at);
		if (!name) return undefined;
		at = NAME.lastIndex;
		if (!matchAt(GIVEN, tag, at)) continue;
		at = GIVEN.lastIndex;
		const quote = tag[at] ?? "";
		const isQuoted = quote === '"' || quote === "'";
		const closes = isQuoted ? tag.indexOf(quote, at + 1) : -1;
		if (isQuoted && closes < 0) {
			at += 1;
			continue;
		}
		const value = isQuoted ? tag.slice(at + 1, closes) : (matchAt(UNQUOTED, tag, at) ?? "");
		if (name.toLowerCase() === wanted) return withoutEntities(value);
		at = isQuoted ? closes + 1 : at + value.length;
	}
}

function endOfQuotedTag(html: string, from: number): number {
	let quote = "";
	for (let at = from; at < html.length; at += 1) {
		const each = html[at] ?? "";
		if (quote) {
			if (each === quote) quote = "";
		} else if (each === ">") return at;
		else if ((each === '"' || each === "'") && /[=\s]/.test(html[at - 1] ?? "")) quote = each;
	}
	return -1;
}

export interface Link {
	label: string;
	address: string;
}

export const bareAddress = (address: string) =>
	address.replace(/^(https?:\/\/|mailto:|tel:)/i, "").replace(/\/$/, "");

function withAddress(label: string, address: string): string {
	const shown = label.trim();
	if (bareAddress(shown).toLowerCase() === bareAddress(address).toLowerCase()) return label;
	const before = label.trimEnd();
	return shown ? `${before} (${address})${label.slice(before.length)}` : ` (${address}) `;
}

export function textOfHtml(html: string): { text: string; links: Link[] } {
	const kept: string[] = [];
	const links: Link[] = [];
	const neverClosed = new Set<string>();
	let link: { address: string; from: number } | undefined;
	let preformatted = 0;
	let closesQuotes = true;
	const keepText = (text: string) =>
		kept.push(withoutEntities(preformatted > 0 ? text : text.replace(/\s+/g, " ")));
	const endLink = () => {
		if (!link) return;
		const label = kept.splice(link.from).join("");
		links.push({ label: label.replace(/\s+/g, " ").trim(), address: link.address });
		kept.push(withAddress(label, link.address));
		link = undefined;
	};

	let at = 0;
	while (at < html.length) {
		const opens = html.indexOf("<", at);
		keepText(html.slice(at, opens < 0 ? undefined : opens));
		if (opens < 0) break;
		if (html.startsWith("<!--", opens)) {
			const ends = neverClosed.has("!--") ? -1 : html.indexOf("-->", opens + 2);
			if (ends < 0) neverClosed.add("!--");
			at = ends < 0 ? opens + 4 : ends + 3;
			continue;
		}
		const name = TAG.exec(html.slice(opens + 1, opens + 1 + TAG_NAME_LENGTH))?.[0].toLowerCase();
		if (!name && !/[!?]/.test(html[opens + 1] ?? "")) {
			kept.push("<");
			at = opens + 1;
			continue;
		}
		let closes = closesQuotes ? endOfQuotedTag(html, opens + 1) : -1;
		if (closes < 0) {
			closesQuotes = false;
			closes = html.indexOf(">", opens);
		}
		if (closes < 0) break;
		at = closes + 1;
		if (!name) continue;
		if (NEVER_SHOWN.test(name) && !neverClosed.has(name)) {
			const end = new RegExp(`</${name}`, "gi");
			end.lastIndex = at;
			const found = end.exec(html);
			if (found) at = found.index;
			else neverClosed.add(name);
			continue;
		}
		const tag = html.slice(opens + 1 + name.length, closes);
		if (name === "a" || name === "/a") endLink();
		if (name === "a") {
			const address = attributeOf(tag, "href")?.replace(/\s+/g, "");
			if (address && LEADS_SOMEWHERE.test(address)) link = { address, from: kept.length };
		}
		if (name === "pre") preformatted += 1;
		if (name === "/pre") preformatted = Math.max(0, preformatted - 1);
		if (name === "img") keepText(attributeOf(tag, "alt") ?? "");
		if (STARTS_A_LINE.test(name)) kept.push("\n");
		if (STARTS_A_CELL.test(name)) kept.push(" ");
	}
	endLink();
	const text = kept
		.join("")
		.split("\n")
		.map((line) => line.replace(/[^\S\n]+/g, " ").trim())
		.join("\n");
	return { text, links };
}
