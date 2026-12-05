// Offline melody extraction: raw PCM → stable, segmented note list.
//
// Frame-based pipeline (10 ms hop):
//  1. decimate to ~16 kHz; YIN on 64 ms windows (with octave guard)
//  2. short (20 ms) energy envelope → adaptive voicing gate + articulation cues
//  3. 5-frame median smoothing, isolated octave-jump repair
//  4. split into voiced runs (≥ 30 ms of unvoiced audio ends a run)
//  5. long (~190 ms ≈ one vibrato period) median → vibrato-free contour;
//     its local slope marks glides / scoops as transitions rather than notes
//  6. global tuning offset (circular mean over stable frames) — people rarely hum at A=440
//  7. semitone quantisation with hysteresis → segments; transitions are given to neighbours
//  8. energy valleys split re-articulated repeats of the same pitch ("da-da")
//  9. sub-90 ms fragments are absorbed into neighbours; final pitch = median of stable frames

import { freqToMidiFloat, midiToName } from "../music/notes";
import type { DetectedNote } from "../music/types";
import { decimate, highPassFilter } from "./dsp";
import { rms, yin } from "./yin";

export interface AnalysisResult {
  notes: DetectedNote[];
  tuningOffsetCents: number;
  tempo: number | null;
  voicedRatio: number;
  peakLevel: number;
  /** 0..1 duration-weighted average pitch-detection confidence across detected notes */
  overallConfidence: number;
  /** estimated signal-to-noise ratio in dB (loud 95th percentile vs quiet 10th percentile) */
  snrDb: number;
  /** number of digital-zero capture dropouts repaired prior to analysis */
  dropoutCount: number;
  /** framewise pitch track (tuning-corrected MIDI float, or null when unvoiced) */
  track: { t: number; midi: number | null }[];
  warning?: string;
}

export interface AnalysisParams {
  hopSeconds: number;
  yinThreshold: number;
  minProbability: number;
  minFreq: number;
  maxFreq: number;
  runGapFrames: number;
  shortMedianHalf: number;
  shortSlopeSpan: number;
  longMedianHalf: number;
  longSlopeSpan: number;
  wideVibratoRms: number;
  glideSlope: number;
  hysteresis: number;
  dipRatio: number;
  minNoteFrames: number;
  minStableFrames: number;
  minStablePassing: number;
  passingPlateauFrames: number;
  plateauTolerance: number;
  plateauMaxSlope: number;
  maxNotes: number;
}

/** Tunables — exported so tests document the behaviour they rely on. */
export const ANALYSIS: AnalysisParams = {
  hopSeconds: 0.01,
  yinThreshold: 0.15,
  minProbability: 0.72,
  minFreq: 70,
  maxFreq: 1100,
  runGapFrames: 3, // ≥ 30 ms unvoiced ends a run (articulation gap)
  shortMedianHalf: 3, // ±3 frames ≈ 70 ms contour for ordinary humming (keeps fast notes)
  shortSlopeSpan: 3,
  longMedianHalf: 9, // ±9 frames ≈ 190 ms ≈ one vibrato period, used when vibrato is wide
  longSlopeSpan: 4,
  wideVibratoRms: 0.22, // semitones RMS around the long contour that counts as wide vibrato
  glideSlope: 0.06, // semitones / frame (6 st/s) → transition
  hysteresis: 0.65, // semitones of deviation before switching note
  dipRatio: 0.55, // energy valley depth that signals a re-articulation
  minNoteFrames: 9, // 90 ms
  minStableFrames: 5, // ≥ 50 ms of steady pitch before a pitch can become a note
  minStablePassing: 10, // ≥ 100 ms for a pitch lying between its neighbours (slide pockets)…
  passingPlateauFrames: 8, // …unless it sits flat on the semitone for ≥ 80 ms
  plateauTolerance: 0.3, // semitones from the note centre that count as "on the note"
  plateauMaxSlope: 0.05, // and the contour must be nearly flat there (a slow slide is not)
  maxNotes: 64,
};

