export const MOODS = [
	"neutral",
	"happy",
	"love",
	"surprised",
	"wink",
	"angry",
	"sad",
	"dizzy",
	"sleepy",
] as const;
export type Mood = (typeof MOODS)[number];

export const CREW = [
	"Clover",
	"Luna",
	"Alpine",
	"Koi",
	"Courier",
	"Biscuit",
	"Arcade",
	"Sakura",
] as const;
export type Bot = (typeof CREW)[number];
/** The color of each bot's name in the chat. */
export const COLORS: Record<Bot, string> = {
	Clover: "#7fd69a",
	Luna: "#c3a0fa",
	Alpine: "#fa9a7e",
	Koi: "#66d6d6",
	Courier: "#f5b54a",
	Biscuit: "#e8b07a",
	Arcade: "#f585c2",
	Sakura: "#f9a9c2",
};
export type Speaker = Bot | "Ditto" | "You";
export type Feeling = "calm" | "busy" | "worried" | "broken" | "rage" | "proud";
export type Effect = "breatheIn" | "breatheOut" | "heartbeat" | "slam" | "morning" | "finale";

export type Cue = {
	who?: Speaker;
	say?: string;
	feeling?: Feeling;
	/** Ditto's face from this cue on. */
	face?: Mood;
	send?: readonly Bot[];
	done?: readonly Bot[];
	/** Work that comes back wrong and lands on Ditto's pile. */
	trouble?: readonly Bot[];
	/** The time of day when this cue starts. */
	hour?: number;
	/** Shows the finished website under the message. */
	gift?: true;
	/** Throws the whole pile back at the crew. */
	clear?: true;
	effect?: Effect;
	/** Milliseconds after the line is spoken, or the whole length of a silent cue. */
	hold?: number;
};

/** One day and one night. `hour` counts on past midnight, and the sky moves between the hours. */
export const film: readonly Cue[] = [
	{ hour: 7, effect: "morning", face: "neutral", hold: 900 },
	{ who: "You", say: "Can you build a booking site for my bakery?", hold: 700 },
	{ who: "You", say: "I'll be at work all day.", hold: 600 },
	{ who: "Ditto", say: "Of course. I'm on it.", face: "happy", hold: 900 },

	{
		hour: 9,
		who: "Ditto",
		say: "Clover, see what other bakeries do.",

		face: "neutral",
		send: ["Clover"],
		hold: 700,
	},
	{
		who: "Ditto",
		say: "Luna, write the pages. Koi, draw the calendar.",

		send: ["Luna", "Koi"],
		hold: 900,
	},
	{ hour: 11, done: ["Clover"], hold: 900 },
	{
		who: "Ditto",
		say: "Lovely work.",

		face: "happy",
		done: ["Luna"],
		hold: 900,
	},

	{
		hour: 13,
		who: "Ditto",
		say: "Biscuit, photos. Arcade, buttons. Courier, prices.",
		feeling: "busy",
		face: "neutral",
		send: ["Biscuit", "Arcade", "Courier", "Alpine", "Sakura"],
		hold: 800,
	},
	{ who: "Koi", say: "The calendar is upside down.", trouble: ["Koi"], hold: 800 },
	{
		who: "Biscuit",
		say: "I ate the photos.",

		face: "surprised",
		trouble: ["Biscuit"],
		hold: 900,
	},
	{
		hour: 16,
		who: "Arcade",
		say: "I added a boss fight!",
		feeling: "busy",
		trouble: ["Arcade"],
		hold: 800,
	},
	{ who: "Ditto", say: "Okay. One at a time.", feeling: "worried", face: "sad", hold: 700 },
	{
		who: "Courier",
		say: "Cakes now cost minus four dollars.",
		feeling: "busy",
		trouble: ["Courier", "Alpine"],
		hold: 700,
	},

	{ hour: 18.5, who: "You", say: "I'm home. How is it going?", hold: 600 },
	{
		who: "Ditto",
		say: "Great. Everything is great.",
		feeling: "worried",
		face: "dizzy",
		trouble: ["Luna", "Sakura"],
		hold: 900,
	},
	{ hour: 20, who: "You", say: "Good night, then.", hold: 700 },
	{
		who: "Luna",
		say: "I rewrote it as a poem.",
		feeling: "busy",
		trouble: ["Luna", "Koi", "Biscuit"],
		effect: "heartbeat",
		hold: 600,
	},
	{
		who: "Sakura",
		say: "Everything is pink now!",
		feeling: "busy",
		trouble: ["Sakura", "Arcade", "Clover"],
		effect: "heartbeat",
		hold: 600,
	},
	{
		hour: 23,
		who: "Ditto",
		say: "One... at... a...",
		feeling: "broken",
		trouble: ["Courier", "Alpine", "Koi", "Clover"],
		effect: "heartbeat",
		hold: 900,
	},

	{ face: "sleepy", hold: 800 },
	{ who: "Ditto", say: "Breathe in.", feeling: "worried", effect: "breatheIn", hold: 1700 },
	{ who: "Ditto", say: "Breathe out.", effect: "breatheOut", hold: 2300 },

	{
		hour: 25,
		who: "Ditto",
		say: "KOI! TURN IT THE RIGHT WAY UP!",
		feeling: "rage",
		face: "angry",
		send: ["Koi"],
		effect: "slam",
		hold: 700,
	},
	{
		who: "Ditto",
		say: "ARCADE! NO BOSS FIGHTS IN A BAKERY!",
		feeling: "rage",
		send: ["Arcade"],
		effect: "slam",
		hold: 700,
	},
	{
		who: "Ditto",
		say: "COURIER! CAKES COST MONEY!",
		feeling: "rage",
		send: ["Courier"],
		effect: "slam",
		hold: 700,
	},
	{
		who: "Ditto",
		say: "EVERYONE! FINISH IT!",
		feeling: "rage",
		clear: true,
		send: CREW,
		effect: "slam",
		hold: 1100,
	},

	{ hour: 27, done: ["Clover"], hold: 320 },
	{ done: ["Koi"], hold: 300 },
	{ done: ["Courier"], hold: 280 },
	{ done: ["Luna"], hold: 260 },
	{ done: ["Arcade"], hold: 240 },
	{ done: ["Alpine"], hold: 220 },
	{ done: ["Sakura"], hold: 200 },
	{ done: ["Biscuit"], hold: 1300 },

	{
		hour: 29.5,
		who: "Ditto",
		say: "There. Checked it twice.",
		feeling: "proud",
		face: "happy",
		hold: 1000,
	},
	{
		hour: 31,
		who: "You",
		say: "Good morning. Is it ready?",

		effect: "morning",
		hold: 700,
	},
	{
		who: "Ditto",
		say: "It's ready.",
		feeling: "proud",
		face: "love",
		gift: true,
		effect: "finale",
		hold: 3200,
	},
	{ hour: 32 },
];

