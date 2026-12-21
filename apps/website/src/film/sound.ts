import type { Effect, Feeling, Speaker } from "./script.ts";

declare global {
	interface ImportMeta {
		glob<T>(
			pattern: string,
			options: { eager: true; query: string; import: string },
		): Record<string, T | undefined>;
	}
}

/** The recorded breaths may be used on a site but not passed on, so they are not in the repository.
    The film plays without them. */
const breaths = import.meta.glob<string>("./sounds/breathe*.mp3", {
	eager: true,
	query: "?url",
	import: "default",
});

const urls = {
	breatheIn: breaths["./sounds/breatheIn.mp3"],
	breatheOut: breaths["./sounds/breatheOut.mp3"],
	Alpinea: new URL("./sounds/Alpinea.wav", import.meta.url).href,
	Alpinee: new URL("./sounds/Alpinee.wav", import.meta.url).href,
	Alpineo: new URL("./sounds/Alpineo.wav", import.meta.url).href,
	Arcadea: new URL("./sounds/Arcadea.wav", import.meta.url).href,
	Arcadee: new URL("./sounds/Arcadee.wav", import.meta.url).href,
	Arcadeo: new URL("./sounds/Arcadeo.wav", import.meta.url).href,
	Biscuita: new URL("./sounds/Biscuita.wav", import.meta.url).href,
	Biscuite: new URL("./sounds/Biscuite.wav", import.meta.url).href,
	Biscuito: new URL("./sounds/Biscuito.wav", import.meta.url).href,
	Clovera: new URL("./sounds/Clovera.wav", import.meta.url).href,
	Clovere: new URL("./sounds/Clovere.wav", import.meta.url).href,
	Clovero: new URL("./sounds/Clovero.wav", import.meta.url).href,
	Couriera: new URL("./sounds/Couriera.wav", import.meta.url).href,
	Couriere: new URL("./sounds/Couriere.wav", import.meta.url).href,
	Couriero: new URL("./sounds/Couriero.wav", import.meta.url).href,
	Dittoa: new URL("./sounds/Dittoa.wav", import.meta.url).href,
	Dittobrokena: new URL("./sounds/Dittobrokena.wav", import.meta.url).href,
	Dittobrokene: new URL("./sounds/Dittobrokene.wav", import.meta.url).href,
	Dittobrokeno: new URL("./sounds/Dittobrokeno.wav", import.meta.url).href,
	Dittoe: new URL("./sounds/Dittoe.wav", import.meta.url).href,
	Dittoo: new URL("./sounds/Dittoo.wav", import.meta.url).href,
	Dittoragea: new URL("./sounds/Dittoragea.wav", import.meta.url).href,
	Dittoragee: new URL("./sounds/Dittoragee.wav", import.meta.url).href,
	Dittorageo: new URL("./sounds/Dittorageo.wav", import.meta.url).href,
	Dittoworrieda: new URL("./sounds/Dittoworrieda.wav", import.meta.url).href,
	Dittoworriede: new URL("./sounds/Dittoworriede.wav", import.meta.url).href,
	Dittoworriedo: new URL("./sounds/Dittoworriedo.wav", import.meta.url).href,
	Koia: new URL("./sounds/Koia.wav", import.meta.url).href,
	Koie: new URL("./sounds/Koie.wav", import.meta.url).href,
	Koio: new URL("./sounds/Koio.wav", import.meta.url).href,
	Lunaa: new URL("./sounds/Lunaa.wav", import.meta.url).href,
	Lunae: new URL("./sounds/Lunae.wav", import.meta.url).href,
	Lunao: new URL("./sounds/Lunao.wav", import.meta.url).href,
	Sakuraa: new URL("./sounds/Sakuraa.wav", import.meta.url).href,
	Sakurae: new URL("./sounds/Sakurae.wav", import.meta.url).href,
	Sakurao: new URL("./sounds/Sakurao.wav", import.meta.url).href,
	Youa: new URL("./sounds/Youa.wav", import.meta.url).href,
	Youe: new URL("./sounds/Youe.wav", import.meta.url).href,
	Youo: new URL("./sounds/Youo.wav", import.meta.url).href,
	done: new URL("./sounds/done.wav", import.meta.url).href,
	finale: new URL("./sounds/finale.wav", import.meta.url).href,
	flop0: new URL("./sounds/flop0.wav", import.meta.url).href,
	flop1: new URL("./sounds/flop1.wav", import.meta.url).href,
	flop2: new URL("./sounds/flop2.wav", import.meta.url).href,
	heartbeat: new URL("./sounds/heartbeat.wav", import.meta.url).href,
	morning: new URL("./sounds/morning.wav", import.meta.url).href,
	send: new URL("./sounds/send.wav", import.meta.url).href,
	slam: new URL("./sounds/slam.wav", import.meta.url).href,
};

type Sample = keyof typeof urls;
const files = new Map<Sample, Promise<ArrayBuffer | undefined>>();
let loading: Promise<unknown> | undefined;

export function loadSounds(): Promise<unknown> {
	if (!loading) {
		for (const name of Object.keys(urls) as Sample[]) {
			const url = urls[name];
			if (!url) continue;
			files.set(
				name,
				fetch(url)
					.then((response) => (response.ok ? response.arrayBuffer() : undefined))
					.catch(() => undefined),
			);
		}
		loading = Promise.all(files.values());
	}
	return loading;
}

