import type { ThreadRead, ThreadView } from "../workspace-rpc.ts";

const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const keptIfSame = <T>(held: T, read: T): T => (isSame(held, read) ? held : read);

export function followed(held: ThreadView | undefined, read: ThreadRead): ThreadView | undefined {
	if ("entries" in read) return keptIfSame<ThreadView | undefined>(held, read);
	if (held?.id !== read.id) return held;
	const { after, newEntries, ...record } = read;
	const { entries, ...heldRecord } = held;
	const last = entries.at(-1)?.seq ?? 0;
	const wouldLeaveGap = last < after;
	if (wouldLeaveGap) return held;
	const unheard = newEntries.filter(({ seq }) => seq > last);
	if (unheard.length === 0 && isSame(heldRecord, record)) return held;
	return { ...record, entries: [...entries, ...unheard] };
}
