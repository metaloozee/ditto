import type { Speaker } from "./film/script.ts";

export type Art =
	| "night"
	| "wallet"
	| "coin"
	| "cloud"
	| "plugs"
	| "code"
	| "calendar"
	| "barrier"
	| "upside"
	| "clock"
	| "tests"
	| "star";

type Who = Exclude<Speaker, "You">;
export type Fact = { who: Who; say: string; art: Art };

/** Each bot's color, dark enough for the light text on its bubble. */
export const FILLS: Record<Who, string> = {
	Clover: "#1f7040",
	Luna: "#6741ab",
	Alpine: "#b0432b",
	Koi: "#17707a",
	Courier: "#8f5a10",
	Biscuit: "#7d4f2a",
	Arcade: "#a82c78",
	Sakura: "#b23f63",
	Ditto: "#2f55c8",
};

/** Every line has to stay true. The numbers only grow, so "more than" does not go stale. */
export const FACTS: readonly Fact[] = [
	{
		who: "Clover",
		art: "code",
		say: "I'm open source, MIT license. Read all of me, embarrassing parts included.",
	},
	{
		who: "Courier",
		art: "coin",
		say: "Host your own on Cloudflare from $5 a month. Heavy use and AI cost extra.",
	},
	{
		who: "Ditto",
		art: "night",
		say: "One developer maintains all of this. The rest of the team is bots.",
	},
	{ who: "Arcade", art: "wallet", say: "Not backed by Y Combinator. This wallet is decorative." },
	{ who: "Luna", art: "cloud", say: "We live in the cloud. Your laptop can take the day off." },
	{ who: "Alpine", art: "plugs", say: "No AI lab owns us. You pick the model." },
	{
		who: "Sakura",
		art: "star",
		say: "We had zero GitHub stars when I wrote this. You could be the first!",
	},
	{
		who: "Koi",
		art: "calendar",
		say: "More than 1,000 changes since June. Over 140 of them on a Sunday.",
	},
	{
		who: "Biscuit",
		art: "clock",
		say: "Our busiest hour is 7\u00a0p.m. Dinner can wait. I can't.",
	},
	{
		who: "Clover",
		art: "tests",
		say: "More than 16,000 lines of code only check the other code. Trust issues.",
	},
	{ who: "Koi", art: "upside", say: "The calendar is the right way up now. Please stop asking." },
	{ who: "Ditto", art: "barrier", say: "Still under development. So is the developer." },
];
