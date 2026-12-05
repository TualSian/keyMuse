// Deterministic synthetic test signals for DSP unit tests ONLY (never used by the app).
// Models realistic humming: harmonics, vibrato, glides (portamento), onset scoops,
// detuning, re-articulation dips, background noise and leading/trailing silence.

import { midiToFreq, nameToMidi } from "../../src/lib/music/notes";

export interface HumNote {
  note: string;
  dur: number; // seconds
  gapAfter?: number; // silence after the note (s)
  dipAfter?: number; // amplitude dip at the end of the note (s) with voicing continuing
}

export interface HumOptions {
  sr?: number;
  glide?: number; // portamento from the previous note (s), legato only
  scoop?: number; // semitones below target at a detached note's onset
  vibCents?: number; // vibrato depth (±cents) at 5.5 Hz
  level?: number;
  noise?: number;
  lead?: number; // leading silence (s)
  tail?: number; // trailing silence (s)
  harmonics?: number[];
  detune?: number; // cents applied to every note
  seed?: number;
}

export function hum(notes: HumNote[], o: HumOptions = {}): { samples: Float32Array; sr: number } {
  const sr = o.sr ?? 48000;
  const glide = o.glide ?? 0;
  const scoop = o.scoop ?? 0;
  const vib = o.vibCents ?? 20;
  const level = o.level ?? 0.3;
  const lead = o.lead ?? 0.3;
  const tail = o.tail ?? 0.3;
  const harm = o.harmonics ?? [1, 0.35, 0.15, 0.06];
  let seed = o.seed ?? 1;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;

  const segs: { t0: number; t1: number; midi: number; prev: number | null; afterGap: boolean; dip?: number; legatoOut: boolean }[] = [];
  let t = lead;
  let prev: number | null = null;
  let afterGap = true;
  notes.forEach((n, i) => {
    const midi = nameToMidi(n.note)! + (o.detune ?? 0) / 100;
    segs.push({ t0: t, t1: t + n.dur, midi, prev, afterGap, dip: n.dipAfter, legatoOut: !(n.gapAfter ?? 0) && i < notes.length - 1 });
    t += n.dur + (n.gapAfter ?? 0);
    afterGap = (n.gapAfter ?? 0) > 0;
    prev = midi;
  });
  const out = new Float32Array(Math.ceil((t + tail) * sr));
  let phase = 0;
  let k = 0;
  for (let i = 0; i < out.length; i++) {
    const tt = i / sr;
    while (k < segs.length - 1 && tt >= segs[k].t1 && tt >= segs[k + 1].t0) k++;
    const s = segs[k];
    let amp = 0;
    let midi = s.midi;
    if (tt >= s.t0 && tt < s.t1) {
      const into = tt - s.t0;
      if (!s.afterGap && s.prev !== null && glide > 0 && into < glide) midi = s.prev + (s.midi - s.prev) * (into / glide);
      if (s.afterGap && scoop > 0 && into < 0.09) midi = s.midi - scoop * (1 - into / 0.09);
      midi += (vib / 100) * Math.sin(2 * Math.PI * 5.5 * tt);
      amp = (s.afterGap ? Math.min(1, into / 0.04) : 1) * (s.legatoOut ? 1 : Math.min(1, (s.t1 - tt) / 0.05));
      if (s.dip && s.t1 - tt < s.dip) amp *= 0.12 + 0.88 * Math.abs((s.t1 - tt) / s.dip - 0.5) * 2;
    }
    phase += (2 * Math.PI * midiToFreq(midi)) / sr;
    let v = 0;
    harm.forEach((h, j) => (v += h * Math.sin((j + 1) * phase)));
    out[i] = level * amp * v + (o.noise ?? 0.004) * rand();
  }
  return { samples: out, sr };
}

/** Steady tone with a given harmonic recipe (for pitch-detector tests). */
export function tone(f0: number, amps: number[], sr: number, n: number): Float32Array {
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    amps.forEach((a, k) => (v += a * Math.sin((2 * Math.PI * (k + 1) * f0 * i) / sr + k)));
    b[i] = v;
  }
  return b;
}

/** Plucked-string model: weak fundamental, inharmonic partials, faster decay for higher partials. */
export function pluck(f0: number, sr = 48000, seconds = 2): Float32Array {
  const amps = [0.35, 1, 0.8, 0.6, 0.45, 0.35, 0.25, 0.2];
  const B = 1e-4; // string inharmonicity
  const buf = new Float32Array(Math.floor(sr * seconds));
  let seed = 7;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  for (let i = 0; i < buf.length; i++) {
    const t = i / sr;
    let v = 0;
    amps.forEach((a, k) => {
      const n = k + 1;
      v += a * Math.exp(-t * (0.8 + 0.6 * n)) * Math.sin(2 * Math.PI * n * f0 * Math.sqrt(1 + B * n * n) * t);
    });
    buf[i] = 0.4 * v + 0.002 * rand();
  }
  return buf;
}

export const names = (notes: { name: string }[]) => notes.map((n) => n.name).join(" ");
