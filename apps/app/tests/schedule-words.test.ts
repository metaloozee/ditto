import { expect, it } from "vite-plus/test";

import type { ScheduleView } from "../src/bot-rpc.ts";
import { placeOfSkips } from "../src/lib/schedule-words.ts";

const at = (hour: number) => new Date(Date.UTC(2026, 11, 30, hour)).toISOString();

const skippedAt = (hour: number): ScheduleView => ({
	id: "support",
	what: "Sum up the support email",
	asked: "Sum up my support email every hour",
	zone: "UTC",
	when: { kind: "repeats", rule: { every: "day", times: ["09:00"] } },
	next: at(23),
	last: { turn: "run", due: at(9), skipped: { due: at(hour), because: "running", times: 1 } },
	going: true,
	createdAt: at(1),
});

const run = { key: "run", at: at(9), schedule: { id: "support" } };
const chat = { key: "chat", at: at(11) };
const report = { key: "report", at: at(13), reportsOnSchedule: { id: "support" } };

it("places a skipped run by its time, newest until the run it waited for reports", () => {
	const placed = (hour: number, turns: Parameters<typeof placeOfSkips>[1]) =>
		placeOfSkips([skippedAt(hour)], turns).map(({ after, isNewest }) => ({ after, isNewest }));
	expect(placed(10, [run, chat])).toEqual([{ after: "run", isNewest: true }]);
	expect(placed(12, [run, chat])).toEqual([{ after: "chat", isNewest: true }]);
	expect(placed(12, [run, chat, report])).toEqual([{ after: "chat", isNewest: false }]);
	expect(placed(8, [run])).toEqual([]);
});
