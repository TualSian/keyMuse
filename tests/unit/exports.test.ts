// Mixdown, WAV encoding, MIDI export and guitar fingering.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodeWav, mixToStereo, panGains } from "../../src/lib/audio/mixdown";
import { fretString, guitarFingering, guitarVoicing, guitarVoicingMidi } from "../../src/lib/music/chords";
import { buildMidi, PPQ, vlq } from "../../src/lib/music/midi";

describe("mixdown", () => {
  const sr = 1000;
  const ones = new Float32Array(10).fill(0.5);
  it("applies per-track gain, equal-power pan, delay and enable switches", () => {
    const [l0, r0] = panGains(0);
    assert.ok(Math.abs(l0 - Math.SQRT1_2) < 1e-9 && Math.abs(r0 - Math.SQRT1_2) < 1e-9);
    const m = mixToStereo(
      [
        { samples: ones, gain: 1, pan: -1, enabled: true },
        { samples: ones, gain: 0.5, pan: 1, delay: 0.005, enabled: true },
        { samples: ones, gain: 1, pan: 0, enabled: false },
      ],
      sr,
    );
    assert.equal(m.left.length, 15);
    assert.ok(Math.abs(m.left[0] - 0.5) < 1e-6 && Math.abs(m.right[0]) < 1e-6); // hard left, no delay
    assert.ok(Math.abs(m.right[5] - 0.25) < 1e-6); // delayed half-gain track hard right
    assert.equal(m.scaled, 1);
  });
  it("only scales down when the sum would clip", () => {
    const loud = new Float32Array(4).fill(0.9);
    const m = mixToStereo([{ samples: loud, gain: 1, pan: -1, enabled: true }, { samples: loud, gain: 1, pan: -1, enabled: true }], sr);
    assert.ok(m.scaled < 1);
    assert.ok(Math.max(...m.left) <= 0.98 + 1e-6);
  });
  it("is empty when everything is muted", () => {
    assert.equal(mixToStereo([{ samples: ones, gain: 1, pan: 0, enabled: false }], sr).left.length, 0);
  });
  it("boosts quiet mixes up to targetPeak (capped at 6×) without clipping", () => {
    const quiet = new Float32Array(8).fill(0.05);
    const m = mixToStereo([{ samples: quiet, gain: 1, pan: -1, enabled: true }], sr, { targetPeak: 0.89 });
    assert.equal(m.scaled, 6);
    assert.ok(Math.abs(m.left[0] - 0.3) < 1e-6);
  });
});

describe("WAV encoding", () => {
  it("writes a valid 16-bit PCM stereo header and interleaved samples", () => {
    const wav = encodeWav([Float32Array.from([1, -1, 0]), Float32Array.from([0, 0.5, -0.5])], 48000);
    const v = new DataView(wav.buffer);
    const s = (o: number, n: number) => String.fromCharCode(...wav.slice(o, o + n));
    assert.equal(s(0, 4), "RIFF");
    assert.equal(s(8, 4), "WAVE");
    assert.equal(v.getUint16(22, true), 2);
    assert.equal(v.getUint32(24, true), 48000);
    assert.equal(v.getUint16(34, true), 16);
    assert.equal(v.getUint32(40, true), 3 * 2 * 2);
    assert.equal(v.getInt16(44, true), 32767); // L0
    assert.equal(v.getInt16(46, true), 0); // R0
    assert.equal(v.getInt16(48, true), -32768); // L1
    assert.equal(wav.length, 44 + 12);
  });
});

describe("MIDI export", () => {
  it("encodes variable-length quantities", () => {
    assert.deepEqual(vlq(0), [0]);
    assert.deepEqual(vlq(127), [0x7f]);
    assert.deepEqual(vlq(128), [0x81, 0x00]);
    assert.deepEqual(vlq(0x3fff), [0xff, 0x7f]);
    assert.deepEqual(vlq(0x0fffffff), [0xff, 0xff, 0xff, 0x7f]);
  });
  it("builds a type-1 file with a tempo track and one track per part", () => {
    const midi = buildMidi(
      [
        { name: "Melody", program: 53, notes: [{ midi: 60, start: 0, duration: 0.5 }, { midi: 62, start: 0.5, duration: 0.5 }] },
        { name: "Harmony", program: 52, notes: [{ midi: 64, start: 0, duration: 1 }] },
      ],
      120,
    );
    const s = (o: number, n: number) => String.fromCharCode(...midi.slice(o, o + n));
    const u16 = (o: number) => (midi[o] << 8) | midi[o + 1];
    const u32 = (o: number) => ((midi[o] << 24) | (midi[o + 1] << 16) | (midi[o + 2] << 8) | midi[o + 3]) >>> 0;
    assert.equal(s(0, 4), "MThd");
    assert.equal(u32(4), 6);
    assert.equal(u16(8), 1); // format 1
    assert.equal(u16(10), 3); // tempo + 2 parts
    assert.equal(u16(12), PPQ);
    // walk the chunks and count note-ons
    let o = 14;
    let tracks = 0;
    let noteOns = 0;
    while (o < midi.length) {
      assert.equal(s(o, 4), "MTrk");
      const len = u32(o + 4);
      for (let i = o + 8; i < o + 8 + len - 2; i++) if ((midi[i] & 0xf0) === 0x90 && midi[i + 2] > 0 && midi[i + 1] >= 60 && midi[i + 1] <= 64) noteOns++;
      o += 8 + len;
      tracks++;
    }
    assert.equal(tracks, 3);
    assert.equal(o, midi.length);
    assert.ok(noteOns >= 3);
  });
});

describe("guitar fingering", () => {
  const f = (s: string) => guitarFingering(guitarVoicing(s)!.frets).fingers.map((x) => x ?? "-").join("");
  it("matches standard open-chord fingerings", () => {
    assert.equal(f("C"), "-32-1-"); // x32010
    assert.equal(f("D"), "---132"); // xx0232
    assert.equal(f("G"), "21---3"); // 320003
    assert.equal(f("Am"), "--231-"); // x02210
    assert.equal(f("E"), "-231--"); // 022100
  });
  it("uses an index-finger barre for barre shapes", () => {
    const fm = guitarFingering(guitarVoicing("F")!.frets); // 133211
    assert.deepEqual(fm.barre, { fret: 1, from: 0, to: 5 });
    assert.deepEqual(fm.fingers, [1, 3, 4, 2, 1, 1]);
    const bm = guitarFingering(guitarVoicing("Bm")!.frets); // x24432
    assert.ok(bm.barre && bm.barre.fret === 2);
    assert.ok(bm.fingers.every((x) => x === null || (x >= 1 && x <= 4)));
  });
  it("lists the real sounding pitches and a readable fret string", () => {
    assert.deepEqual(guitarVoicingMidi([-1, 3, 2, 0, 1, 0]), [48, 52, 55, 60, 64]); // C E G C E
    assert.equal(fretString([-1, 3, 2, 0, 1, 0]), "x32010");
  });
});
