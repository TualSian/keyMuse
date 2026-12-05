// Vocal harmoniser: harmony-note selection (theory) and PSOLA pitch shifting (DSP).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { psolaShift, trackPitch } from "../../src/lib/audio/psola";
import { yin } from "../../src/lib/audio/yin";
import { isDiatonic, parseChord } from "../../src/lib/music/chords";
import { HARMONY_RANGE, planVocalHarmony, shiftAt, smoothShiftAt } from "../../src/lib/music/harmony";
import { scaleOf } from "../../src/lib/music/key";
import { midiToFreq, midiToName, nameToMidi, pitchClass } from "../../src/lib/music/notes";
import type { DetectedNote } from "../../src/lib/music/types";

function mel(list: string, dur = 0.5): DetectedNote[] {
  return list.split(" ").map((name, i) => {
    const midi = nameToMidi(name)!;
    return { midi, name: midiToName(midi), start: 0.3 + i * dur, duration: dur * 0.9, cents: 0, confidence: 0.95 };
  });
}

function checkVoiceRules(notes: DetectedNote[], chords: string[], tonic: number, mode: "major" | "minor") {
  const plan = planVocalHarmony(notes, chords, tonic, mode);
  const scale = scaleOf(tonic, mode);
  assert.equal(plan.voices.length, 2);
  plan.voices.forEach((voice, v) => {
    assert.equal(voice.notes.length, notes.length);
    voice.notes.forEach((h, i) => {
      const m = notes[i];
      const iv = Math.abs(h.midi - m.midi);
      assert.ok([3, 4, 5, 7, 8, 9].includes(iv), `voice ${v + 1} note ${i}: interval ${iv} against ${m.name}`);
      assert.notEqual(pitchClass(h.midi), pitchClass(m.midi), "never doubles the melody");
      assert.equal(Math.sign(h.shift), voice.position === "above" ? 1 : -1, "stays on its side of the melody");
      assert.ok(h.midi >= HARMONY_RANGE.low && h.midi <= HARMONY_RANGE.high);
      const chordPcs = parseChord(plan.chordPerNote[i])!.pcs;
      const melodyIsChordTone = chordPcs.includes(pitchClass(m.midi));
      if (melodyIsChordTone) assert.ok(chordPcs.includes(pitchClass(h.midi)), `${h.name} is a tone of ${plan.chordPerNote[i]}`);
      else assert.ok(chordPcs.includes(pitchClass(h.midi)) || scale.includes(pitchClass(h.midi)), `${h.name} fits over passing tone ${m.name}`);
      assert.equal(h.start, m.start);
      assert.equal(h.duration, m.duration);
      // no harmony leap larger than a fifth, unless the melody itself leaps that far
      if (i > 0) assert.ok(Math.abs(h.midi - voice.notes[i - 1].midi) <= Math.max(7, Math.abs(m.midi - notes[i - 1].midi) + 2), `voice ${v + 1} leap ${voice.notes[i - 1].name}→${h.name}`);
    });
  });
  return plan;
}

