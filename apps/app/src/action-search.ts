interface Named {
	slug: string;
	name: string;
	description: string;
}

const FILLER = new Set(
	"a all an and any are as at by for from has have i in into is it its me my of on or our some that the their them these this those to us was what when where which who with you your".split(
		" ",
	),
);
const TOO_COMMON_TO_SEARCH_ALONE = new Set(
	"create delete details fetch find get information list read repo repository retrieve search send show update user".split(
		" ",
	),
);
const NEARLY_EVERY_NAME_HAS = new Set(["get", "list", "repo", "repository"]);
const WORDS_SEARCHED = 6;
const IN_THE_NAME = 4;
const NOT_ASKED_FOR = 0.5;

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];

function rootOf(word: string): string {
	if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
	return word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

function meaningful(query: string, app: string): string[] {
	const kept = wordsOf(query).filter((word) => !FILLER.has(word) && word !== app);
	return [...new Set(kept)].slice(0, WORDS_SEARCHED);
}

export function phraseOf(query: string, app: string): string {
	return meaningful(query, app).join(" ") || query;
}

export function wordsToSearchAlone(query: string, app: string): string[] {
	return meaningful(query, app).filter((word) => !TOO_COMMON_TO_SEARCH_ALONE.has(word));
}

export function bestFirst<Action extends Named>(
	found: readonly Action[],
	query: string,
	app: string,
): Action[] {
	const asked = meaningful(query, app).map(rootOf);
	const unique = [...new Map(found.map((action) => [action.slug, action])).values()];
	const read = unique.map((action) => ({
		action,
		title: new Set(wordsOf(action.slug).map(rootOf)),
		text: new Set(wordsOf(`${action.name} ${action.description}`).map(rootOf)),
	}));
	const rarity = new Map(
		asked.map((word) => {
			const having = read.filter(({ title, text }) => title.has(word) || text.has(word)).length;
			return [word, Math.log(1 + unique.length / (1 + having))];
		}),
	);
	const fit = ({ title, text }: (typeof read)[number]) => {
		const matched = asked.reduce((sum, word) => {
			const strength = title.has(word) ? IN_THE_NAME : text.has(word) ? 1 : 0;
			return sum + strength * (rarity.get(word) ?? 0);
		}, 0);
		const extra = [...title].filter(
			(word) =>
				word !== app &&
				!FILLER.has(word) &&
				!NEARLY_EVERY_NAME_HAS.has(word) &&
				!asked.includes(word),
		);
		return matched - extra.length * NOT_ASKED_FOR;
	};
	return read
		.map((each) => ({ action: each.action, fit: fit(each) }))
		.sort((one, other) => other.fit - one.fit)
		.map(({ action }) => action);
}
