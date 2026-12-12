// The #37 evidence entries: each grade must follow what was observed, not what was hoped.
import { describe, expect, it } from "vite-plus/test";

import { capacityEntry } from "./containers/health-evidence.ts";

const at = new Date("2026-11-25T10:00:00Z");
describe("screens per instance", () => {
	it("names the most screens that stayed alive under 90% of the instance's memory", () => {
		const step = (screens: number, currentMib: number, alive = true) => ({
			screens,
			alive,
			memory: { currentMib, peakMib: null, limitMib: null, memTotalMib: 4096 },
		});

		const entry = capacityEntry({
			at,
			instanceType: "standard-1",
			url: "https://www.linkedin.com/login",
			steps: [step(1, 1500), step(2, 2600), step(3, 3800), step(4, 4000, false)],
		});

		expect(entry).toContain("**Screens that fit:** 2");
	});
});
