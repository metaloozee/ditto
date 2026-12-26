const FENCED = /```[^\n`]*\n([\s\S]*?)(?:\n?```|$)/g;
const INLINE_CODE = /`([^`\n]+)`/g;

function withoutMarkdown(prose: string): string {
	return prose
		.replace(/!?\[([^\]\n]*)\]\((\S+?)\)/g, (_, label: string, link: string) =>
			!label || label === link ? link : `${label} (${link})`,
		)
		.replace(/^ {0,3}#{1,6}[ \t]+/gm, "")
		.replace(/^ {0,3}(?:-{3,}|\*{3,}|_{3,})[ \t]*$\n?/gm, "")
		.replace(/^[ \t]*[-*+•][ \t]+/gm, "")
		.replace(/^ {0,3}>[ \t]?/gm, "")
		.replace(/\*\*(?=\S)([^\n]*?\S)\*\*(?!\*)/g, "$1")
		.replace(/(?<![\w/])__(?=\S)([^\n]*?\S)__(?![\w/])/g, "$1")
		.replace(/(?<=^|\s)\*\*(?=\S)/gm, "")
		.replace(/(?<![\w*/])\*(?=\S)([^*\n]*?\S)\*(?![\w*/])/g, "$1")
		.replace(/(?<![\w/])_(?=\S)([^_\n]*?\S)_(?![\w/])/g, "$1");
}

function outside(pattern: RegExp, text: string, change: (prose: string) => string): string {
	let read = 0;
	let plain = "";
	for (const match of text.matchAll(pattern)) {
		plain += change(text.slice(read, match.index)) + (match[1] ?? "");
		read = match.index + match[0].length;
	}
	return plain + change(text.slice(read));
}

export const plainText = (text: string): string =>
	outside(FENCED, text, (prose) => outside(INLINE_CODE, prose, withoutMarkdown));
