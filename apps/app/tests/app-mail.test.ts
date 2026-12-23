import { describe, expect, it } from "vite-plus/test";

import { shaped } from "../src/app-results.ts";

const read = (data: unknown, who?: string) => {
	const answer = shaped("gmail", data, who);
	return answer === null ? null : (JSON.parse(answer) as unknown);
};

const email = {
	messageId: "19c0",
	threadId: "19bf",
	subject: "Launch",
	sender: "Ann <ann@example.com>",
	to: "ada@example.com",
	messageTimestamp: "2026-12-22T09:00:00Z",
	labelIds: ["INBOX"],
	messageText: "It ships on Friday.",
	preview: { body: "It ships" },
	payload: {
		mimeType: "multipart/mixed",
		headers: [
			{ name: "Received", value: "by 2002:a05" },
			{ name: "CC", value: "Bo <bo@example.com>" },
		],
		parts: [{ filename: "plan.pdf", mimeType: "application/pdf", body: { attachmentId: "A1" } }],
	},
	attachmentList: [{ filename: "plan.pdf", attachmentId: "A1", s3url: "https://files.example/s" }],
	display_url: "https://mail.google.com/mail/u/0/#inbox/19c0",
};

const inShort = {
	messageId: "19c0",
	threadId: "19bf",
	from: "Ann <ann@example.com>",
	to: "ada@example.com",
	cc: "Bo <bo@example.com>",
	date: "2026-12-22T09:00:00Z",
	subject: "Launch",
	link: "https://mail.google.com/mail/u/0/#inbox/19c0",
	attachments: ["plan.pdf"],
	text: "It ships on Friday.",
};

const textIn = (more: Record<string, unknown>) =>
	(read({ ...email, ...more }) as { text?: string }).text;

describe("what a bot sees of an email", () => {
	it("is who, when, what about, the text and a link, and only the names of attachments", () => {
		expect(read({ messages: [email], nextPageToken: "", resultSizeEstimate: 1 })).toEqual({
			messages: [inShort],
		});
		expect(read(email)).toEqual(inShort);
	});

	it("keeps the way to the next page", () => {
		expect(read({ messages: [email], nextPageToken: "NEXT" })).toMatchObject({
			nextPageToken: "NEXT",
		});
		expect(read({ messages: [], nextPageToken: "NEXT" })).toEqual({ nextPageToken: "NEXT" });
	});

	it("cuts long texts in a list, says so, and gives one email whole", () => {
		const long = { ...email, messageText: `${"a".repeat(2_999)}😀${"b".repeat(9_000)}` };
		const { messages } = read({ messages: [long, email] }) as { messages: object[] };
		expect(messages).toEqual([
			{
				...inShort,
				text: "a".repeat(2_999),
				textGoesOn: "Fetch this email alone, by its messageId, for the whole text",
			},
			inShort,
		]);
		expect(read(long)).toEqual({ ...inShort, text: long.messageText });
	});

	it("reads formatted text as plain text", () => {
		const html = `<!DOCTYPE html><html><head><title>T</title><style>p > a { color: red }</style></head>
			<body><!-- <p>note</p> --><p>Hello&nbsp;Ada &amp;amp; Bo,</p><div>5 &lt; 6 &#8364;<br/>Bye</div>
			<script>if (1 < 2) go()</script></body></html>`;
		expect(textIn({ messageText: html })).toBe("Hello Ada &amp; Bo,\n\n5 < 6 €\nBye");
	});

	it("leaves plain text with angle brackets alone", () => {
		const text = "<https://example.com> says a < b and List<string>";
		expect(textIn({ messageText: text })).toBe(text);
	});

	it("reads an email that comes as Gmail sends it, such as in a draft", () => {
		const headers = Object.entries({ From: "a@x.com", To: "b@x.com", Subject: "Hi", Date: "Tue" });
		const message = {
			id: "m1",
			threadId: "t1",
			payload: { headers: headers.map(([name, value]) => ({ name, value })) },
		};
		expect(read({ drafts: [{ id: "d1", message }] })).toEqual({
			drafts: [
				{
					id: "d1",
					message: {
						messageId: "m1",
						threadId: "t1",
						from: "a@x.com",
						to: "b@x.com",
						subject: "Hi",
						date: "Tue",
					},
				},
			],
		});
	});

	it("tells a search without a hit as nothing found", () => {
		const hint = "No messages found. Check your dates.";
		expect(
			read({
				messages: [],
				nextPageToken: "",
				resultSizeEstimate: 0,
				composio_execution_message: hint,
			}),
		).toBeNull();
	});

	it("links to the mailbox it came from, whichever Google account the browser opens first", () => {
		const linkFor = (who?: string, display_url = email.display_url) =>
			(read({ ...email, display_url }, who) as { link: string }).link;
		expect(linkFor("ada+work@example.com")).toBe(
			"https://mail.google.com/mail/?authuser=ada%2Bwork%40example.com#inbox/19c0",
		);
		expect(linkFor("Ada")).toBe(email.display_url);
		expect(linkFor()).toBe(email.display_url);
		const elsewhere = "https://mail.google.com.example/mail/u/0/#inbox/19c0";
		expect(linkFor("ada@example.com", elsewhere)).toBe(elsewhere);
	});

	it("reads a hostile page of unclosed tags without stalling", () => {
		const began = Date.now();
		for (const piece of [
			"<style><!--",
			'<a href="',
			"<a title='",
			"<title",
			"</a>",
			"&#",
			"<!--",
		]) {
			textIn({ messageText: `<html>${piece.repeat(300_000)}` });
		}
		expect(Date.now() - began).toBeLessThan(3_000);
	});
});

