"use client";

// Browser-only audio helpers: shared AudioContext, microphone access, raw-PCM recorder,
// playback (with real stop), and a small synth for notes and chords.

let ctx: AudioContext | null = null;

type ACtor = typeof AudioContext;
function audioContextCtor(): ACtor {
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: ACtor }).webkitAudioContext;
  if (!AC) throw new Error("This browser does not support the Web Audio API.");
  return AC;
}

export function getAudioContext(): AudioContext {
  if (typeof window === "undefined") throw new Error("Audio is only available in the browser.");
  if (!ctx || ctx.state === "closed") ctx = new (audioContextCtor())({ latencyHint: "interactive" });
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

/** True when an AudioContext exists and is already allowed to run (i.e. was unlocked by a user gesture). */
export function audioContextRunning(): boolean {
  return !!ctx && ctx.state === "running";
}

function recreateAudioContext(sampleRate: number): AudioContext {
  stopAllPlayback();
  void ctx?.close().catch(() => {});
  ctx = new (audioContextCtor())({ latencyHint: "interactive", sampleRate });
  master = null;
  return ctx;
}

// ---------- Microphone ----------

export class MicError extends Error {
  constructor(
    message: string,
    public code: "denied" | "notfound" | "insecure" | "busy" | "unsupported" | "unknown",
  ) {
    super(message);
  }
}

export async function openMic(): Promise<MediaStream> {
  if (typeof window !== "undefined" && !window.isSecureContext) {
    throw new MicError("Microphone access requires HTTPS (or localhost). Open KeyMuse over a secure connection.", "insecure");
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new MicError("This browser doesn't support microphone recording. Try the latest Chrome, Edge, Safari or Firefox.", "unsupported");
  }
  try {
    // Speech processing (echo cancellation, noise suppression, AGC) distorts pitch and can
    // suppress a sustained hum, so it is disabled; the analyser adapts to the raw level instead.
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
  } catch (e) {
    const name = (e as DOMException).name;
    if (name === "NotAllowedError" || name === "SecurityError")
      throw new MicError("Microphone permission was denied. Allow microphone access in your browser's address bar, then try again.", "denied");
    if (name === "NotFoundError" || name === "OverconstrainedError")
      throw new MicError("No microphone was found. Plug one in or check your system sound settings.", "notfound");
    if (name === "NotReadableError" || name === "AbortError")
      throw new MicError("Your microphone is being used by another app. Close it and try again.", "busy");
    throw new MicError(`Couldn't start the microphone (${name || "unknown error"}).`, "unknown");
  }
}

export function stopStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((t) => t.stop());
}

/** Connect a mic stream; recreates the context at the mic's rate if the browser (Firefox) requires it. */
export function connectStream(stream: MediaStream): { ac: AudioContext; source: MediaStreamAudioSourceNode } {
  let ac = getAudioContext();
  try {
    return { ac, source: ac.createMediaStreamSource(stream) };
  } catch (e) {
    const rate = stream.getAudioTracks()[0]?.getSettings?.().sampleRate;
    if (!rate || rate === ac.sampleRate) throw e;
    ac = recreateAudioContext(rate);
    return { ac, source: ac.createMediaStreamSource(stream) };
  }
}

// ---------- Recorder (raw PCM capture) ----------

const WORKLET_SRC = `
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(512);
    this.offset = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    let i = 0;
    while (i < ch.length) {
      const take = Math.min(this.buf.length - this.offset, ch.length - i);
      this.buf.set(ch.subarray(i, i + take), this.offset);
      this.offset += take;
      i += take;
      if (this.offset === this.buf.length) {
        const out = this.buf;
        this.port.postMessage(out, [out.buffer]);
        this.buf = new Float32Array(512);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('keymuse-capture', CaptureProcessor);
`;

let workletUrl: string | null = null;
const workletLoaded = new WeakSet<BaseAudioContext>();

export interface RecorderHandle {
  analyser: AnalyserNode;
  sampleRate: number;
  stop: () => Float32Array;
  elapsed: () => number;
}