interface Seg {
  a: number; // first frame (inclusive)
  b: number; // last frame (inclusive)
  q: number; // quantised MIDI
  artic: boolean; // starts at an articulation boundary (run start or energy valley)
  stable: number; // number of stable (non-glide) frames supporting this pitch
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

/** Circular mean of fractional semitone deviations → tuning offset in (-0.5, 0.5]. */
function tuningOffset(values: number[]): number {
  let sx = 0,
    sy = 0;
  for (const v of values) {
    const a = 2 * Math.PI * (v - Math.round(v));
    sx += Math.cos(a);
    sy += Math.sin(a);
  }
  return values.length ? Math.atan2(sy, sx) / (2 * Math.PI) : 0;
}

/**
 * Conceal capture dropouts. Under CPU load the browser can deliver a burst of exact digital zeros
 * (missed audio callbacks); left alone, a 30 ms dropout splits one note into two. A dropout cuts off
 * abruptly at full level, whereas a deliberate articulation gap ("da-da") has a decay before it and
 * an attack after it — so only short zero-runs flanked by strong signal on BOTH sides are filled,
 * by repeating the preceding pitch period (waveform substitution). Real microphone silence is
 * never exactly zero, so ordinary pauses are untouched.
 */
export function concealDropouts(input: Float32Array, sr: number): { samples: Float32Array; concealed: number } {
  const minRun = Math.max(16, Math.round(sr * 0.0007));
  const maxRun = Math.round(sr * 0.04);
  const edge = Math.round(sr * 0.006); // 6 ms either side
  const ctx = Math.round(sr * 0.05);
  let out: Float32Array | null = null;
  let concealed = 0;
  let i = 0;
  while (i < input.length) {
    if (input[i] !== 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < input.length && input[j] === 0) j++;
    const len = j - i;
    if (len >= minRun && len <= maxRun && i - ctx >= 0 && j + ctx <= input.length) {
      const before = rms(input, i - edge, edge);
      const after = rms(input, j, edge);
      const local = Math.max(rms(input, i - ctx, ctx), rms(input, j, ctx));
      if (local > 0.004 && before > 0.5 * local && after > 0.5 * local) {
        const src: Float32Array = out ?? (out = Float32Array.from(input));
        const p = yin(input, sr, { minFreq: 60, maxFreq: 1100 }, i - ctx, ctx);
        const period = p.freq > 0 ? Math.max(1, Math.round(sr / p.freq)) : len;
        for (let k = 0; k < len; k++) src[i + k] = input[i - period + (k % period)];
        concealed++;
      }
    }
    i = j;
  }
  return { samples: out ?? input, concealed };
}

/** Median contour of `c` over ±half frames, restricted to the run [ra, rb]. */
function medianContour(c: (number | null)[], ra: number, rb: number, half: number, out: (number | null)[]) {
  for (let i = ra; i <= rb; i++) {
    if (c[i] === null) {
      out[i] = null;
      continue;
    }
    const vals: number[] = [];
    for (let k = Math.max(ra, i - half); k <= Math.min(rb, i + half); k++) if (c[k] !== null) vals.push(c[k] as number);
    out[i] = median(vals);
  }
}

/** Local slope (semitones per frame) of a contour over ±span frames within the run. */
function contourSlope(s: (number | null)[], ra: number, rb: number, span: number, out: number[]) {
  for (let i = ra; i <= rb; i++) {
    if (s[i] === null) {
      out[i] = Infinity;
      continue;
    }
    let j1 = Math.max(ra, i - span);
    let j2 = Math.min(rb, i + span);
    while (j1 < i && s[j1] === null) j1++;
    while (j2 > i && s[j2] === null) j2--;
    out[i] = j2 > j1 ? ((s[j2] as number) - (s[j1] as number)) / (j2 - j1) : 0;
  }
}

/** Slope of contour s at i over ±2 frames, clipped to [a, b]. */
function slopeAt(s: (number | null)[], i: number, a: number, b: number): number {
  let j1 = Math.max(a, i - 2);
  let j2 = Math.min(b, i + 2);
  while (j1 < i && s[j1] === null) j1++;
  while (j2 > i && s[j2] === null) j2--;
  return j2 > j1 ? ((s[j2] as number) - (s[j1] as number)) / (j2 - j1) : 0;
}

export function analyzeMelody(rawInput: Float32Array, inputRate: number, overrides: Partial<AnalysisParams> = {}): AnalysisResult {
  const P: AnalysisParams = { ...ANALYSIS, ...overrides };
  // Repair exact digital-zero dropouts BEFORE filtering so zero-runs remain intact for detection.
  const { samples: repaired, concealed: dropoutCount } = concealDropouts(rawInput, inputRate);
  let peak = 0;
  for (let i = 0; i < repaired.length; i++) peak = Math.max(peak, Math.abs(repaired[i]));

  // Anti-aliased decimation to ~16 kHz, then 6th-order Butterworth HPF (72 Hz) to strip DC offset,
  // mains hum (50/60 Hz) and room rumble with 3x lower cost and tighter numerical conditioning.
  const factor = Math.max(1, Math.floor(inputRate / 16000));
  const sr = inputRate / factor;
  const samples = highPassFilter(decimate(repaired, inputRate, factor), sr, 72);
  const win = 1024;
  const hop = Math.max(1, Math.round(sr * P.hopSeconds));
  const frameDur = hop / sr;
  const envHalf = Math.round(sr * 0.01); // 20 ms energy window
  const scratch = new Float32Array(win / 2);

  const empty: AnalysisResult = {
    notes: [],
    tuningOffsetCents: 0,
    tempo: null,
    voicedRatio: 0,
    peakLevel: peak,
    overallConfidence: 0,
    snrDb: 0,
    dropoutCount,
    track: [],
  };

  // ---- 1+2. framewise pitch, periodicity and short-window energy ----
  const raw: (number | null)[] = [];
  const prob: number[] = [];
  const env: number[] = [];
  const times: number[] = [];
  for (let off = 0; off + win <= samples.length; off += hop) {
    const center = off + win / 2;
    const r = yin(samples, sr, { threshold: P.yinThreshold, minFreq: P.minFreq, maxFreq: P.maxFreq }, off, win, scratch);
    raw.push(r.freq > 0 ? freqToMidiFloat(r.freq) : null);
    prob.push(r.probability);
    const es = Math.max(0, Math.round(center - envHalf));
    env.push(rms(samples, es, Math.min(2 * envHalf, samples.length - es)));
    times.push(center / sr);
  }
  const n = raw.length;
  if (n < 10) return { ...empty, warning: "The recording is too short to analyse." };

  // Adaptive gate. The quiet-percentile term is capped relative to the loud level so that a
  // recording with no silence at all (continuous humming) can't gate itself out, and the absolute
  // floor is tiny because echo cancellation / AGC are disabled and some mics are very quiet.
  const loud = percentile(env, 0.95);
  if (loud < 0.002) return { ...empty, warning: "We barely heard anything — check your microphone and hum a little louder." };
  const quiet = percentile(env, 0.1);
  const snrDb = Math.round(20 * Math.log10(loud / Math.max(quiet, 1e-5)) * 10) / 10;
  const gate = Math.max(0.0012, loud * 0.1, Math.min(quiet * 2.5, loud * 0.3));
  const voiced = raw.map((m, i) => m !== null && prob[i] >= P.minProbability && env[i] >= gate);

  // ---- 3. 5-frame median over voiced neighbours, then isolated octave-jump repair ----
  const c: (number | null)[] = raw.map((_, i) => {
    if (!voiced[i]) return null;
    const neigh: number[] = [];
    for (let k = -2; k <= 2; k++) if (voiced[i + k]) neigh.push(raw[i + k] as number);
    return neigh.length >= 3 ? median(neigh) : null;
  });
  for (let i = 0; i < n; i++) {
    const v = c[i];
    if (v === null) continue;
    const neigh: number[] = [];
    for (let k = -8; k <= 8; k++) {
      const g = c[i + k];
      if (k !== 0 && g !== null && g !== undefined) neigh.push(g);
    }
    if (neigh.length < 4) continue;
    const m = median(neigh);
    if (Math.abs(v - 12 - m) < 1.5) c[i] = v - 12;
    else if (Math.abs(v + 12 - m) < 1.5) c[i] = v + 12;
  }

  const voicedCount = c.filter((v) => v !== null).length;
  const voicedRatio = voicedCount / n;
  if (voicedCount < 15) {
    return {
      ...empty,
      voicedRatio,
      track: times.map((t, i) => ({ t, midi: c[i] })),
      warning: "We couldn't find a clear melody. Try humming steadier, distinct notes in a quiet room.",
    };
  }

  // ---- 4. voiced runs ----
  const runs: [number, number][] = [];
  let runStart = -1,
    last = -1;
  for (let i = 0; i < n; i++) {
    if (c[i] === null) continue;
    if (runStart === -1) runStart = i;
    else if (i - last - 1 >= P.runGapFrames) {
      runs.push([runStart, last]);
      runStart = i;
    }
    last = i;
  }
  if (runStart !== -1) runs.push([runStart, last]);

  // ---- 5. vibrato-aware contour + slope-based stability, chosen per run ----
  // A long (~190 ms) median cancels wide vibrato but swallows fast notes; a short one keeps fast
  // notes but lets wide vibrato through. Measure each run's vibrato depth (residual around the
  // long contour on its flat parts) and pick the contour that suits it.
  const s: (number | null)[] = new Array(n).fill(null);
  const stable: boolean[] = new Array(n).fill(false);
  const longC: (number | null)[] = new Array(n).fill(null);
  const longSl: number[] = new Array(n).fill(Infinity);
  const shortC: (number | null)[] = new Array(n).fill(null);
  const shortSl: number[] = new Array(n).fill(Infinity);
  for (const [ra, rb] of runs) {
    medianContour(c, ra, rb, P.longMedianHalf, longC);
    contourSlope(longC, ra, rb, P.longSlopeSpan, longSl);
    let sum = 0,
      cnt = 0;
    for (let i = ra; i <= rb; i++) {
      if (c[i] !== null && longC[i] !== null && Math.abs(longSl[i]) < 0.03) {
        const r = (c[i] as number) - (longC[i] as number);
        sum += r * r;
        cnt++;
      }
    }
    const wide = cnt >= 10 && Math.sqrt(sum / cnt) > P.wideVibratoRms;
    if (!wide) {
      medianContour(c, ra, rb, P.shortMedianHalf, shortC);
      contourSlope(shortC, ra, rb, P.shortSlopeSpan, shortSl);
    }
    const contour = wide ? longC : shortC;
    const slope = wide ? longSl : shortSl;
    for (let i = ra; i <= rb; i++) {
      s[i] = contour[i];
      stable[i] = contour[i] !== null && Math.abs(slope[i]) <= P.glideSlope;
    }
  }

  // ---- 6. tuning offset ----
  const stableVals = s.filter((v, i): v is number => v !== null && stable[i]);
  const offset = tuningOffset(stableVals.length >= 10 ? stableVals : (s.filter((v) => v !== null) as number[]));

  // energy envelope smoothed over 3 frames, for articulation detection
  const envS = env.map((_, i) => (env[Math.max(0, i - 1)] + env[i] + env[Math.min(n - 1, i + 1)]) / 3);

  const allSegs: Seg[] = [];
  for (const [ra, rb] of runs) {
    // ---- 7. quantise stable frames with hysteresis → segments ----
    let segs: Seg[] = [];
    let cur: number | null = null;
    for (let i = ra; i <= rb; i++) {
      if (!stable[i] || s[i] === null) continue;
      const v = (s[i] as number) - offset;
      if (cur === null || Math.abs(v - cur) > P.hysteresis) cur = Math.round(v);
      const lastSeg = segs[segs.length - 1];
      if (lastSeg && lastSeg.q === cur) {
        lastSeg.b = i; // same pitch, possibly across a few transition frames
        lastSeg.stable++;
      } else segs.push({ a: i, b: i, q: cur, artic: false, stable: 1 });
    }
    // A pitch must be held steadily for a minimum time to count as a note; brief "stable" pockets
    // in the middle of a slow slide are transitions. Filter BEFORE handing out transition frames,
    // otherwise a pocket would inherit half of the glide and look like a real note.
    // Evidence that a pitch was really held: frames that sit on the note AND are nearly flat.
    // (A slow slide also spends time within ±30 ¢ of every semitone it passes, but isn't flat.)
    // Counted out to the neighbouring segments, because a fast note's plateau extends beyond
    // its few low-slope frames.
    const plateau = (list: Seg[], k: number) => {
      const sg = list[k];
      const lo = k > 0 ? list[k - 1].b + 1 : ra;
      const hi = k + 1 < list.length ? list[k + 1].a - 1 : rb;
      let cnt = 0;
      for (let i = lo; i <= hi; i++) {
        if (c[i] === null || s[i] === null) continue;
        const flat = Math.abs(slopeAt(s, i, lo, hi)) <= P.plateauMaxSlope;
        if (flat && Math.abs((c[i] as number) - offset - sg.q) <= P.plateauTolerance) cnt++;
      }
      return cnt;
    };
    {
      const cand = segs;
      segs = mergeSame(cand.filter((sg, k) => sg.stable >= P.minStableFrames || plateau(cand, k) >= P.minStableFrames));
    }
    // Pockets lying strictly between both neighbours (a passing point inside a slide, where
    // vibrato momentarily cancels the glide) must be held longer — or sit flat on the semitone —
    // to count as real notes. Genuine fast passing notes satisfy the plateau test.
    {
      const cand = segs;
      segs = mergeSame(
        cand.filter((sg, k) => {
          const prev = cand[k - 1];
          const next = cand[k + 1];
          if (!prev || !next) return true;
          const between = (sg.q - prev.q) * (next.q - sg.q) > 0;
          if (!between || sg.stable >= P.minStablePassing) return true;
          return plateau(cand, k) >= P.passingPlateauFrames;
        }),
      );
    }
    if (!segs.length) continue; // a run that is all glide (a siren) carries no note
    // hand transition frames to neighbours (split at the midpoint)
    segs[0].a = ra;
    segs[0].artic = true;
    segs[segs.length - 1].b = rb;
    for (let k = 0; k + 1 < segs.length; k++) {
      const mid = Math.floor((segs[k].b + segs[k + 1].a) / 2);
      segs[k].b = Math.max(segs[k].b, Math.min(mid, segs[k + 1].a - 1));
      segs[k + 1].a = segs[k].b + 1;
    }
    segs = mergeSame(segs);

    // ---- 8. energy valleys → re-articulated repeats ----
    segs = segs.flatMap((sg) => splitByValleys(sg, envS, P.dipRatio));

    // ---- 9. absorb fragments shorter than the minimum note length ----
    for (;;) {
      let k = -1;
      for (let j = 0; j < segs.length; j++) {
        const len = segs[j].b - segs[j].a + 1;
        if (len < P.minNoteFrames && (k === -1 || len < segs[k].b - segs[k].a + 1)) k = j;
      }
      if (k === -1) break;
      const sg = segs[k];
      const prev = segs[k - 1];
      const next = segs[k + 1];
      if (!prev && !next) {
        segs.splice(k, 1); // isolated blip
        continue;
      }
      const target =
        !next ? prev : !prev ? next : Math.abs(prev.q - sg.q) !== Math.abs(next.q - sg.q) ? (Math.abs(prev.q - sg.q) < Math.abs(next.q - sg.q) ? prev : next) : prev.b - prev.a >= next.b - next.a ? prev : next;
      if (target === prev) prev.b = sg.b;
      else {
        next.a = sg.a;
        next.artic = next.artic || sg.artic;
      }
      segs.splice(k, 1);
    }

    // final pitch per segment from the stable part of the 5-frame-median track
    for (const sg of segs) {
      const vals: number[] = [];
      for (let i = sg.a; i <= sg.b; i++) if (c[i] !== null && stable[i]) vals.push((c[i] as number) - offset);
      if (!vals.length) for (let i = sg.a; i <= sg.b; i++) if (c[i] !== null) vals.push((c[i] as number) - offset);
      if (vals.length) sg.q = Math.round(median(vals));
    }
    allSegs.push(...mergeSame(segs));
  }

  const notes: DetectedNote[] = allSegs
    .map((sg) => {
      const vals: number[] = [];
      const probs: number[] = [];
      for (let i = sg.a; i <= sg.b; i++) {
        if (c[i] !== null) {
          probs.push(prob[i]);
          if (stable[i]) vals.push((c[i] as number) - offset);
        }
      }
      const m = vals.length ? median(vals) : sg.q;
      return {
        midi: sg.q,
        name: midiToName(sg.q),
        start: Math.max(0, times[sg.a] - frameDur / 2),
        duration: (sg.b - sg.a + 1) * frameDur,
        cents: Math.round((m - sg.q) * 100),
        confidence: probs.length ? Math.round((probs.reduce((x, y) => x + y, 0) / probs.length) * 100) / 100 : 0,
      };
    })
    .filter((nt) => nt.duration >= 0.08)
    .slice(0, P.maxNotes);

  // ---- rough tempo from inter-onset intervals ----
  let tempo: number | null = null;
  if (notes.length >= 4) {
    const iois: number[] = [];
    for (let i = 1; i < notes.length; i++) iois.push(notes[i].start - notes[i - 1].start);
    const beat = median(iois);
    if (beat > 0) {
      let bpm = 60 / beat;
      while (bpm < 60) bpm *= 2;
      while (bpm > 160) bpm /= 2;
      tempo = Math.round(bpm);
    }
  }

  let warning: string | undefined;
  if (notes.length === 0) warning = "No stable notes were found. Try holding each note a little longer.";
  else if (notes.length < 4) warning = "Only a few notes were detected — a longer phrase gives better key and chord results.";

  let totalDur = 0;
  let weightedConf = 0;
  for (const nt of notes) {
    totalDur += nt.duration;
    weightedConf += nt.confidence * nt.duration;
  }
  const overallConfidence = totalDur > 0 ? Math.round((weightedConf / totalDur) * 100) / 100 : 0;

  return {
    notes,
    tuningOffsetCents: Math.round(offset * 100),
    tempo,
    voicedRatio,
    peakLevel: peak,
    overallConfidence,
    snrDb,
    dropoutCount,
    track: times.map((t, i) => ({ t, midi: c[i] === null ? null : (c[i] as number) - offset })),
    warning,
  };
}

/** Merge neighbouring segments of the same pitch unless the later one starts a new articulation. */
function mergeSame(segs: Seg[]): Seg[] {
  const out: Seg[] = [];
  for (const sg of segs) {
    const prev = out[out.length - 1];
    // Callers only pass segments of one run in time order, so "neighbouring" here means nothing
    // else sits between them — any frames in between are transitions of the same pitch.
    if (prev && prev.q === sg.q && !sg.artic) {
      prev.b = Math.max(prev.b, sg.b);
      prev.stable += sg.stable;
    } else out.push({ ...sg });
  }
  return out;
}

/** Recursively split a same-pitch segment at energy valleys (re-articulated repeated notes). */
function splitByValleys(sg: Seg, envS: number[], ratio: number): Seg[] {
  const minPart = 6;
  let best = -1;
  let bestDepth = ratio;
  for (let j = sg.a + minPart; j <= sg.b - minPart; j++) {
    let isMin = true;
    for (let k = -3; k <= 3 && isMin; k++) if (k !== 0 && envS[j + k] < envS[j]) isMin = false;
    if (!isMin) continue;
    let lp = 0,
      rp = 0;
    for (let k = sg.a; k <= j; k++) lp = Math.max(lp, envS[k]);
    for (let k = j; k <= sg.b; k++) rp = Math.max(rp, envS[k]);
    const depth = envS[j] / Math.max(1e-9, Math.min(lp, rp));
    if (depth < bestDepth) {
      bestDepth = depth;
      best = j;
    }
  }
  if (best === -1) return [sg];
  const left: Seg = { ...sg, b: best - 1 };
  const right: Seg = { ...sg, a: best + 1, artic: true };
  return [...splitByValleys(left, envS, ratio), ...splitByValleys(right, envS, ratio)];
}
