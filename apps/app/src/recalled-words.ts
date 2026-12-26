const COMMON = new Set(
	"about after again always because before being could every first from have into never other owner prefer prefers preferred should since some something than that their them then there these they thing things this those through until wants were what when where which while will with without would your".split(
		" ",
	),
);

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

const isShortLatinWord = (word: string) => word.length <= 3 && /^\p{Script=Latin}+$/u.test(word);

const wordsIn = (text: string) =>
	new Set(
		[...segmenter.segment(text.toLowerCase())].flatMap(({ segment, isWordLike }) =>
			isWordLike && !isShortLatinWord(segment) && !COMMON.has(segment) ? [segment] : [],
		),
	);

export function repeatsWhatOnlyRecalled(text: string, owner: string, recalled: string): boolean {
	const said = wordsIn(owner);
	const heard = wordsIn(recalled);
	return [...wordsIn(text)].some((word) => heard.has(word) && !said.has(word));
}