/** The quiet version: work goes out, comes back and is checked, round and round. */
export const loop: readonly Cue[] = [
	{ face: "neutral", send: ["Luna"], hold: 1700 },
	{ send: ["Sakura"], hold: 1500 },
	{ face: "happy", done: ["Luna"], hold: 1700 },
	{ face: "neutral", send: ["Clover"], hold: 1300 },
	{ send: ["Arcade"], hold: 1500 },
	{ face: "happy", done: ["Sakura"], hold: 1800 },
	{ done: ["Clover"], hold: 1500 },
	{ done: ["Arcade"], hold: 2400 },
];

/** Characters a second. */
export const PACE: Record<Feeling, number> = {
	calm: 21,
	busy: 27,
	worried: 17,
	broken: 9,
	rage: 23,
	proud: 18,
};

/** How long the three dots show before a message. Nobody waits to shout. */
export function typingOf({ say, feeling }: Cue) {
	return say && feeling !== "rage" ? 420 : 0;
}

export function spokenOf({ say = "", feeling = "calm" }: Cue) {
	return (say.length / PACE[feeling]) * 1000;
}

export function lengthOf(cue: Cue) {
	return typingOf(cue) + spokenOf(cue) + (cue.hold ?? 0);
}

const hours = film.reduce<{ at: number; hour: number }[]>((found, { hour }, i) => {
	if (hour === undefined) return found;
	const at = film.slice(0, i).reduce((sum, cue) => sum + lengthOf(cue), 0);
	return [...found, { at, hour }];
}, []);

/** The time of day at a moment of the film, in milliseconds. */
export function hourAt(clock: number) {
	const next = hours.findIndex(({ at }) => at > clock);
	const [from, to] = [hours.at(next < 0 ? -1 : next - 1), hours[next]];
	if (!from) return 0;
	if (!to) return from.hour;
	return from.hour + ((to.hour - from.hour) * (clock - from.at)) / (to.at - from.at);
}
