import { linkedText } from "#/lib/linked-text.ts";

export function LinkedText({ children }: { children: string }) {
	let at = 0;
	return linkedText(children).map((piece) => {
		const start = at;
		if (typeof piece === "string") {
			at += piece.length;
			return piece;
		}
		at += piece.href.length;
		return (
			<a
				key={start}
				href={piece.href}
				target="_blank"
				rel="noopener noreferrer"
				className="rounded-sm wrap-anywhere text-accent underline underline-offset-4 outline-none hover:decoration-2 focus-visible:ring-3 focus-visible:ring-accent/50"
			>
				{piece.label}
			</a>
		);
	});
}