const feelings = {
	calm: { pitch: 0, gain: 1, gap: 0.133, bend: -0.6 },
	busy: { pitch: 2, gain: 1.04, gap: 0.097, bend: 0.45 },
	worried: { pitch: 3, gain: 0.87, gap: 0.153, bend: 1 },
	broken: { pitch: -3, gain: 0.78, gap: 0.274, bend: -1 },
	rage: { pitch: 4, gain: 1.84, gap: 0.108, bend: 1.6 },
	proud: { pitch: 1, gain: 1.09, gap: 0.158, bend: 1.5 },
} satisfies Record<Feeling, { pitch: number; gain: number; gap: number; bend: number }>;

const ratio = (steps: number) => 2 ** (steps / 12);
const vary = (amount: number) => (2 * Math.random() - 1) * amount;
const scale = [0, 2, 4, 7, 9, 12, 16, 19];
const level = 0.31;

export function createSound() {
	const context = new AudioContext();
	const buffers = new Map<Sample, AudioBuffer>();
	void loadSounds();
	for (const [name, file] of files) {
		// Decoding detaches its input. Keep the cached bytes for subsequent screenings.
		void file
			.then(async (bytes) => {
				if (bytes) buffers.set(name, await context.decodeAudioData(bytes.slice(0)));
			})
			.catch(() => undefined);
	}

	const master = context.createGain();
	master.gain.value = level;
	const limiter = context.createDynamicsCompressor();
	limiter.threshold.value = -8;
	limiter.knee.value = 5;
	limiter.attack.value = 0.001;
	limiter.release.value = 0.12;
	limiter.ratio.value = 18;
	const ceiling = context.createWaveShaper();
	ceiling.curve = new Float32Array([-0.94, 0, 0.94]);
	master.connect(limiter).connect(ceiling).connect(context.destination);

	function play(name: Sample, volume: number, steps = 0, delay = 0, bend = 0) {
		const buffer = buffers.get(name);
		if (!buffer) return;
		const source = context.createBufferSource();
		const gain = context.createGain();
		const at = context.currentTime + delay;
		source.buffer = buffer;
		gain.gain.value = volume * (1 + vary(0.055));
		source.playbackRate.setValueAtTime(ratio(steps), at);
		if (bend) {
			const end = at + (0.77 * buffer.duration) / ratio(steps);
			source.playbackRate.exponentialRampToValueAtTime(ratio(steps + bend), end);
		}
		source.connect(gain).connect(master);
		source.start(at);
	}

	let next = 0;
	let lastSpeaker: Speaker | undefined;
	let lastProgress = 0;
	function speak(
		letter: string,
		who: Speaker,
		feeling: Feeling,
		progress: number,
		question: boolean,
	) {
		if (!/[a-z]/i.test(letter)) return;
		const now = context.currentTime;
		if (lastSpeaker === who && progress >= lastProgress && now < next) return;
		lastSpeaker = who;
		lastProgress = progress;
		const { pitch, gain, gap, bend } = feelings[feeling];
		next = now + gap * (1 + vary(0.09));
		const vowel = /[ou]/i.test(letter)
			? "o"
			: /[eiy]/i.test(letter)
				? "e"
				: /a/i.test(letter)
					? "a"
					: Math.random() < 0.5
						? "o"
						: "a";
		const take =
			who === "Ditto" && (feeling === "worried" || feeling === "broken" || feeling === "rage")
				? feeling
				: "";
		const sample: Sample = who === "Ditto" ? `Ditto${take}${vowel}` : `${who}${vowel}`;
		const rise = question ? Math.max(0, (progress - 0.7) / 0.3) : 0;
		const contour = feeling === "rage" ? 2 * progress : 0.8 - 1.6 * progress;
		const jitter = feeling === "worried" ? 1.6 : 0.72;
		play(sample, gain, pitch + contour + vary(jitter) + rise * 5, 0, bend + rise * 4);
	}

	let flop = 0;
	return {
		speak,
		/** `delay` is in seconds. */
		effect(name: Effect, delay = 0) {
			const gain = {
				heartbeat: 1.32,
				slam: 1.32,
				morning: 0.86,
				finale: 1,
				breatheIn: 1.5,
				breatheOut: 1.5,
			};
			play(name, gain[name], name.startsWith("breathe") ? 0 : vary(0.045), delay);
		},
		send(loud: boolean) {
			play("send", loud ? 1.45 : 1, (loud ? 5 : 0) + vary(0.07));
		},
		done(streak: number) {
			const index = streak % scale.length;
			play("done", 1 + index * 0.035, (scale[index] ?? 0) + vary(0.035));
			if (index === 7) {
				play("done", 0.86, 4, 0.055);
				play("done", 1.05, 12, 0.12);
				play("done", 0.8, -12, 0.12);
			}
		},
		trouble() {
			flop = (flop + (Math.random() < 0.5 ? 1 : 2)) % 3;
			play(flop === 0 ? "flop0" : flop === 1 ? "flop1" : "flop2", 1.07, vary(0.18));
		},
		mute(muted: boolean) {
			master.gain.setTargetAtTime(muted ? 0 : level, context.currentTime, 0.02);
		},
		pause: () => void context.suspend(),
		resume: () => void context.resume(),
		close: () => void context.close(),
	};
}
export type Sound = ReturnType<typeof createSound>;
