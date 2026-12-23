export const SEND_EMAIL = "GMAIL_SEND_EMAIL";

export type UnsendableMail =
	| "attachment"
	| "not-plain"
	| "other-sender"
	| "recipients"
	| "no-text"
	| "encoded";

type Arguments = Record<string, unknown>;

const NAMES_AN_ATTACHMENT = /attach/i;
const ONE_ADDRESS = /^[\w.!#$%&'*+/=?^`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const MARKUP = /<\/?[a-z][a-z0-9-]*([\s/>]|$)|<[!?]/i;
const BREAKS_A_LINE = /[\p{Cc}\u2028\u2029]/u;

const ENCODED_WORD = /=\?[^?]*\?[bq]\?/i;

const isEmpty = (value: unknown) =>
	value === null ||
	value === undefined ||
	value === "" ||
	(Array.isArray(value) && value.length === 0);

const isText = (value: unknown): value is string =>
	typeof value === "string" && value.trim() !== "";

const isOneAddress = (value: unknown) => typeof value === "string" && ONE_ADDRESS.test(value);

const readsOtherwiseInAMailApp = (value: unknown) =>
	typeof value === "string" && ENCODED_WORD.test(value);

const isOff = (value: unknown) => value === undefined || value === false;

export function mailAsSent(args: Arguments): { args: Arguments } | { refused: UnsendableMail } {
	const given = Object.fromEntries(Object.entries(args).filter(([, value]) => !isEmpty(value)));
	if (Object.keys(given).some((name) => NAMES_AN_ATTACHMENT.test(name))) {
		return { refused: "attachment" };
	}
	const { recipient_email: to, from_email: from, subject, body } = given;
	if (from !== undefined) return { refused: "other-sender" };
	const copies = Object.fromEntries(
		["extra_recipients", "cc", "bcc"].flatMap((name) =>
			name in given ? [[name, [given[name]].flat()]] : [],
		),
	);
	if ([to, ...Object.values(copies).flat(), subject].some(readsOtherwiseInAMailApp)) {
		return { refused: "encoded" };
	}
	if (![to, ...Object.values(copies).flat()].every(isOneAddress)) return { refused: "recipients" };
	if (!isText(subject) || BREAKS_A_LINE.test(subject) || !isText(body)) {
		return { refused: "no-text" };
	}
	if (!isOff(given.is_html) || !isOff(given.include_signature) || MARKUP.test(body)) {
		return { refused: "not-plain" };
	}
	return { args: { ...given, ...copies, is_html: false, include_signature: false } };
}

export const argumentsAsSent = (action: string, args: Arguments): ReturnType<typeof mailAsSent> =>
	action === SEND_EMAIL ? mailAsSent(args) : { args };
