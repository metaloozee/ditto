export interface ToolOutcome {
	text: string;
	pause: boolean;
}

export const answer = (outcome: { text: string } | { refused: string }) =>
	"refused" in outcome
		? { output: [{ type: "text" as const, text: outcome.refused }], isError: true }
		: { output: [{ type: "text" as const, text: outcome.text }] };