const part = (mimeType: string, bytes: string | Uint8Array, charset?: string) => ({
	mimeType,
	filename: "",
	...(charset && {
		headers: [{ name: "Content-Type", value: `${mimeType}; charset="${charset}"; format=flowed` }],
	}),
	body: { data: Buffer.from(bytes).toString("base64url") },
});

const joined = (kind: string, ...parts: object[]) => ({ mimeType: `multipart/${kind}`, parts });

const textOf = (payload: object, messageText = "") => textIn({ messageText, payload });

const html = (body: string) => textOf(part("text/html", body));

describe("the text of an email's parts", () => {
	it.each([
		["ISO-8859-1", Buffer.from("Grüße, Zoë", "latin1"), "Grüße, Zoë"],
		["windows-1252", Uint8Array.of(0x93, 0x48, 0x69, 0x94, 0x20, 0x80, 0x35), "“Hi” €5"],
		["koi8-r", Uint8Array.of(0xf0, 0xd2, 0xc9, 0xd7, 0xc5, 0xd4), "Привет"],
		["Shift_JIS", Uint8Array.of(0x93, 0xfa, 0x96, 0x7b), "日本"],
		["iso-2022-jp", Buffer.from("\u001B$BF|K\\\u001B(B"), "日本"],
		["utf-8", Buffer.from("Grüße 😀"), "Grüße 😀"],
	])("is decoded as %s when it says so", (charset, bytes, text) => {
		expect(textOf(part("text/plain", bytes, charset))).toBe(text);
	});

	it.each([
		["already converted to UTF-8", "iso-8859-1", Buffer.from("Grüße")],
		["in a charset nobody knows", "x-unknown", Buffer.from("Grüße", "latin1")],
		["without a charset", undefined, Buffer.from("Grüße", "latin1")],
	])("is still readable when it is %s", (_, charset, bytes) => {
		expect(textOf(part("text/plain", bytes, charset))).toBe("Grüße");
	});

	it("is plain or formatted by its type, whatever it contains", () => {
		const code = "<p>Wrap it</p> in <br> and </div>, &amp; keep\n    the indent";
		expect(textOf(part("text/plain", code))).toBe(code);
		expect(textIn({ messageText: code, payload: null })).toBe(code);
		expect(html("Fish &amp; chips")).toBe("Fish & chips");
		const withoutData = { mimeType: "text/html", body: { size: 9, attachmentId: "A" } };
		expect(textOf(withoutData, "<p>Hi <b>A</b>da</p>")).toBe("Hi Ada");
	});

	it("holds every part in order, but no attached file", () => {
		const file = { ...part("text/plain", "LOG"), filename: "log.txt" };
		const unnamed = {
			...part("text/plain", "HIDDEN"),
			headers: [{ name: "Content-Disposition", value: "attachment" }],
		};
		const both = joined(
			"alternative",
			part("text/plain", "First, in plain text."),
			joined("related", part("text/html", "<p>First, in plain text.</p>")),
		);
		const mixed = joined(
			"mixed",
			both,
			file,
			part("text/html", "<p>Second</p>"),
			unnamed,
			part("text/plain", "-- \nThe list"),
		);
		expect(textOf(mixed, "First, in plain text.")).toBe(
			"First, in plain text.\n\nSecond\n\n--\nThe list",
		);
	});

	it.each([
		["View this email in your browser: https://x.example/1", "<p>Your code is 1234</p>"],
		["Your mail client does not support HTML.", "<p>Lunch at 1?</p>"],
		["Big news", `<p>Big news</p><p>${"It ships on Friday. ".repeat(20)}</p>`],
	])("is the formatted one when the plain one is a stub: %s", (stub, formatted) => {
		const text = textOf(
			joined("alternative", part("text/plain", stub), part("text/html", formatted)),
		);
		expect(text).toContain(/<p>([^<]+)<\/p>$/.exec(formatted)?.[1]?.trim());
	});

	it("is the plain one when that says it all, or the formatted one shows nothing", () => {
		const plain = part("text/plain", "It ships on Friday. See https://x.example/plan");
		const alternatives = (formatted: string) =>
			textOf(joined("alternative", plain, part("text/html", formatted)));
		const said = "It ships on Friday. See https://x.example/plan";
		expect(alternatives("<p>It ships on Friday. See <a href='https://x.example/plan'>it</a>")).toBe(
			said,
		);
		expect(alternatives("<img src='https://x.example/pixel'>")).toBe(said);
	});

	it("takes the longer text when a part came without its content", () => {
		const missing = { mimeType: "text/plain", body: { size: 90_000, attachmentId: "A" } };
		const mixed = joined("mixed", missing, part("text/plain", "Footer"));
		expect(textOf(mixed, "The long text itself")).toBe("The long text itself");
	});
});

