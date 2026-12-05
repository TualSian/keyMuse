// Melody extraction against realistic synthetic humming (DSP regression suite).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeMelody } from "../../src/lib/audio/analyze";
import { hum, names, type HumNote } from "../helpers/synth";

const SCALE = ["C4", "D4", "E4", "F4", "G4", "F4", "E4", "D4", "C4"];
const TWINKLE = ["C4", "C4", "G4", "G4", "A4", "A4", "G4"];
const notes = (list: string[], f: (n: string, i: number) => Omit<HumNote, "note">): HumNote[] => list.map((n, i) => ({ note: n, ...f(n, i) }));

function detect(list: HumNote[], o: Parameters<typeof hum>[1] = {}) {
  const { samples, sr } = hum(list, o);
  return analyzeMelody(samples, sr);
}

describe("melody extraction", () => {
  const cases: [string, HumNote[], Parameters<typeof hum>[1], string][] = [
    ["detached notes", notes(SCALE, () => ({ dur: 0.35, gapAfter: 0.08 })), {}, SCALE.join(" ")],
    ["continuous humming with no silence at either end", notes(SCALE, () => ({ dur: 0.35 })), { lead: 0, tail: 0 }, SCALE.join(" ")],
    ["quiet microphone (AGC disabled)", notes(SCALE, () => ({ dur: 0.35, gapAfter: 0.08 })), { level: 0.012, noise: 0.0008 }, SCALE.join(" ")],
    ["legato with 120 ms portamento", notes(SCALE, () => ({ dur: 0.4 })), { glide: 0.12 }, SCALE.join(" ")],
    ["legato with slow 250 ms portamento", notes(SCALE, () => ({ dur: 0.5 })), { glide: 0.25 }, SCALE.join(" ")],
    ["onset scoops from 2 semitones below", notes(SCALE, () => ({ dur: 0.4, gapAfter: 0.1 })), { scoop: 2 }, SCALE.join(" ")],
    ["wide vibrato ±55 cents", notes(SCALE, () => ({ dur: 0.45, gapAfter: 0.06 })), { vibCents: 55 }, SCALE.join(" ")],
    ["repeated notes re-articulated by amplitude dips", notes(TWINKLE, () => ({ dur: 0.4, dipAfter: 0.06 })), {}, TWINKLE.join(" ")],
    ["repeated notes separated by 30 ms gaps", notes(TWINKLE, () => ({ dur: 0.4, gapAfter: 0.03 })), {}, TWINKLE.join(" ")],
    ["low male range", notes(["A2", "C3", "E3", "D3", "C3", "B2", "A2"], () => ({ dur: 0.4, gapAfter: 0.05 })), {}, "A2 C3 E3 D3 C3 B2 A2"],
    ["high range, pure tone", notes(["C5", "E5", "G5", "C6", "G5", "E5", "C5"], () => ({ dur: 0.35, gapAfter: 0.05 })), { harmonics: [1, 0.1] }, "C5 E5 G5 C6 G5 E5 C5"],
    ["fast legato (180 ms notes)", notes(SCALE, () => ({ dur: 0.18 })), { glide: 0.06 }, SCALE.join(" ")],
    ["fast detached (150 ms notes)", notes(SCALE, () => ({ dur: 0.15, gapAfter: 0.05 })), {}, SCALE.join(" ")],
    ["short neighbour note G–A–G", [{ note: "G4", dur: 0.4 }, { note: "A4", dur: 0.13 }, { note: "G4", dur: 0.4 }], {}, "G4 A4 G4"],
    ["singer 45 cents flat throughout", notes(SCALE, () => ({ dur: 0.35, gapAfter: 0.06 })), { detune: -45 }, SCALE.join(" ")],
    ["noisy room", notes(SCALE, () => ({ dur: 0.35, gapAfter: 0.08 })), { noise: 0.03 }, SCALE.join(" ")],
    ["44.1 kHz input", notes(SCALE, () => ({ dur: 0.35, gapAfter: 0.08 })), { sr: 44100 }, SCALE.join(" ")],
  ];
  for (const [label, list, opts, want] of cases) {
    it(label, () => assert.equal(names(detect(list, opts).notes), want));
  }

  it("estimates the singer's tuning offset", () => {
    const r = detect(notes(SCALE, () => ({ dur: 0.35, gapAfter: 0.06 })), { detune: 30, vibCents: 10 });
    assert.ok(Math.abs(r.tuningOffsetCents - 30) <= 4, `offset ${r.tuningOffsetCents}`);
  });

  it("reports sensible durations and a tempo", () => {
    const r = detect(notes(SCALE, () => ({ dur: 0.4, gapAfter: 0.1 })));
    for (const n of r.notes) assert.ok(n.duration > 0.3 && n.duration < 0.5, `${n.name} ${n.duration}`);
    assert.equal(r.tempo, 120); // 0.5 s inter-onset interval
  });

  it("returns no notes (and a helpful warning) for silence and for noise", () => {
    const silent = analyzeMelody(new Float32Array(48000 * 2), 48000);
    assert.equal(silent.notes.length, 0);
    assert.match(silent.warning ?? "", /barely heard/);
    let seed = 9;
    const noise = new Float32Array(48000 * 3).map(() => (((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1) * 0.05);
    const r = analyzeMelody(noise, 48000);
    assert.equal(r.notes.length, 0);
    assert.ok(r.warning);
  });

  it("conceals capture dropouts (bursts of digital zeros) instead of splitting the note", () => {
    for (const ms of [10, 20, 30, 40]) {
      const { samples, sr } = hum(notes(TWINKLE, () => ({ dur: 0.4, dipAfter: 0.06 })), { lead: 0.8, tail: 1 });
      samples.fill(0, Math.floor(1.0 * sr), Math.floor(1.0 * sr) + Math.floor((ms / 1000) * sr)); // inside note 1
      samples.fill(0, Math.floor(2.0 * sr), Math.floor(2.0 * sr) + Math.floor((ms / 1000) * sr)); // inside note 4
      assert.equal(names(analyzeMelody(samples, sr).notes), TWINKLE.join(" "), `${ms} ms dropouts`);
    }
  });

  it("does not 'conceal' genuine silent gaps between notes", () => {
    // a 35 ms gap of exact zeros after a natural release is a real articulation, not a dropout
    const { samples, sr } = hum(notes(TWINKLE, () => ({ dur: 0.4, gapAfter: 0.035 })), { noise: 0 });
    assert.equal(names(analyzeMelody(samples, sr).notes), TWINKLE.join(" "));
  });

  it("ignores a slide that never settles (siren)", () => {
    // one continuous 1 s glide from C4 to C5
    const r = detect([{ note: "C4", dur: 0.01 }, { note: "C5", dur: 1.0 }], { glide: 1.0, lead: 0.3 });
    assert.ok(r.notes.length <= 2, names(r.notes));
  });

  it("recovers quiet humming buried under DC offset and 55 Hz AC room rumble", () => {
    const phrase = ["C4", "D4", "E4", "G4", "E4", "D4", "C4"];
    const { samples, sr } = hum(notes(phrase, () => ({ dur: 0.4, gapAfter: 0.08 })), { level: 0.015, noise: 0.001, sr: 48000 });
    const rumpled = Float32Array.from(samples);
    for (let i = 0; i < rumpled.length; i++) {
      rumpled[i] += 0.04 + 0.03 * Math.sin((2 * Math.PI * 55 * i) / sr);
    }
    const r = analyzeMelody(rumpled, sr);
    assert.equal(names(r.notes), phrase.join(" "));
    assert.ok(r.overallConfidence >= 0.85, `confidence ${r.overallConfidence}`);
  });

  it("reports confidence, SNR and dropout concealment counts", () => {
    const { samples, sr } = hum(notes(TWINKLE, () => ({ dur: 0.4, dipAfter: 0.06 })), { lead: 0.8, tail: 1 });
    samples.fill(0, Math.floor(1.0 * sr), Math.floor(1.0 * sr) + Math.floor(0.02 * sr));
    const r = analyzeMelody(samples, sr);
    assert.equal(r.dropoutCount, 1);
    assert.ok(r.overallConfidence >= 0.9 && r.overallConfidence <= 1, `confidence ${r.overallConfidence}`);
    assert.ok(r.snrDb > 15, `snrDb ${r.snrDb}`);
  });
});
