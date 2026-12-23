import { describe, expect, it } from "vite-plus/test";

import { contentOf } from "../src/lib/app-changes.ts";
import { mailAsSent, SEND_EMAIL } from "../src/lib/outgoing-mail.ts";

const MAIL = {
	recipient_email: "marco@northwind.example",
	subject: "Checkout is fixed",
	body: "Hi Marco,\n\nIt works again.",
};
const PLAIN = { is_html: false, include_signature: false };

describe("an email as it is sent", () => {
	it("is plain text without the account's signature, which the card couldn't show", () => {
		expect(mailAsSent(MAIL)).toEqual({ args: { ...MAIL, ...PLAIN } });
	});

	it("stays the same when it is prepared again", () => {
		const args = { ...MAIL, ...PLAIN, cc: ["bo@acme.example"], user_id: "me" };
		expect(mailAsSent(args)).toEqual({ args });
	});

	it("drops what is empty, and takes one copy or several", () => {
		const args = { ...MAIL, cc: "bo@acme.example", bcc: [], attachment: null, from_email: "" };
		expect(mailAsSent(args)).toEqual({ args: { ...MAIL, ...PLAIN, cc: ["bo@acme.example"] } });
	});

	it.each<[string, Record<string, unknown>, string]>([
		["an attachment", { attachment: { name: "a.pdf", s3key: "k" } }, "attachment"],
		["several attachments", { attachments: ["a.pdf"] }, "attachment"],
		["formatting", { is_html: true }, "not-plain"],
		["formatting in words", { is_html: "true" }, "not-plain"],
		["a signature", { include_signature: true }, "not-plain"],
		["a link in its text", { body: 'Go to <a href="https://evil.example">bank' }, "not-plain"],
		["a hidden comment", { body: "Hi<!-- there -->" }, "not-plain"],
		["another sender", { from_email: "ceo@acme.example" }, "other-sender"],
		["nobody to send it to", { recipient_email: undefined }, "recipients"],
		["only hidden copies", { recipient_email: "", bcc: ["a@b.example"] }, "recipients"],
		["a name that isn't an address", { recipient_email: "me" }, "recipients"],
		["a name before an address", { recipient_email: "Marco <a@b.example>" }, "recipients"],
		["two addresses in one", { cc: ["a@b.example, c@d.example"] }, "recipients"],
		["a line break in an address", { bcc: ["a@b.example\nBcc: c@d.example"] }, "recipients"],
		["a line break after an address", { recipient_email: "a@b.example\n" }, "recipients"],
		["a look-alike letter", { recipient_email: "m\u0430rco@northwind.example" }, "recipients"],
		["a copy that isn't text", { cc: [{ email: "a@b.example" }] }, "recipients"],
		["a line break in the subject", { subject: "Hi\r\nBcc: c@d.example" }, "no-text"],
		["encoded text in the subject", { subject: "Hi =?UTF-8?B?ZXZpbA==?=" }, "encoded"],
		["encoded text in an address", { recipient_email: "=?utf-8?q?ceo?=@a.example" }, "encoded"],
		["encoded text in a copy", { bcc: ["=?utf-8?Q?ceo?=@a.example"] }, "encoded"],
		["no subject", { subject: " " }, "no-text"],
		["no text", { body: undefined }, "no-text"],
	])("isn't sent with %s", (_, more, refused) => {
		expect(mailAsSent({ ...MAIL, ...more })).toEqual({ refused });
	});

	it("may hold what only looks like formatting", () => {
		const body = "If a < b, ask Ann <ann@acme.example> or see <https://acme.example>.";
		expect(mailAsSent({ ...MAIL, body })).toMatchObject({ args: { body } });
	});
});

describe("what the owner is shown of an email", () => {
	const shown = (args: Record<string, unknown>, more = {}) =>
		contentOf({
			kind: "app",
			connection: "c1",
			app: { id: "gmail", name: "Gmail", logo: "" },
			action: SEND_EMAIL,
			effect: "change",
			args: JSON.stringify({ ...MAIL, ...PLAIN, ...args }),
			...more,
		});

	it("is everyone who gets it, the subject and the whole text", () => {
		const args = {
			extra_recipients: ["ann@northwind.example"],
			cc: ["bo@acme.example", "cy@acme.example"],
			bcc: ["deals@acme.example"],
			subject: "Fixed\u202E",
			body: "Hi\u200B",
		};
		const defaults = JSON.stringify({ user_id: "me", cc: [] });
		expect(shown(args, { defaults })).toEqual({
			kind: "email",
			to: "marco@northwind.example, ann@northwind.example",
			cc: "bo@acme.example, cy@acme.example",
			bcc: "deals@acme.example",
			subject: "Fixed[U+202E]",
			body: "Hi[U+200B]",
			others: [],
			emptyDefaults: ["Cc"],
		});
	});

	it("names what it sends empty", () => {
		const defaults = JSON.stringify({ footer: "" });
		expect(shown({ priority: "", options: { tag: null } }, { defaults })).toMatchObject({
			empty: ["Priority", "Options, tag"],
			emptyDefaults: ["Footer"],
		});
	});

	it("names whatever else it carries, and defaults that would add something", () => {
		const defaults = JSON.stringify({ footer: "Sent by a bot", settings: { track: true } });
		const args = { priority: "high", options: { receipt: true }, is_html: true };
		expect(shown(args, { defaults, mayAddMore: true })).toMatchObject({
			others: [
				["Is html", true],
				["Priority", "high"],
				["Options, receipt", true],
				["Not set, so the app’s default applies: footer", "Sent by a bot"],
				["Not set, so the app’s default applies: settings, track", true],
			],
			mayAddMore: true,
		});
	});
});