describe("a formatted email as text", () => {
	it.each([
		[
			'<a href="https://x.example/a?b=1&amp;c=2">Pay now</a>.',
			"Pay now (https://x.example/a?b=1&c=2).",
		],
		[
			"<a href=https://evil.example>https://bank.example</a>",
			"https://bank.example (https://evil.example)",
		],
		['<a href="https://x.example/">x.example</a> next', "x.example next"],
		['<a href="mailto:ann@x.example">ann@x.example</a>', "ann@x.example"],
		[
			'<a href="https://x.example/1"><img alt="Confirm" src="b.png"></a>',
			"Confirm (https://x.example/1)",
		],
		['<a href="https://x.example/1"><img src="b.png"></a>', "(https://x.example/1)"],
		['<a title="5 > 4" href="https://x.example/1">More</a>', "More (https://x.example/1)"],
		['<a href="#top">Up</a> <a name="top">Top</a>', "Up Top"],
	])("keeps the address of a link: %s", (body, text) => {
		expect(html(body)).toBe(text);
	});

	it.each([
		["caf&eacute; &Eacute;cole &uuml;ber", "café École über"],
		["&copy; 2026 &bull; &pound;5 &times; 2 &rarr; &frac12; &trade;", "© 2026 • £5 × 2 → ½ ™"],
		["it&#146;s &#x2019; &#0; &nosuch; &AMP;", "it’s ’ \uFFFD &nosuch; &"],
		["&amp;eacute;", "&eacute;"],
	])("decodes %s", (body, text) => {
		expect(html(body)).toBe(text);
	});

	it("joins what the source only wraps, and keeps words whole", () => {
		expect(
			html("<p>It ships\n\ton <b>F</b>riday</p><table><tr><td>A</td><td>B</td></tr></table>"),
		).toBe("It ships on Friday\n\nA B");
	});

	it("shows a page whose head is never closed", () => {
		expect(html("<html><head><title>T</title><body>Hello</body>")).toBe("Hello");
	});
});

const CUT =
	"Too long or too deeply nested to read whole, so some of this email's text may be missing";

