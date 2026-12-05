// Formant-preserving pitch shifting of a monophonic voice with TD-PSOLA
// (Time-Domain Pitch-Synchronous Overlap-Add). Pure TypeScript, no dependencies, works offline in
// the browser and in Node tests.
//
// Why PSOLA: the voice is a train of glottal pulses filtered by the vocal tract. PSOLA cuts the
// recording into two-period grains centred on each pulse and re-spaces them at the new pitch
// period. Each grain keeps its own spectral envelope, so the formants (the "who is singing"
// timbre) stay put while the pitch moves — unlike resampling, which produces a chipmunk voice.
// Duration is unchanged, so harmony tracks stay sample-aligned with the original recording.

import { decimate, highPassFilter } from "./dsp";
import { yin } from "./yin";

export interface PitchTrack {
  sampleRate: number;
  /** hop between frames, in input samples */
  hop: number;
  /** input-sample position of frame 0's centre */
  offset: number;
  /** fundamental per frame in Hz (0 = unvoiced) */
  f0: Float32Array;
}

export interface PitchMarks {
  marks: number[];
  voiced: boolean[];
  period: number[];
}

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

/** Dense (5 ms) pitch track for pitch marking. Uses anti-aliased decimation + 72 Hz HPF. */
export function trackPitch(samples: Float32Array, sampleRate: number): PitchTrack {
  const factor = Math.max(1, Math.floor(sampleRate / 16000));
  const sr = sampleRate / factor;
  const dec = highPassFilter(decimate(samples, sampleRate, factor), sr, 72);
  const win = 2 * Math.round(sr * 0.02); // 40 ms
  const hopDec = Math.max(1, Math.round(sr * 0.005));
  const n = Math.max(0, Math.floor((dec.length - win) / hopDec) + 1);
  const raw = new Float32Array(n);
  const level = new Float32Array(n);
  const prob = new Float32Array(n);
  const scratch = new Float32Array(win / 2);
  for (let i = 0; i < n; i++) {
    const r = yin(dec, sr, { minFreq: 70, maxFreq: 1000, threshold: 0.15 }, i * hopDec, win, scratch);
    raw[i] = r.freq;
    level[i] = r.rms;
    prob[i] = r.probability;
  }
  const sorted = Array.from(level).sort((a, b) => a - b);
  const loud = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  const gate = Math.max(0.0015, loud * 0.08);
  const voiced = (i: number) => raw[i] > 0 && prob[i] >= 0.7 && level[i] >= gate;
  const f0 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!voiced(i)) continue;
    const neigh: number[] = [];
    for (let k = -2; k <= 2; k++) if (i + k >= 0 && i + k < n && voiced(i + k)) neigh.push(raw[i + k]);
    f0[i] = neigh.length >= 3 ? median(neigh) : 0;
  }
  // bridge 1–2 frame dropouts inside a steady note
  for (let i = 1; i < n - 1; i++) {
    if (f0[i] > 0) continue;
    let j = i;
    while (j < n && f0[j] === 0 && j - i < 3) j++;
    if (j < n && j - i <= 2 && f0[i - 1] > 0 && f0[j] > 0 && Math.max(f0[i - 1], f0[j]) / Math.min(f0[i - 1], f0[j]) < 1.12) {
      for (let k = i; k < j; k++) f0[k] = f0[i - 1] + ((f0[j] - f0[i - 1]) * (k - i + 1)) / (j - i + 1);
    }
  }
  return { sampleRate, hop: hopDec * factor, offset: (win / 2) * factor, f0 };
}

export function f0At(track: PitchTrack, sample: number): number {
  const i = Math.round((sample - track.offset) / track.hop);
  return track.f0[Math.max(0, Math.min(track.f0.length - 1, i))] ?? 0;
}

