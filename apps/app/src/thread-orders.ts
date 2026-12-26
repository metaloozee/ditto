import type { Member } from "./workspace-rpc.ts";

const EVERYONE = /(?<![\p{L}\p{N}])@(?:everyone|all)(?![\p{L}\p{N}])/iu;
const STOP =
	/^(?:(?:ok(?:ay)?|please|hey|no|wait)[\s,.!]+)*stop(?:[\s,]+(?:it|this|that|now|please|everyone|all))*[\s.!]*$/i;

const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const calls = (text: string, name: string) =>
	new RegExp(`(?<![\\p{L}\\p{N}])@${escaped(name)}(?![\\p{L}\\p{N}])`, "iu").test(text);

const names = (text: string, name: string) =>
	new RegExp(`(?<![\\p{L}\\p{N}@])${escaped(name)}(?![\\p{L}\\p{N}])`, "u").test(text);

export const isStopOrder = (text: string): boolean => STOP.test(text.trim());

export function whoAnswersOwner(
	text: string,
	members: readonly Member[],
	isLead: (bot: string) => boolean,
): Member[] {
	if (EVERYONE.test(text)) return [...members];
	const called = members.filter(({ name }) => calls(text, name));
	if (called.length) return called;
	const named = members.filter(({ name }) => names(text, name));
	if (named.length) return named;
	return [members.find(({ id }) => isLead(id)) ?? members[0]].flatMap((each) => each ?? []);
}

export const whoAnswersBot = (text: string, from: string, members: readonly Member[]): Member[] =>
	members.filter(({ id, name }) => id !== from && calls(text, name));
