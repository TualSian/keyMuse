// Shared pure-TypeScript audio DSP helpers (no DOM, zero dependencies).
// Used by melody analysis, PSOLA pitch tracking, live recording meter and the tuner.

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function highPassCoeffs(sampleRate: number, cutoffHz: number, q: number): BiquadCoeffs {
  const w0 = (2 * Math.PI * Math.min(cutoffHz, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 + cos) / (2 * a0),
    b1: -(1 + cos) / a0,
    b2: (1 + cos) / (2 * a0),
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function lowPassCoeffs(sampleRate: number, cutoffHz: number, q: number): BiquadCoeffs {
  const w0 = (2 * Math.PI * Math.min(cutoffHz, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 - cos) / (2 * a0),
    b1: (1 - cos) / a0,
    b2: (1 - cos) / (2 * a0),
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function applyBiquad(input: Float32Array, out: Float32Array, c: BiquadCoeffs): Float32Array {
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  const { b0, b1, b2, a1, a2 } = c;
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    out[i] = y0;
  }
  return out;
}

/**
 * 6th-order Butterworth high-pass filter (three cascaded biquads).
 * Strips DC offset, 50/60 Hz mains hum, AC room rumble and breath plosives (-19 dB at 50 Hz,
 * -14 dB at 55 Hz) while keeping sung fundamentals from ~82 Hz (E2) upwards virtually flat (-0.8 dB).
 * Does not mutate `input`.
 */
export function highPassFilter(input: Float32Array, sampleRate: number, cutoffHz = 72): Float32Array {
  if (!input.length || cutoffHz <= 0) return input;
  // 6th-order Butterworth pole Qs: 1 / (2 cos((2k+1)π/12)) for k = 0, 1, 2
  const out = new Float32Array(input.length);
  applyBiquad(input, out, highPassCoeffs(sampleRate, cutoffHz, 0.5176381));
  applyBiquad(out, out, highPassCoeffs(sampleRate, cutoffHz, Math.SQRT1_2));
  applyBiquad(out, out, highPassCoeffs(sampleRate, cutoffHz, 1.9318517));
  return out;
}

/**
 * Anti-aliased integer decimation: 2nd-order Butterworth low-pass at 0.42 × target Nyquist
 * followed by downsampling in a single pass. Prevents high-frequency harmonics from aliasing
 * into the vocal/instrument pitch band (unlike naive boxcar averaging).
 */
export function decimate(samples: Float32Array, sampleRate: number, factor: number, out?: Float32Array): Float32Array {
  if (factor <= 1) return samples;
  const outLen = Math.floor(samples.length / factor);
  const dst = out && out.length >= outLen ? out : new Float32Array(outLen);
  const targetSr = sampleRate / factor;
  const { b0, b1, b2, a1, a2 } = lowPassCoeffs(sampleRate, targetSr * 0.42, Math.SQRT1_2);
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  let k = 0;
  const limit = outLen * factor;
  for (let i = 0; i < limit; i++) {
    const x0 = samples[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    if ((i + 1) % factor === 0) dst[k++] = y0;
  }
  return dst;
}

/**
 * Real-time frame pre-processor for live tuner / pitch meter: removes DC mean and applies
 * anti-aliased decimation into a pre-allocated buffer (zero heap allocations per frame).
 */
export function prepareLiveFrame(
  input: Float32Array,
  sampleRate: number,
  targetMinSr: number,
  out: Float32Array,
): { buf: Float32Array; len: number; sr: number } {
  const factor = Math.max(1, Math.floor(sampleRate / targetMinSr));
  // Compute DC mean once
  let mean = 0;
  for (let i = 0; i < input.length; i++) mean += input[i];
  mean /= Math.max(1, input.length);

  if (factor <= 1) {
    const len = Math.min(input.length, out.length);
    for (let i = 0; i < len; i++) out[i] = input[i] - mean;
    return { buf: out, len, sr: sampleRate };
  }

  const outLen = Math.min(Math.floor(input.length / factor), out.length);
  const sr = sampleRate / factor;
  const { b0, b1, b2, a1, a2 } = lowPassCoeffs(sampleRate, sr * 0.42, Math.SQRT1_2);
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  let k = 0;
  const limit = outLen * factor;
  for (let i = 0; i < limit; i++) {
    const x0 = input[i] - mean;
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    if ((i + 1) % factor === 0) out[k++] = y0;
  }
  return { buf: out, len: outLen, sr };
}