export async function startRecorder(stream: MediaStream, opts: { onStreamEnded?: () => void } = {}): Promise<RecorderHandle> {
  const { ac, source } = connectStream(stream);
  await ac.resume();
  const analyser = ac.createAnalyser();
  analyser.fftSize = 2048;
  source.connect(analyser);
  const chunks: Float32Array[] = [];
  const startedAt = ac.currentTime;
  let cleanup: () => void;
  let stopped = false;

  const track = stream.getAudioTracks()[0];
  const handleEnded = () => {
    if (!stopped) opts.onStreamEnded?.();
  };
  track?.addEventListener("ended", handleEnded);

  // A muted sink keeps the graph pulling audio without echoing the mic to the speakers.
  const sink = ac.createGain();
  sink.gain.value = 0;
  sink.connect(ac.destination);

  if (ac.audioWorklet && typeof AudioWorkletNode !== "undefined") {
    if (!workletUrl) workletUrl = URL.createObjectURL(new Blob([WORKLET_SRC], { type: "application/javascript" }));
    if (!workletLoaded.has(ac)) {
      await ac.audioWorklet.addModule(workletUrl);
      workletLoaded.add(ac);
    }
    const node = new AudioWorkletNode(ac, "keymuse-capture");
    node.port.onmessage = (e) => chunks.push(e.data as Float32Array);
    source.connect(node);
    node.connect(sink);
    cleanup = () => {
      track?.removeEventListener("ended", handleEnded);
      node.port.onmessage = null;
      source.disconnect();
      analyser.disconnect();
      node.disconnect();
      sink.disconnect();
    };
  } else {
    const proc = ac.createScriptProcessor(4096, 1, 1);
    proc.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    source.connect(proc);
    proc.connect(sink);
    cleanup = () => {
      track?.removeEventListener("ended", handleEnded);
      proc.onaudioprocess = null;
      source.disconnect();
      analyser.disconnect();
      proc.disconnect();
      sink.disconnect();
    };
  }

  return {
    analyser,
    sampleRate: ac.sampleRate,
    elapsed: () => ac.currentTime - startedAt,
    stop: () => {
      if (stopped) return new Float32Array(0);
      stopped = true;
      cleanup();
      const total = chunks.reduce((s, c) => s + c.length, 0);
      const out = new Float32Array(total);
      let off = 0;
      for (const c of chunks) {
        out.set(c, off);
        off += c.length;
      }
      chunks.length = 0;
      return out;
    },
  };
}

// ---------- Playback with a real "stop" ----------
// Every playback gets its own gain bus. Stopping fades and disconnects that bus, which silences
// notes that were already scheduled ahead on the audio clock, and notifies the owner so its UI resets.

interface Playback {
  bus: GainNode;
  timers: ReturnType<typeof setTimeout>[];
  onEnd?: () => void;
  sources: AudioScheduledSourceNode[];
}
let current: Playback | null = null;
let master: GainNode | null = null;

function out(ac: AudioContext): GainNode {
  if (!master || master.context !== ac) {
    master = ac.createGain();
    master.gain.value = 0.55;
    const comp = ac.createDynamicsCompressor();
    // Transparent safety limiter to prevent digital clipping on multi-voice / chord playback
    comp.threshold.value = -3;
    comp.knee.value = 6;
    comp.ratio.value = 12;
    comp.attack.value = 0.003;
    comp.release.value = 0.15;
    master.connect(comp).connect(ac.destination);
  }
  return master;
}

function newPlayback(ac: AudioContext, onEnd?: () => void): Playback {
  stopAllPlayback();
  const bus = ac.createGain();
  bus.connect(out(ac));
  current = { bus, timers: [], onEnd, sources: [] };
  return current;
}

function finish(p: Playback) {
  if (current !== p) return;
  current = null;
  setTimeout(() => p.bus.disconnect(), 400);
  p.onEnd?.();
}

/** Stop whatever is playing (melody, chords or recording) and notify its owner. */
export function stopAllPlayback() {
  const p = current;
  if (!p) return;
  current = null;
  p.timers.forEach((t) => clearTimeout(t));
  const ac = p.bus.context;
  const now = ac.currentTime;
  p.bus.gain.cancelScheduledValues(now);
  p.bus.gain.setValueAtTime(p.bus.gain.value, now);
  p.bus.gain.linearRampToValueAtTime(0, now + 0.04);
  setTimeout(() => {
    for (const src of p.sources) {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
    }
    p.bus.disconnect();
  }, 80);
  p.onEnd?.();
}

