// Offline stereo mixdown + 16-bit PCM WAV encoding (pure; used for "Download mix").
// Panning uses the same equal-power law as the Web Audio StereoPannerNode used for live playback,
// so the downloaded file sounds like what the user heard.

export interface MixTrack {
  samples: Float32Array;
  gain: number; // linear
  pan: number; // -1 (left) … +1 (right)
  delay?: number; // seconds
  enabled: boolean;
}

export function panGains(pan: number): [number, number] {
  const x = (Math.max(-1, Math.min(1, pan)) + 1) / 2;
  return [Math.cos((x * Math.PI) / 2), Math.sin((x * Math.PI) / 2)];
}

/**
 * Sum enabled tracks into stereo; scales down if the sum would clip (> 0.98).
 * When `targetPeak` is provided (e.g. 0.89 for exported WAVs), gently boosts quiet mixes
 * up to `targetPeak` (capped at 6×) while still preventing clipping.
 */
export function mixToStereo(
  tracks: MixTrack[],
  sampleRate: number,
  opts: { targetPeak?: number } = {},
): { left: Float32Array; right: Float32Array; peak: number; scaled: number } {
  const active = tracks.filter((t) => t.enabled && t.gain > 0);
  const len = Math.max(0, ...active.map((t) => t.samples.length + Math.round((t.delay ?? 0) * sampleRate)));
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  for (const t of active) {
    const [gl, gr] = panGains(t.pan);
    const off = Math.round((t.delay ?? 0) * sampleRate);
    for (let i = 0; i < t.samples.length; i++) {
      const v = t.samples[i] * t.gain;
      left[i + off] += v * gl;
      right[i + off] += v * gr;
    }
  }
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  let scaled = 1;
  if (peak > 0.98) {
    scaled = 0.98 / peak;
  } else if (opts.targetPeak && peak > 1e-4 && peak < opts.targetPeak) {
    scaled = Math.min(6, opts.targetPeak / peak);
  }
  if (scaled !== 1) {
    for (let i = 0; i < len; i++) {
      left[i] *= scaled;
      right[i] *= scaled;
    }
  }
  return { left, right, peak, scaled };
}

/** Encode channels as an interleaved 16-bit PCM WAV file. */
export function encodeWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  const ch = channels.length;
  const frames = Math.max(0, ...channels.map((c) => c.length));
  const dataBytes = frames * ch * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, ch, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * ch * 2, true);
  v.setUint16(32, ch * 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, dataBytes, true);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i] ?? 0));
      v.setInt16(o, Math.round(s < 0 ? s * 32768 : s * 32767), true);
      o += 2;
    }
  }
  return new Uint8Array(buf);
}