describe("vocal harmony planning", () => {
  it("the brief's example: C4 D4 E4 G4 over C–G–Am–F in C major", () => {
    const plan = checkVoiceRules(mel("C4 D4 E4 G4"), ["C", "G", "Am", "F"], 0, "major");
    assert.deepEqual(plan.chordPerNote, ["C", "G", "Am", "F"]);
    // the passing tone G4 over F is harmonised with a consonant F-chord tone, not a clashing B
    for (const v of plan.voices) assert.notEqual(pitchClass(v.notes[3].midi), 11);
  });
  it("follows the chord under each note in a longer melody, with smooth lines", () => {
    const notes = mel("C4 C4 G4 G4 A4 A4 G4 F4 F4 E4 E4 D4 D4 C4");
    const plan = checkVoiceRules(notes, ["C", "F", "C", "G", "C", "G", "F", "C"], 0, "major");
    for (const v of plan.voices) {
      const moves = v.notes.slice(1).map((h, i) => Math.abs(h.midi - v.notes[i].midi));
      const avg = moves.reduce((a, b) => a + b, 0) / moves.length;
      assert.ok(avg <= 2.5, `average movement ${avg.toFixed(2)} semitones`);
    }
  });
  it("works in minor keys", () => {
    checkVoiceRules(mel("A3 C4 E4 D4 C4 B3 A3"), ["Am", "Dm", "E", "Am"], 9, "minor");
  });
  it("the second voice prefers a different chord tone from the first (fuller harmony)", () => {
    const notes = mel("C4 E4 G4 E4 C4 G4 C5 G4");
    const plan = planVocalHarmony(notes, ["C", "Am", "F", "G"], 0, "major");
    const same = plan.voices[1].notes.filter((h, i) => pitchClass(h.midi) === pitchClass(plan.voices[0].notes[i].midi)).length;
    // over G4 under F the only consonant chord tone either side is C, so one doubling is forced
    assert.ok(same <= 3, `${same} of ${notes.length} notes double the other harmony voice`);
  });
  it("supports two voices above the melody", () => {
    const plan = planVocalHarmony(mel("C4 D4 E4 C4"), ["C", "G", "C", "C"], 0, "major", ["above", "above"]);
    for (const v of plan.voices) assert.ok(v.notes.every((h) => h.shift > 0));
  });
  it("shiftAt holds the nearest note's shift between notes", () => {
    const plan = planVocalHarmony(mel("C4 E4"), ["C"], 0, "major");
    const v = plan.voices[0].notes;
    assert.equal(shiftAt(v, v[0].start + 0.01), v[0].shift);
    assert.equal(shiftAt(v, v[1].start + 0.01), v[1].shift);
    assert.equal(shiftAt(v, v[0].start + v[0].duration + 0.01), v[0].shift); // gap after note 1
    assert.equal(shiftAt(v, 0), v[0].shift); // before the first note
    assert.ok(isDiatonic("C", 0, "major"));
  });
  it("smoothShiftAt glides cleanly across adjacent note transitions while staying exact on note bodies", () => {
    const v = [
      { midi: 64, name: "E4", start: 0, duration: 0.4, shift: 4, chord: "C" },
      { midi: 65, name: "F4", start: 0.4, duration: 0.4, shift: 3, chord: "F" },
    ];
    assert.equal(smoothShiftAt(v, 0.2), 4);
    assert.equal(smoothShiftAt(v, 0.6), 3);
    const mid = smoothShiftAt(v, 0.4);
    assert.ok(mid > 3.3 && mid < 3.7, `expected smooth midpoint ~3.5, got ${mid}`);
  });
  it("harmony voices avoid minor-2nd / major-7th clashes against each other", () => {
    const plan = planVocalHarmony(mel("C4 D4 E4 F4 G4 A4 G4 C4"), ["Cmaj7", "Dm7", "G7", "Cmaj7"], 0, "major");
    const [v1, v2] = plan.voices;
    v1.notes.forEach((n1, i) => {
      const diff = Math.abs(n1.midi - v2.notes[i].midi) % 12;
      assert.ok(diff !== 1 && diff !== 11, `voice clash at note ${i}: ${n1.name} vs ${v2.notes[i].name}`);
    });
  });
});

// ---- synthetic "voice": glottal-like harmonics shaped by fixed formant resonances ----
const FORMANTS = [
  { f: 600, a: 1, b: 130 },
  { f: 1500, a: 0.5, b: 180 },
  { f: 2500, a: 0.3, b: 220 },
];
// The 0.35 floor keeps the fundamental comparable to the formant-boosted harmonics, as in a real
// voice (glottal source ≈ −12 dB/octave); a near-absent fundamental is not a realistic hum.
const envelope = (f: number) => 0.35 + FORMANTS.reduce((s, F) => s + F.a * Math.exp(-(((f - F.f) / F.b) ** 2)), 0);

function voice(segments: { midi: number; dur: number }[], sr = 48000, lead = 0.2): Float32Array {
  const total = lead + segments.reduce((s, x) => s + x.dur, 0) + 0.2;
  const out = new Float32Array(Math.ceil(total * sr));
  let t0 = lead;
  let phase = 0;
  for (const s of segments) {
    const f0 = midiToFreq(s.midi);
    const n0 = Math.floor(t0 * sr);
    const len = Math.floor(s.dur * sr);
    const K = Math.floor(5000 / f0);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.min(1, t / 0.03) * Math.min(1, (s.dur - t) / 0.03);
      phase += (2 * Math.PI * f0) / sr;
      let v = 0;
      for (let k = 1; k <= K; k++) v += (envelope(k * f0) / k) * Math.sin(k * phase + k * 0.7);
      out[n0 + i] = 0.25 * env * v;
    }
    t0 += s.dur;
  }
  return out;
}

/** Energy-weighted mean frequency of harmonics in the F1 band (300–1000 Hz). */
function f1Estimate(x: Float32Array, sr: number, from: number, len: number, f0: number): number {
  let num = 0;
  let den = 0;
  for (let k = 1; k * f0 < 1000; k++) {
    const f = k * f0;
    if (f < 300) continue;
    let re = 0;
    let im = 0;
    for (let n = 0; n < len; n++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (len - 1));
      re += x[from + n] * w * Math.cos((2 * Math.PI * f * n) / sr);
      im -= x[from + n] * w * Math.sin((2 * Math.PI * f * n) / sr);
    }
    const e = re * re + im * im;
    num += f * e;
    den += e;
  }
  return num / den;
}

const pitchOf = (x: Float32Array, sr: number, from: number) => yin(x, sr, { minFreq: 70, maxFreq: 1000 }, from, 4096).freq;
const centsBetween = (a: number, b: number) => 1200 * Math.log2(a / b);