export function playSamples(samples: Float32Array, sampleRate: number, onEnd?: () => void): () => void {
  const ac = getAudioContext();
  const p = newPlayback(ac, onEnd);
  const buf = ac.createBuffer(1, samples.length, sampleRate);
  buf.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
  const src = ac.createBufferSource();
  src.buffer = buf;
  let peak = 0;
  for (let i = 0; i < samples.length; i += 4) peak = Math.max(peak, Math.abs(samples[i]));
  const g = ac.createGain();
  g.gain.value = peak > 0 ? Math.min(8, 0.8 / peak) : 1; // normalise quiet recordings
  src.connect(g).connect(p.bus);
  p.sources.push(src);
  src.onended = () => finish(p);
  src.start();
  return () => (current === p ? stopAllPlayback() : undefined);
}

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Soft electric-piano-like tone. */
export function playTone(midi: number, when: number, duration: number, velocity = 0.6, dest?: AudioNode) {
  const ac = getAudioContext();
  const target = dest ?? out(ac);
  const f = midiHz(midi);
  const o1 = ac.createOscillator();
  const o2 = ac.createOscillator();
  o1.type = "triangle";
  o2.type = "sine";
  o1.frequency.value = f;
  o2.frequency.value = f * 2.001;
  const g2 = ac.createGain();
  g2.gain.value = 0.25;
  const filt = ac.createBiquadFilter();
  filt.type = "lowpass";
  filt.frequency.setValueAtTime(Math.min(8000, f * 8), when);
  filt.frequency.exponentialRampToValueAtTime(Math.max(400, f * 2), when + duration);
  const env = ac.createGain();
  const peak = 0.35 * velocity;
  env.gain.setValueAtTime(0.0001, when);
  env.gain.exponentialRampToValueAtTime(peak, when + 0.012);
  env.gain.exponentialRampToValueAtTime(peak * 0.5, when + 0.25);
  env.gain.setValueAtTime(peak * 0.5, when + Math.max(0.26, duration - 0.08));
  env.gain.exponentialRampToValueAtTime(0.0001, when + duration + 0.25);
  o1.connect(filt);
  o2.connect(g2).connect(filt);
  filt.connect(env).connect(target);
  o1.onended = () => {
    o1.disconnect();
    o2.disconnect();
    g2.disconnect();
    filt.disconnect();
    env.disconnect();
  };
  o1.start(when);
  o2.start(when);
  o1.stop(when + duration + 0.3);
  o2.stop(when + duration + 0.3);
}

/** One-shot chord (e.g. tapping a chord chip). Overlaps freely like a real instrument. */
export function playChordNotes(midis: number[], duration = 1.4, strum = 0.025) {
  const ac = getAudioContext();
  const t = ac.currentTime + 0.03;
  midis.forEach((m, i) => playTone(m, t + i * strum, duration, 0.45));
}

/**
 * Play a melody (optionally with chords underneath). Durations are seconds; onStep fires as each
 * note starts; onEnd fires when it finishes OR is stopped/preempted. Returns the total duration.
 */
export function playMelody(
  notes: { midi: number; duration: number }[],
  opts: { onStep?: (i: number) => void; onEnd?: () => void; gap?: number; chords?: { midis: number[]; at: number; duration: number }[] } = {},
): number {
  const ac = getAudioContext();
  const p = newPlayback(ac, opts.onEnd);
  const t0 = ac.currentTime + 0.12;
  let t = t0;
  notes.forEach((n, i) => {
    const d = Math.max(0.12, Math.min(1.5, n.duration));
    playTone(n.midi, t, d * 0.95, 0.7, p.bus);
    p.timers.push(setTimeout(() => opts.onStep?.(i), (t - ac.currentTime) * 1000));
    t += d + (opts.gap ?? 0.02);
  });
  opts.chords?.forEach((c) => c.midis.forEach((m) => playTone(m - 12, t0 + c.at, c.duration, 0.3, p.bus)));
  p.timers.push(setTimeout(() => finish(p), (t - ac.currentTime) * 1000 + 50));
  return t - t0;
}