/** Detect whether glottal waveform peaks are sharper on the positive (+1) or negative (-1) side. */
function detectPolarity(samples: Float32Array, track: PitchTrack): 1 | -1 {
  let posEnergy = 0;
  let negEnergy = 0;
  const step = Math.max(1, Math.floor(track.hop));
  for (let i = 0; i < track.f0.length; i++) {
    if (track.f0[i] <= 0) continue;
    const center = track.offset + i * track.hop;
    const end = Math.min(samples.length, center + step);
    let mx = 0;
    let mn = 0;
    for (let j = Math.max(0, center - step); j < end; j++) {
      const v = samples[j];
      if (v > mx) mx = v;
      if (v < mn) mn = v;
    }
    posEnergy += mx * mx;
    negEnergy += mn * mn;
  }
  return negEnergy > posEnergy * 1.05 ? -1 : 1;
}

/** Pitch marks: one per glottal period (dominant-polarity waveform peak) in voiced regions, fixed 5 ms steps elsewhere. */
export function pitchMarks(samples: Float32Array, track: PitchTrack): PitchMarks {
  const N = samples.length;
  const sr = track.sampleRate;
  const step = Math.max(1, Math.round(sr * 0.005));
  const sign = detectPolarity(samples, track);
  const out: PitchMarks = { marks: [], voiced: [], period: [] };
  let pos = 0;
  let prev = -1;
  while (pos < N) {
    const f = f0At(track, pos);
    if (f > 0) {
      const P = sr / f;
      let lo: number;
      let hi: number;
      if (prev >= 0) {
        lo = Math.max(prev + Math.round(P * 0.5), Math.round(prev + P * 0.7));
        hi = Math.round(prev + P * 1.3);
      } else {
        lo = pos;
        hi = Math.round(pos + P);
      }
      hi = Math.min(hi, N - 1);
      if (lo > hi) break;
      let best = lo;
      let bestVal = samples[lo] * sign;
      for (let i = lo + 1; i <= hi; i++) {
        const v = samples[i] * sign;
        if (v > bestVal) {
          bestVal = v;
          best = i;
        }
      }
      out.marks.push(best);
      out.voiced.push(true);
      out.period.push(P);
      prev = best;
      pos = best + Math.round(P);
    } else {
      out.marks.push(pos);
      out.voiced.push(false);
      out.period.push(step);
      prev = -1;
      pos += step;
    }
  }
  return out;
}

function localPeriod(pm: PitchMarks, k: number): number {
  const p = pm.period[k];
  const a = k > 0 && pm.voiced[k - 1] ? pm.marks[k] - pm.marks[k - 1] : 0;
  const b = k + 1 < pm.marks.length && pm.voiced[k + 1] ? pm.marks[k + 1] - pm.marks[k] : 0;
  const ok = (d: number) => d > p * 0.7 && d < p * 1.4;
  if (ok(a) && ok(b)) return (a + b) / 2;
  if (ok(a)) return a;
  if (ok(b)) return b;
  return p;
}

/** Smooth 0..1 voicing envelope per sample (20 ms ramps), used to gate harmony to sung regions. */
export function voicingEnvelope(track: PitchTrack, length: number): Float32Array {
  const n = track.f0.length;
  const v = new Float32Array(n);
  const R = 2; // ±2 hops ≈ ±10 ms moving average → ~20 ms ramps
  for (let i = 0; i < n; i++) {
    let s = 0;
    let c = 0;
    for (let k = -R; k <= R; k++) {
      if (i + k < 0 || i + k >= n) continue;
      s += track.f0[i + k] > 0 ? 1 : 0;
      c++;
    }
    v[i] = c ? s / c : 0;
  }
  const env = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const x = (i - track.offset) / track.hop;
    const i0 = Math.max(0, Math.min(n - 1, Math.floor(x)));
    const i1 = Math.min(n - 1, i0 + 1);
    const fr = Math.max(0, Math.min(1, x - i0));
    env[i] = n ? v[i0] * (1 - fr) + v[i1] * fr : 0;
  }
  return env;
}

