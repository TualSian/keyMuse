import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prepareLiveFrame } from "../../src/lib/audio/dsp";
import { yin } from "../../src/lib/audio/yin";
import { centsOff, freqToMidiFloat, midiToFreq, midiToName, nameToMidi, parsePitchClass, pitchClass } from "../../src/lib/music/notes";
import { GUITAR_STANDARD, tunerTarget, tuningState } from "../../src/lib/music/tuning";
import { pluck, tone } from "../helpers/synth";

describe("note conversions", () => {
  it("frequency ↔ MIDI", () => {
    assert.equal(freqToMidiFloat(440), 69);
    assert.ok(Math.abs(freqToMidiFloat(261.6256) - 60) < 1e-4);
    assert.ok(Math.abs(midiToFreq(40) - 82.4069) < 1e-3);
    assert.ok(Math.abs(centsOff(445, 69) - 19.56) < 0.05);
  });
  it("MIDI → note names with correct octaves and spelling", () => {
    assert.equal(midiToName(60), "C4");
    assert.equal(midiToName(59), "B3"); // octave boundary
    assert.equal(midiToName(61), "C#4");
    assert.equal(midiToName(61, true), "Db4");
    assert.equal(midiToName(21), "A0");
  });
  it("note names → MIDI, rejecting junk", () => {
    assert.equal(nameToMidi("C4"), 60);
    assert.equal(nameToMidi("Bb3"), 58);
    assert.equal(nameToMidi("e2"), 40);
    assert.equal(nameToMidi("Cb4"), 59);
    for (const bad of ["H2", "C", "C##4", "<b>", ""]) assert.equal(nameToMidi(bad), null, bad);
  });
  it("pitch classes", () => {
    assert.equal(pitchClass(61), 1);
    assert.equal(pitchClass(-1), 11);
    assert.equal(parsePitchClass("Eb"), 3);
  });
});

describe("YIN pitch detection", () => {
  it("is accurate to < 2 cents from 82 Hz to 1 kHz", () => {
    for (const f of [82.41, 110, 196, 329.63, 440, 880, 1046.5]) {
      const r = yin(tone(f, [1, 0.3], 48000, 4096), 48000, { minFreq: 60, maxFreq: 1400 });
      assert.ok(Math.abs(1200 * Math.log2(r.freq / f)) < 2, `${f} Hz → ${r.freq}`);
      assert.ok(r.probability > 0.9);
    }
  });
  it("reports noise as unvoiced (confidence filtering)", () => {
    let seed = 3;
    const noise = new Float32Array(4096).map(() => (((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1) * 0.3);
    const r = yin(noise, 48000, { minFreq: 60, maxFreq: 1400 });
    assert.ok(r.freq === 0 || r.probability < 0.75, `noise read as ${r.freq} Hz p=${r.probability}`);
  });
  it("does not read a low hum an octave too high when the fundamental is weak (phone mic)", () => {
    // male hum through a mic that filters out bass: weak fundamental, weak odd harmonics
    for (const [f0, amps] of [
      [110, [0.12, 1, 0.08, 0.15, 0.03]],
      [82.41, [0.1, 1, 0.1, 0.2]],
    ] as const) {
      for (const [sr, n] of [
        [16000, 1024],
        [48000, 4096],
      ] as const) {
        const r = yin(tone(f0, [...amps], sr, n), sr, { minFreq: 60, maxFreq: 1100 });
        assert.equal(midiToName(freqToMidiFloat(r.freq)), midiToName(freqToMidiFloat(f0)), `${f0} Hz @${sr}`);
      }
    }
  });
  it("does not halve clean tones (no false sub-octave)", () => {
    for (const f of [220, 330, 523.25]) {
      const r = yin(tone(f, [1, 0.4, 0.15], 16000, 1024), 16000, { minFreq: 70, maxFreq: 1100 });
      assert.ok(Math.abs(1200 * Math.log2(r.freq / f)) < 5, `${f} → ${r.freq}`);
    }
  });
});

describe("tuner", () => {
  it("distinguishes all six standard-tuning strings within ±3 cents (synthetic plucks)", () => {
    const sr = 48000;
    for (const s of GUITAR_STANDARD) {
      const buf = pluck(s.freq, sr);
      for (const at of [0.05, 0.4, 0.9]) {
        const r = yin(buf, sr, { minFreq: 60, maxFreq: 1400, threshold: 0.1 }, Math.floor(at * sr), 4096);
        assert.ok(r.freq > 0 && r.probability > 0.88, `${s.name} unvoiced at ${at}s`);
        const t = tunerTarget(r.freq, "guitar");
        assert.equal(t.name, s.name, `${s.name} read as ${t.name}`);
        assert.ok(Math.abs(t.cents) < 3, `${s.name} off by ${t.cents.toFixed(2)}¢`);
      }
    }
  });
  it("reports sharp / flat / in tune", () => {
    assert.equal(tuningState(tunerTarget(110 * Math.pow(2, 12 / 1200), "guitar").cents), "sharp");
    assert.equal(tuningState(tunerTarget(110 * Math.pow(2, -9 / 1200), "guitar").cents), "flat");
    assert.equal(tuningState(tunerTarget(110.2, "guitar").cents), "in-tune"); // +3.1 ¢
    assert.equal(tuningState(tunerTarget(110.5, "guitar").cents), "sharp"); // +7.9 ¢ is outside ±5 ¢
  });
  it("respects a locked string and flags readings far from it", () => {
    const t = tunerTarget(196, "guitar", 0); // playing G3 while tuning the low E
    assert.equal(t.name, "E2");
    assert.equal(t.far, true);
    assert.equal(t.detected, "G3");
  });
  it("chromatic mode snaps to the nearest semitone", () => {
    assert.equal(tunerTarget(277.18, "chromatic").name, "C#4");
  });
  it("decimated live tuner frame stays within ±3 cents across all 6 guitar strings even with DC offset", () => {
    const sr = 48000;
    const decBuf = new Float32Array(4096);
    const scratch = new Float32Array(2048);
    for (const s of GUITAR_STANDARD) {
      const raw = pluck(s.freq, sr, 1).subarray(Math.floor(0.2 * sr), Math.floor(0.2 * sr) + 4096);
      const withDc = raw.map((v) => v + 0.15);
      const prep = prepareLiveFrame(withDc, sr, 16000, decBuf);
      assert.equal(prep.sr, 16000);
      const r = yin(prep.buf, prep.sr, { minFreq: 60, maxFreq: 1400, threshold: 0.1 }, 0, prep.len, scratch);
      assert.ok(r.freq > 0 && r.probability > 0.88, `${s.name} unvoiced`);
      const t = tunerTarget(r.freq, "guitar");
      assert.equal(t.name, s.name);
      assert.ok(Math.abs(t.cents) < 3, `${s.name} off by ${t.cents.toFixed(2)}¢`);
    }
  });
});
