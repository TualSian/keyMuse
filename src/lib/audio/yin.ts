// YIN fundamental-frequency estimator (de Cheveigné & Kawahara, 2002).
// Pure function, no DOM — used live (tuner, recording meter) and offline (melody analysis).

export interface PitchResult {
  freq: number; // Hz, 0 when unvoiced
  /** 0..1, 1 = perfectly periodic */
  probability: number;
  rms: number;
}

export interface YinOptions {
  threshold?: number;
  minFreq?: number;
  maxFreq?: number;
  /** Guard against reading one octave too high when the fundamental is weak (default true). */
  octaveCheck?: boolean;
}

export function rms(buf: Float32Array, start = 0, len = buf.length): number {
  if (len <= 0) return 0;
  let s = 0;
  const end = Math.min(buf.length, start + len);
  const actual = end - start;
  if (actual <= 0) return 0;
  for (let i = start; i < end; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / actual);
}

/**
 * Run YIN over `len` samples of `buf` starting at `offset`.
 * `scratch` (length >= len/2) can be passed to avoid allocations in hot loops.
 */
export function yin(
  buf: Float32Array,
  sampleRate: number,
  opts: YinOptions = {},
  offset = 0,
  len = buf.length - offset,
  scratch?: Float32Array,
): PitchResult {
  const threshold = opts.threshold ?? 0.15;
  const minFreq = opts.minFreq ?? 60;
  const maxFreq = opts.maxFreq ?? 1200;
  const half = Math.floor(len / 2);
  const level = rms(buf, offset, len);
  const tauMin = Math.max(2, Math.floor(sampleRate / maxFreq));
  const tauMax = Math.min(half - 1, Math.ceil(sampleRate / minFreq));
  if (tauMax <= tauMin) return { freq: 0, probability: 0, rms: level };

  const d = scratch && scratch.length >= half ? scratch : new Float32Array(half);
  // Step 1+2: difference function (4x unrolled for V8 throughput)
  d[0] = 0;
  const half4 = half - (half & 3);
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    let i = 0;
    const baseA = offset;
    const baseB = offset + tau;
    for (; i < half4; i += 4) {
      const d0 = buf[baseA + i] - buf[baseB + i];
      const d1 = buf[baseA + i + 1] - buf[baseB + i + 1];
      const d2 = buf[baseA + i + 2] - buf[baseB + i + 2];
      const d3 = buf[baseA + i + 3] - buf[baseB + i + 3];
      sum += d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3;
    }
    for (; i < half; i++) {
      const delta = buf[baseA + i] - buf[baseB + i];
      sum += delta * delta;
    }
    d[tau] = sum;
  }
  // Step 3: cumulative mean normalised difference
  d[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += d[tau];
    d[tau] = running === 0 ? 1 : (d[tau] * tau) / running;
  }
  // Step 4: absolute threshold
  let tauEst = -1;
  for (let tau = tauMin; tau <= tauMax; tau++) {
    if (d[tau] < threshold) {
      while (tau + 1 <= tauMax && d[tau + 1] < d[tau]) tau++;
      tauEst = tau;
      break;
    }
  }
  if (tauEst === -1) {
    // no dip under threshold: take global minimum but report low probability
    let minVal = Infinity;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (d[tau] < minVal) {
        minVal = d[tau];
        tauEst = tau;
      }
    }
    const probability = Math.max(0, 1 - minVal);
    if (probability < 0.6) return { freq: 0, probability, rms: level };
  }
  // Step 4b: octave-error guard. When the fundamental is weak (a low hum through a phone mic that
  // filters out bass, for example) the half-period dip can fall under the threshold first and YIN
  // reports one octave too HIGH. A genuinely periodic signal has d'(2τ) ≈ d'(τ); a missing
  // fundamental instead shows a markedly deeper dip at 2τ.
  // The same test at 3τ catches a voice whose 3rd harmonic dominates (a formant sitting on H3).
  if (opts.octaveCheck !== false && d[tauEst] > 0.02) {
    const base = tauEst;
    for (const mult of [2, 3]) {
      const tm = base * mult;
      if (tm + 2 > tauMax) break;
      let bestM = tm;
      for (let t = tm - 2; t <= tm + 2; t++) if (d[t] < d[bestM]) bestM = t;
      if (d[bestM] < 0.4 * d[base]) {
        tauEst = bestM;
        break;
      }
    }
  }
  // Step 5: parabolic interpolation
  let betterTau = tauEst;
  if (tauEst > 0 && tauEst < tauMax) {
    const s0 = d[tauEst - 1];
    const s1 = d[tauEst];
    const s2 = d[tauEst + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (denom !== 0) betterTau = tauEst + (s2 - s0) / denom;
  }
  const freq = sampleRate / betterTau;
  const probability = Math.max(0, Math.min(1, 1 - d[tauEst]));
  if (freq < minFreq || freq > maxFreq) return { freq: 0, probability: 0, rms: level };
  return { freq, probability, rms: level };
}
