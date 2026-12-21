// Renders the .wav files in sounds/. The two .mp3 files are recorded breaths.
import { mkdirSync, writeFileSync } from "node:fs";

const rate = 22050;
const tau = 2 * Math.PI;
const { sin, exp, min, max } = Math;
const note = (midi) => 440 * 2 ** ((midi - 69) / 12);
let seed = 371;
function noise() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2147483648 - 1;
}

// State-variable bandpass with a moving centre and constant peak gain.
function band() {
  let low = 0,
    mid = 0;
  return (x, hz, q) => {
    const g = Math.tan((Math.PI * hz) / rate);
    const b = (mid + g * (x - low)) / (1 + g * (g + 1 / q));
    low += 2 * g * b;
    mid = 2 * b - mid;
    return b / q;
  };
}

process.chdir(import.meta.dirname);
mkdirSync("sounds", { recursive: true });
function render(name, seconds, rms, draw) {
  const data = new Float64Array(Math.round(seconds * rate));
  function layer(start, duration, sample) {
    const offset = Math.round(start * rate);
    for (let i = 0; i < duration * rate && offset + i < data.length; i++) {
      const t = i / rate;
      data[offset + i] += sample(t, t / duration) * min(1, t / 0.002, (duration - t) / 0.018);
    }
  }
  function air(start, duration, level, from, to, q, shape) {
    const filter = band();
    let soft = 0;
    layer(start, duration, (t, u) => {
      soft += 0.54 * (filter(noise(), from + (to - from) * u, q) - soft);
      return level * shape(u) * soft;
    });
  }
  function strike(start, midi, level, decay, wood = false) {
    const f = note(midi);
    const ratios = wood ? [1, 1.009, 1.62, 2.74, 4.16] : [1, 0.997, 2.003, 3.01, 4.02];
    ratios.forEach((ratio, i) => {
      const amp = level * [1, 0.32, 0.34, 0.14, 0.075][i];
      layer(
        start,
        decay * 6,
        (t) =>
          amp *
          (1 - exp(-t / 0.004)) *
          exp((-t * (1 + i * 0.54)) / decay) *
          sin(tau * f * ratio * t),
      );
    });
    air(start, 0.09, level * 1.2, 1550, 440, 1, (u) => exp(-6 * u));
  }
  draw(layer, air, strike);

  // Diffuse early reflections followed by four damped room modes.
  const dry = data.slice();
  for (const delay of [293, 421, 617, 823]) {
    const line = new Float64Array(delay);
    let damp = 0;
    for (let i = 0; i < data.length; i++) {
      const j = i % delay;
      damp += 0.54 * (line[j] - damp);
      line[j] = dry[i] + 0.49 * damp;
      data[i] += 0.067 * damp;
    }
  }
  let dc = 0,
    sum = 0,
    peak = 0,
    power = 0;
  for (let i = 0; i < data.length; i++) {
    dc += 0.004 * (data[i] - dc);
    const x = (data[i] - dc) * min(1, i / 65, (data.length - 1 - i) / 600);
    data[i] = x;
    sum += x;
  }
  for (let i = 0; i < data.length; i++) {
    data[i] -= (sum / (data.length - 1)) * (1 - Math.cos((tau * i) / (data.length - 1)));
    const x = data[i];
    power += x * x;
    peak = max(peak, Math.abs(x));
  }
  const gain = min(0.83 / peak, rms / Math.sqrt(power / data.length));
  const wav = Buffer.alloc(44 + data.length * 2);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  data.forEach((x, i) => wav.writeInt16LE(Math.round(x * gain * 32767), 44 + i * 2));
  writeFileSync(`sounds/${name}.wav`, wav);
}