describe("an email made to stall or crash the reader", () => {
	it.each<[string, () => string]>([
		["a long attribute name", () => `<a ${"b".repeat(400_000)}>Hi</a>`],
		[
			"long names and spaces",
			() => `<a ${`${"b".repeat(1_000)}${" ".repeat(1_000)}`.repeat(200)}>Hi</a>`,
		],
		[
			"spaces inside a link",
			() => `<a href="https://x.example/1">Hi${"&nbsp;".repeat(150_000)}!</a>`,
		],
		["unclosed styles", () => "<style>Hi".repeat(100_000)],
		["unclosed comments", () => "<!--Hi".repeat(150_000)],
		["quotes that never close", () => `<a ${`b='c="`.repeat(100_000)}>Hi</a>`],
		["many links", () => `<a href="https://x.example/1">Hi`.repeat(30_000)],
	])("is read quickly with %s", { timeout: 120_000 }, (_, body) => {
		const page = part("text/html", body());
		const began = performance.now();
		expect(textOf(page)).toContain("Hi");
		expect(textOf(joined("alternative", part("text/plain", "Hi there"), page))).toContain("Hi");
		expect(performance.now() - began).toBeLessThan(10_000);
	});

	it("says so when it is too long to read whole", () => {
		const long = part("text/plain", `START${"a".repeat(1_500_000)}END`);
		const alone = read({ ...email, messageText: "", payload: long }) as Record<string, string>;
		expect(alone.text).toMatch(/^STARTa+$/);
		expect(alone.textIsCut).toBe(CUT);
		const given = { ...email, messageText: `START${"a".repeat(1_500_000)}`, payload: null };
		expect(read(given)).toMatchObject({ textIsCut: CUT });
		const [listed] = (read({ messages: [given] }) as { messages: object[] }).messages;
		expect(listed).toMatchObject({ textIsCut: CUT });
	});

	it("says so when it is nested too deeply, and gives the rest", () => {
		let deep: object = part("text/plain", "DEEP");
		for (let level = 0; level < 5_000; level += 1) deep = joined("mixed", deep);
		const payload = joined("mixed", part("text/plain", "Hello"), deep);
		const seen = read({ ...email, messageText: "", payload });
		expect(seen).toMatchObject({ text: "Hello", textIsCut: CUT });
	});
});

describe("text that must not get lost", () => {
	it.each(["<style>", "<title>", "<script>", "<!--"])(
		"shows what follows an unclosed %s",
		(opened) => {
			expect(html(`<p>Before</p>${opened}<p>After</p>`)).toBe("Before\n\nAfter");
		},
	);

	it("adds the links only the formatted version has to the plain one", () => {
		const said =
			"Pay by Friday at https://x.example/pay. Ask ann@x.example or see <https://x.example/a>.";
		const formatted = `<p>Pay by Friday <a href="https://x.example/pay">here</a>.
			Ask <a href="mailto:ann@x.example">Ann</a> or see <a href="https://x.example/a">this</a>.
			<a href="https://x.example/p">Terms</a> <a href="https://x.example/p">Terms</a></p>`;
		const both = joined(
			"alternative",
			part("text/plain", said),
			joined("related", part("text/html", formatted)),
		);
		expect(textOf(both)).toBe(
			`${said}\n\nLinks only in the formatted version:\nTerms (https://x.example/p)`,
		);
	});
});

describe("less common ways to name a charset", () => {
	const utf16 = (text: string, isBigEndian: boolean) => {
		const bytes = Buffer.from(text, "utf16le");
		return isBigEndian ? bytes.swap16() : bytes;
	};

	it("reads one in single quotes", () => {
		const headers = [{ name: "Content-Type", value: "text/plain; charset='koi8-r'" }];
		const bytes = Uint8Array.of(0xf0, 0xd2, 0xc9, 0xd7, 0xc5, 0xd4);
		expect(textOf({ ...part("text/plain", bytes), headers })).toBe("Привет");
	});

	it.each([
		["utf-16", "\uFEFF", false],
		["utf-16", "\uFEFF", true],
		["UTF-16", "", false],
		["UTF-16", "", true],
		["utf-16le", "", false],
		["utf-16be", "", true],
	])("reads %s, starting with “%s”, big-endian: %s", (charset, mark, isBigEndian) => {
		const bytes = utf16(`${mark}Hi Zoë, 日本`, isBigEndian);
		expect(textOf(part("text/plain", bytes, charset))).toBe("Hi Zoë, 日本");
	});
});
