import { publishedNameIn } from "#/lib/workspace-files.ts";

export type TextPiece = string | { href: string; label: string };

const ADDRESS =
	/https?:\/\/[^\s<>"'`“”、。，）」』】]+|(?<![\w/.:-])\/api\/workspaces\/[^\s<>"'`“”、。，）」』】]+/gi;
const CLOSES: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

const count = (text: string, character: string) => text.split(character).length - 1;

function withoutSentenceEnd(address: string): string {
	let end = address.length;
	for (; end > 0; end--) {
		const last = address.charAt(end - 1);
		const opening = CLOSES[last];
		const kept = address.slice(0, end);
		const isUnopened = opening !== undefined && count(kept, last) > count(kept, opening);
		if (!isUnopened && !/[.,;:!?…*]/.test(last)) break;
	}
	return address.slice(0, end);
}

function linkTo(address: string): TextPiece {
	if (address.startsWith("/")) {
		const label = publishedNameIn(address);
		return label === null ? address : { href: address, label };
	}
	return URL.canParse(address) ? { href: address, label: address } : address;
}

export function linkedText(text: string): TextPiece[] {
	const pieces: TextPiece[] = [];
	let read = 0;
	for (const { 0: found, index } of text.matchAll(ADDRESS)) {
		const address = withoutSentenceEnd(found);
		const link = linkTo(address);
		if (typeof link === "string") continue;
		if (index > read) pieces.push(text.slice(read, index));
		pieces.push(link);
		read = index + address.length;
	}
	if (read < text.length) pieces.push(text.slice(read));
	return pieces;
}
