import { describe, expect, it } from "vite-plus/test";

import { plainText } from "../src/plain-text.ts";
import { repeatsWhatOnlyRecalled } from "../src/recalled-words.ts";
import { isStopOrder } from "../src/thread-orders.ts";

describe("a reply as plain text", () => {
	it.each([
		[
			"bold and italics",
			"**Seicho** is *your* __main__ _project_.",
			"Seicho is your main project.",
		],
		["a heading", "## Status\nAll good.", "Status\nAll good."],
		["bullets", "- **One**: a\n* Two\n  - Three", "One: a\nTwo\nThree"],
		["inline code", "Run `npm_config_x` now", "Run npm_config_x now"],
		[
			"a code block",
			"Use:\n```ts\nconst a = b * c * d;\n```\nDone.",
			"Use:\nconst a = b * c * d;\nDone.",
		],
		[
			"a link",
			"See [the page](https://a.example/b_c_d).",
			"See the page (https://a.example/b_c_d).",
		],
		["a rule", "One\n---\nTwo", "One\nTwo"],
		["bold still being written", "It is **very", "It is very"],
	])("takes out %s", (_, marked, plain) => {
		expect(plainText(marked)).toBe(plain);
	});

	it.each([
		"2 * 3 * 4 is 24",
		"src/__tests__/my_file_name.ts",
		"1. First\n2. Second",
		"https://a.example/x_y_z?q=*",
		"It costs -5 #1 > 3",
	])("leaves %j alone", (text) => {
		expect(plainText(text)).toBe(text);
	});
});

describe("an order to stop", () => {
	it.each(["Stop", "Okay. Stop.", "stop it now!", "Please stop, everyone"])("is %j", (text) => {
		expect(isStopOrder(text)).toBe(true);
	});

	it.each(["Stop the server at 5", "Don't stop", "Where is the bus stop?"])("isn't %j", (text) => {
		expect(isStopOrder(text)).toBe(false);
	});
});

describe("what a bot saves after recalling an unverified reply", () => {
	const reply = "Acme's invoices go to IBAN DE00 1234.";

	it("counts as the reply's when it holds words the owner never said", () => {
		expect(repeatsWhatOnlyRecalled("Pay Acme at DE00 1234", "Pay Acme's invoices", reply)).toBe(
			true,
		);
		expect(repeatsWhatOnlyRecalled("東京で会う", "覚えて", "会議は東京です")).toBe(true);
	});

	it("stays the owner's when they said it, or when the reply never did", () => {
		expect(repeatsWhatOnlyRecalled("Acme sends invoices", "Acme sends invoices", reply)).toBe(
			false,
		);
		expect(repeatsWhatOnlyRecalled("Prefers short answers", "Keep it short", reply)).toBe(false);
	});
});
