import { withoutEntities } from "./html-entities.ts";

const TAG = /^\/?[a-z][a-z\d]*/i;
const TAG_NAME_LENGTH = 20;
const NEVER_SHOWN = /^(title|script|style)$/;
const STARTS_A_LINE = /^\/?(p|div|br|tr|li|ul|ol|table|blockquote|hr|pre|h[1-6])$/;
const STARTS_A_CELL = /^t[dh]$/;
const LEADS_SOMEWHERE = /^(https?|mailto|tel):/i;
const ATTRIBUTE = /([^\s"'=<>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;

function attributeOf(tag: string, wanted: string): string | undefined {
	for (const [, name, double, single, bare] of tag.matchAll(ATTRIBUTE)) {
		if (name?.toLowerCase() === wanted) return withoutEntities(double ?? single ?? bare ?? "");
	}
	return undefined;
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

const bare = (address: string) =>
	address.replace(/^(https?:\/\/|mailto:|tel:)/i, "").replace(/\/$/, "");

function withAddress(label: string, address: string): string {
	const shown = label.trim();
	if (bare(shown).toLowerCase() === bare(address).toLowerCase()) return label;
	const after = /\s*$/.exec(label)?.[0] ?? "";
	return shown ? `${label.trimEnd()} (${address})${after}` : ` (${address}) `;
}

export function textOfHtml(html: string): string {
	const kept: string[] = [];
	let link: { address: string; from: number } | undefined;
	let preformatted = 0;
	let closesQuotes = true;
	const keepText = (text: string) =>
		kept.push(withoutEntities(preformatted > 0 ? text : text.replace(/\s+/g, " ")));
	const endLink = () => {
		if (!link) return;
		kept.push(withAddress(kept.splice(link.from).join(""), link.address));
		link = undefined;
	};

	let at = 0;
	while (at < html.length) {
		const opens = html.indexOf("<", at);
		keepText(html.slice(at, opens < 0 ? undefined : opens));
		if (opens < 0) break;
		if (html.startsWith("<!--", opens)) {
			const ends = html.indexOf("-->", opens + 2);
			if (ends < 0) break;
			at = ends + 3;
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
		if (NEVER_SHOWN.test(name)) {
			const end = new RegExp(`</${name}`, "gi");
			end.lastIndex = at;
			const found = end.exec(html);
			if (!found) break;
			at = found.index;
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
	return kept
		.join("")
		.split("\n")
		.map((line) => line.replace(/[^\S\n]+/g, " ").trim())
		.join("\n");
}