/** Play a chord progression, one chord per `secondsPerChord`, with onStep per chord. */
export function playChordSequence(chords: number[][], opts: { secondsPerChord?: number; onStep?: (i: number) => void; onEnd?: () => void } = {}): number {
  const ac = getAudioContext();
  const p = newPlayback(ac, opts.onEnd);
  const per = opts.secondsPerChord ?? 1.1;
  const t0 = ac.currentTime + 0.08;
  chords.forEach((midis, i) => {
    midis.forEach((m, k) => playTone(m, t0 + i * per + k * 0.02, per * 0.95, 0.45, p.bus));
    p.timers.push(setTimeout(() => opts.onStep?.(i), (t0 + i * per - ac.currentTime) * 1000));
  });
  p.timers.push(setTimeout(() => finish(p), (t0 + chords.length * per - ac.currentTime) * 1000 + 50));
  return chords.length * per;
}

// ---------- Multitrack (vocal arrangement) ----------

export interface PlayTrack {
  samples: Float32Array;
  gain: number;
  pan: number;
  delay?: number; // seconds
}

export interface MultitrackHandle {
  /** live volume change for track i (0 = silent) */
  setGain: (i: number, gain: number) => void;
  /** current playback position in seconds (recording time base) */
  position: () => number;
  stop: () => void;
}

/**
 * Play several sample-aligned tracks together (original voice + harmony voices) from `offset`
 * seconds, each through its own gain and stereo panner. Applies gentle shared gain-staging so
 * quiet mic recordings are audible without clipping when harmony layers sum together.
 */
export function playMultitrack(tracks: PlayTrack[], sampleRate: number, opts: { offset?: number; onEnd?: () => void; normalize?: boolean } = {}): MultitrackHandle {
  const ac = getAudioContext();
  const p = newPlayback(ac, opts.onEnd);
  const offset = Math.max(0, opts.offset ?? 0);
  const t0 = ac.currentTime + 0.06;
  const gains: GainNode[] = [];
  let longest = 0;

  // Shared headroom-aware gain staging: boost quiet recordings up to 6x, attenuate hot ones
  // slightly so up to 3 layered tracks stay below clipping into the master safety limiter.
  let norm = 1;
  if (opts.normalize !== false && tracks.length > 0) {
    let refPeak = 0;
    const ref = tracks[0].samples;
    for (let i = 0; i < ref.length; i += 4) refPeak = Math.max(refPeak, Math.abs(ref[i]));
    if (refPeak > 1e-4) norm = Math.max(0.5, Math.min(6, 0.55 / refPeak));
  }

  tracks.forEach((t) => {
    const buf = ac.createBuffer(1, Math.max(1, t.samples.length), sampleRate);
    buf.copyToChannel(t.samples as Float32Array<ArrayBuffer>, 0);
    const src = ac.createBufferSource();
    src.buffer = buf;
    const g = ac.createGain();
    g.gain.value = Math.max(0, t.gain) * norm;
    const pan = ac.createStereoPanner ? ac.createStereoPanner() : null;
    if (pan) {
      pan.pan.value = Math.max(-1, Math.min(1, t.pan));
      src.connect(g).connect(pan).connect(p.bus);
    } else src.connect(g).connect(p.bus);
    const delay = t.delay ?? 0;
    const startAt = t0 + Math.max(0, delay - offset);
    const from = Math.max(0, offset - delay);
    if (from < buf.duration) {
      src.start(startAt, from);
      p.sources.push(src);
      longest = Math.max(longest, startAt - t0 + (buf.duration - from));
    }
    gains.push(g);
  });
  p.timers.push(setTimeout(() => finish(p), longest * 1000 + 120));
  return {
    setGain: (i, gain) => {
      const g = gains[i];
      if (g) g.gain.setTargetAtTime(Math.max(0, gain) * norm, ac.currentTime, 0.015);
    },
    position: () => offset + Math.max(0, ac.currentTime - t0),
    stop: () => (current === p ? stopAllPlayback() : undefined),
  };
}