render("send", 0.36, 0.115, (_, air, strike) => {
  air(0, 0.27, 1, 480, 2250, 0.85, (u) => sin(Math.PI * u) ** 2);
  for (const t of [0.06, 0.095, 0.12, 0.19]) air(t, 0.045, 0.55, 2200, 760, 2, (u) => exp(-4 * u));
  strike(0.084, 76, 0.23, 0.057);
});
render("done", 0.65, 0.135, (_, air, strike) => {
  strike(0, 60, 1, 0.15);
  strike(0.042, 72, 0.23, 0.11);
  air(0, 0.12, 0.35, 800, 450, 2, (u) => exp(-4 * u));
});
for (const [i, key] of [36, 33, 40].entries()) {
  render("flop" + i, 0.36, 0.135, (_, air, strike) => {
    strike(0, key + 12, 0.54, 0.039, true);
    strike(0.024, key, 1, 0.066, true);
    strike(0.105 + i * 0.026, 43, 0.28, 0.03, true);
    air(0.012, 0.24, 1.45, 920, 240, 0.7, (u) => exp(-3 * u) * (1 + 0.3 * sin(55 * u)));
  });
}
render("heartbeat", 1.1, 0.19, (_, air, strike) => {
  for (const t of [0, 0.62]) {
    strike(t, 31, 1, 0.066);
    strike(t + 0.166, 36, 0.61, 0.049);
    air(t, 0.18, 1.1, 165, 65, 1, (u) => exp(-5 * u));
  }
});
render("slam", 0.69, 0.18, (_, air, strike) => {
  strike(0, 48, 0.74, 0.092, true);
  strike(0.014, 36, 1, 0.16, true);
  air(0, 0.17, 2, 1400, 200, 0.83, (u) => exp(-5 * u));
  for (const [i, t] of [0.047, 0.082, 0.16, 0.22, 0.262, 0.29, 0.361].entries()) {
    strike(t, i % 2 ? 79 : 72, 0.24 * exp(-5 * t), 0.035, true);
  }
});
render("morning", 1.65, 0.105, (layer, air, strike) => {
  for (const [i, key] of [48, 55, 64, 69].entries()) strike(0.08 * i, key, 0.45, 0.43);
  for (const [start, key, span] of [
    [0.09, 88, 0.16],
    [0.31, 91, 0.11],
    [0.74, 86, 0.22],
  ]) {
    let phase = 0;
    layer(start, span, (t, u) => {
      phase += (tau * note(key + 2 * sin(4 * u) + 0.24 * sin(98 * t))) / rate;
      return 0.17 * sin(Math.PI * u) * (sin(phase) + 0.13 * sin(2.01 * phase));
    });
    air(start, span, 0.09, 1750, 2480, 3, (u) => sin(Math.PI * u));
  }
});
render("finale", 2.46, 0.14, (_, air, strike) => {
  for (const [i, key] of [60, 64, 67, 69, 76, 74].entries()) strike(i * 0.107, key, 0.54, 0.19);
  for (const [i, key] of [48, 55, 64, 72, 79].entries())
    strike(0.72 + i * 0.031, key, 0.74 - i * 0.08, 0.48);
});

// MIDI pitch, first and second formant scales, air, pitch scoop, octave double.
const voices = {
  You: [55, 1, 1, 0.12, 0.1, 0],
  Ditto: [52, 0.86, 0.85, 0.045, 0.025, 0.14],
  Clover: [60, 1.18, 1.08, 0.09, 0.14, 0.04],
  Luna: [57, 0.82, 1.13, 0.21, 0.05, 0.02],
  Alpine: [45, 0.72, 0.76, 0.08, 0.064, 0.09],
  Koi: [62, 0.94, 0.9, 0.08, 0.23, 0.14],
  Courier: [53, 1.09, 1.19, 0.04, 0.05, 0.11],
  Biscuit: [48, 1.16, 0.78, 0.15, 0.16, 0.03],
  Arcade: [64, 1.32, 0.95, 0.03, 0.02, 0.29],
  Sakura: [67, 1.1, 1.25, 0.18, 0.12, 0.02],
};
const vowels = { a: [730, 1220], o: [462, 930], e: [535, 1810] };
for (const [name, profile] of Object.entries(voices)) {
  const [key, low, high, air, scoop, double] = profile;
  for (const [vowel, [f1, f2]] of Object.entries(vowels)) {
    for (const take of name === "Ditto" ? ["", "rage", "worried", "broken"] : [""]) {
      const tense = take === "rage";
      const shaky = take === "worried";
      const tired = take === "broken";
      const duration = tired ? 0.248 : 0.19;
      render(name + take + vowel, duration, 0.154, (layer, hiss) => {
        const first = band(),
          second = band(),
          third = band();
        let phase = 0;
        const effort = tense ? 1.22 : tired ? 0.86 : shaky ? 1.09 : 1;
        hiss(0, 0.047, vowel === "e" ? 0.25 : 0.13, 1250, 560, 1.4, (u) => sin(Math.PI * u));
        layer(0.009, duration - 0.03, (t, u) => {
          const onset = exp(-t / 0.022);
          const shake = sin(69 * t) * (shaky ? 0.067 : tense ? 0.033 : 0.009);
          const bend = tense ? 0.14 * sin(4 * u) : tired ? -0.22 * u : -0.04 * u;
          phase += ((tau * note(key)) / rate) * (1 - scoop * onset + shake + bend);
          // Smooth glottal pulses with a narrower closure under strain.
          const radius = (tense ? 0.86 : 0.79) - 0.09 * u;
          const pulse = sin(phase) / (1 + radius * radius - 2 * radius * Math.cos(phase));
          const x = pulse + noise() * (air + (shaky ? 0.49 : tired ? 0.29 : 0.015));
          const mouth = effort * (1 - 0.44 * onset - 0.09 * u);
          const tone =
            first(x, f1 * low * mouth, 3.4) +
            1.28 * second(x, f2 * high * (effort - 0.19 * onset), 4.8) +
            0.26 * third(x, 2450 * high, 5);
          const hum = 0.39 * sin(phase) + double * sin(2.013 * phase);
          return (hum + tone) * (1 - onset) * (1 - u ** 2.3) * (shaky ? 1 + 0.18 * sin(91 * t) : 1);
        });
      });
    }
  }
}