describe("PSOLA pitch shifting", () => {
  const sr = 48000;
  const G3 = 55;
  const input = voice([{ midi: G3, dur: 1.0 }], sr);
  const mid = Math.floor(0.6 * sr);

  it("shifts pitch accurately (+4 and −3 semitones, within ±10 cents)", () => {
    for (const st of [4, -3, 7]) {
      const out = psolaShift(input, sr, () => st);
      const want = midiToFreq(G3 + st);
      const got = pitchOf(out, sr, mid);
      assert.ok(Math.abs(centsBetween(got, want)) < 10, `${st} st: ${got.toFixed(1)} Hz vs ${want.toFixed(1)} Hz`);
    }
  });

  it("preserves formants (F1 stays put) — and the measurement would catch a chipmunk shift", () => {
    const st = 4;
    const r = Math.pow(2, st / 12);
    const f1In = f1Estimate(input, sr, mid, 8192, midiToFreq(G3));
    const out = psolaShift(input, sr, () => st);
    const f1Out = f1Estimate(out, sr, mid, 8192, midiToFreq(G3 + st));
    // control: naive resampling raises pitch AND formants by the same ratio
    const resampled = new Float32Array(Math.floor(input.length / r));
    for (let i = 0; i < resampled.length; i++) {
      const p = i * r;
      const j = Math.floor(p);
      resampled[i] = input[j] + (input[Math.min(input.length - 1, j + 1)] - input[j]) * (p - j);
    }
    const f1Naive = f1Estimate(resampled, sr, Math.floor(mid / r), 8192, midiToFreq(G3 + st));
    assert.ok(f1Naive / f1In > 1.15, `control should move formants: ${f1In.toFixed(0)} → ${f1Naive.toFixed(0)} Hz`);
    assert.ok(Math.abs(f1Out / f1In - 1) < 0.1, `PSOLA F1 ${f1In.toFixed(0)} → ${f1Out.toFixed(0)} Hz`);
  });

  it("follows a time-varying shift note by note (two notes, different intervals)", () => {
    const two = voice([{ midi: 60, dur: 0.8 }, { midi: 62, dur: 0.8 }], sr);
    const out = psolaShift(two, sr, (t) => (t < 1.0 ? 4 : 3));
    assert.ok(Math.abs(centsBetween(pitchOf(out, sr, Math.floor(0.55 * sr)), midiToFreq(64))) < 12);
    assert.ok(Math.abs(centsBetween(pitchOf(out, sr, Math.floor(1.35 * sr)), midiToFreq(65))) < 12);
  });

  it("keeps duration, never modifies the original, and is near-identity at 0 semitones", () => {
    const copy = Float32Array.from(input);
    const out = psolaShift(input, sr, () => 0);
    assert.equal(out.length, input.length);
    assert.deepEqual(input, copy);
    let xy = 0;
    let xx = 0;
    let yy = 0;
    for (let i = Math.floor(0.3 * sr); i < Math.floor(1.1 * sr); i++) {
      xy += input[i] * out[i];
      xx += input[i] * input[i];
      yy += out[i] * out[i];
    }
    assert.ok(xy / Math.sqrt(xx * yy) > 0.95, `correlation ${(xy / Math.sqrt(xx * yy)).toFixed(3)}`);
  });

  it("is silent where the original is silent (gated harmony) and handles pure silence", () => {
    const out = psolaShift(input, sr, () => 4);
    let lead = 0;
    for (let i = 0; i < Math.floor(0.1 * sr); i++) lead = Math.max(lead, Math.abs(out[i]));
    assert.ok(lead < 1e-3, `leading silence peak ${lead}`);
    const quiet = psolaShift(new Float32Array(sr), sr, () => 4);
    assert.ok(quiet.every((v) => v === 0));
  });

  it("reuses one pitch track for several voices", () => {
    const track = trackPitch(input, sr);
    const a = psolaShift(input, sr, () => 4, { track });
    const b = psolaShift(input, sr, () => -3, { track });
    assert.ok(Math.abs(centsBetween(pitchOf(a, sr, mid), midiToFreq(G3 + 4))) < 10);
    assert.ok(Math.abs(centsBetween(pitchOf(b, sr, mid), midiToFreq(G3 - 3))) < 10);
  });
  it("handles bass, baritone, alto and soprano voice ranges plus inverted mic polarity", () => {
    for (const [label, rootMidi, shift] of [
      ["bass E2", 40, 4],
      ["baritone A2", 45, -3],
      ["alto C4", 60, -5],
      ["soprano A4", 69, 3],
    ] as const) {
      const sig = voice([{ midi: rootMidi, dur: 0.9 }], sr);
      const inverted = sig.map((x) => -x);
      for (const [tag, buf] of [
        ["normal", sig],
        ["inverted", inverted],
      ] as const) {
        const out = psolaShift(buf, sr, () => shift);
        const got = pitchOf(out, sr, Math.floor(0.55 * sr));
        const want = midiToFreq(rootMidi + shift);
        assert.ok(Math.abs(centsBetween(got, want)) < 12, `${label} (${tag}) ${shift}st: ${got.toFixed(1)} vs ${want.toFixed(1)}`);
      }
    }
  });
});