export interface PsolaOptions {
  /** reuse a pitch track / marks computed once per recording */
  track?: PitchTrack;
  marks?: PitchMarks;
  /** silence the output wherever the original is unvoiced (breaths, pauses) — default true */
  gate?: boolean;
  /** gently match voiced RMS to the original recording so shifted voices stay balanced — default true */
  matchLevel?: boolean;
}

/**
 * Pitch-shift `samples` by a time-varying number of semitones (`shiftAt(seconds)`), preserving
 * formants and duration. The input array is never modified.
 */
export function psolaShift(samples: Float32Array, sampleRate: number, shiftAt: (t: number) => number, opts: PsolaOptions = {}): Float32Array {
  const N = samples.length;
  const track = opts.track ?? trackPitch(samples, sampleRate);
  const pm = opts.marks ?? pitchMarks(samples, track);
  const out = new Float32Array(N);
  if (!pm.marks.length) return out;
  const wsum = new Float32Array(N);
  let ts = pm.marks[0];
  let k = 0;
  let prevVoiced = false;
  while (ts < N) {
    while (k + 1 < pm.marks.length && Math.abs(pm.marks[k + 1] - ts) <= Math.abs(pm.marks[k] - ts)) k++;
    const m = pm.marks[k];
    const voiced = pm.voiced[k];
    // Entering a sung region: re-sync the synthesis grid forward (never jump backwards and double-write).
    if (voiced && !prevVoiced && m > ts) ts = m;
    prevVoiced = voiced;
    const P = voiced ? localPeriod(pm, k) : pm.period[k];
    const ratio = voiced ? Math.pow(2, shiftAt(ts / sampleRate) / 12) : 1;
    // On downward shifts (ratio < 1), synthesis marks spread farther apart; gently widen the Hann
    // window (up to 1.25×P) so adjacent grains still overlap smoothly without amplitude tremolo.
    const half = Math.max(2, Math.round(P * (ratio < 1 ? Math.min(1.25, 1 / Math.sqrt(ratio)) : 1)));
    const t0 = Math.round(ts);
    const invHalf = Math.PI / (half + 1);
    for (let j = -half; j <= half; j++) {
      const src = m + j;
      const dst = t0 + j;
      if (src < 0 || src >= N || dst < 0 || dst >= N) continue;
      const w = 0.5 + 0.5 * Math.cos(invHalf * j);
      out[dst] += samples[src] * w;
      wsum[dst] += w;
    }
    // Step by the actual distance to the next pitch mark, so that with ratio 1 every grain lands
    // exactly on its own mark (perfect reconstruction) and shifted output has no drift.
    const next = k + 1 < pm.marks.length && voiced && pm.voiced[k + 1] ? pm.marks[k + 1] - m : P;
    const step = next > P * 0.7 && next < P * 1.4 ? next : P;
    ts += step / ratio;
  }
  for (let i = 0; i < N; i++) out[i] = wsum[i] > 1e-4 ? out[i] / Math.max(wsum[i], 0.18) : 0;
  const env = opts.gate !== false || opts.matchLevel !== false ? voicingEnvelope(track, N) : null;
  if (opts.gate !== false && env) {
    for (let i = 0; i < N; i++) out[i] *= env[i];
  }
  if (opts.matchLevel !== false && env) {
    let inE = 0;
    let outE = 0;
    for (let i = 0; i < N; i += 2) {
      if (env[i] > 0.5) {
        inE += samples[i] * samples[i];
        outE += out[i] * out[i];
      }
    }
    if (inE > 1e-9 && outE > 1e-9) {
      const gain = Math.max(0.7, Math.min(1.35, Math.sqrt(inE / outE)));
      if (Math.abs(gain - 1) > 0.03) {
        for (let i = 0; i < N; i++) out[i] *= gain;
      }
    }
  }
  return out;
}
