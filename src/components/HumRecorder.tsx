"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { analyzeMelody } from "@/lib/audio/analyze";
import { prepareLiveFrame } from "@/lib/audio/dsp";
import { audioContextRunning, getAudioContext, MicError, openMic, startRecorder, stopStream, type RecorderHandle } from "@/lib/audio/engine";
import { yin } from "@/lib/audio/yin";
import { estimateKey } from "@/lib/music/key";
import { freqToMidiFloat, midiToName } from "@/lib/music/notes";
import type { Melody } from "@/lib/music/types";
import { useApp } from "./AppProvider";
import { IconAlert, IconMic, IconStop } from "./icons";

type Phase = "idle" | "requesting" | "recording" | "analyzing" | "error";
const MAX_SECONDS = 20;

export function HumRecorder({ autoStart = false, onAnalyzed }: { autoStart?: boolean; onAnalyzed?: (m: Melody) => void }) {
  const { setMelody } = useApp();
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [liveNote, setLiveNote] = useState<string | null>(null);
  const [liveTrail, setLiveTrail] = useState<string[]>([]);
  // per-frame visuals are written straight to the DOM (no React re-render every animation frame)
  const micRef = useRef<HTMLButtonElement>(null);
  const elapsedRef = useRef<HTMLSpanElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const levelRef = useRef<HTMLSpanElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<RecorderHandle | null>(null);
  const rafRef = useRef<number | null>(null);
  const startedRef = useRef(false);
  const historyRef = useRef<number[]>([]);
  const stopRef = useRef<() => void>(() => {});

  const cleanupLoop = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
  };

  const drawLoop = useCallback(() => {
    const rec = recRef.current;
    const canvas = canvasRef.current;
    if (!rec || !canvas) return;
    const analyser = rec.analyser;
    const buf = new Float32Array(analyser.fftSize);
    const decBuf = new Float32Array(analyser.fftSize);
    const scratch = new Float32Array(analyser.fftSize / 2);
    const ctx2d = canvas.getContext("2d")!;
    const bars: number[] = [];
    let frame = 0;
    let lastTrailNote: string | null = null;
    let shownNote: string | null = null;

    const readWaveColours = () => {
      const cs = getComputedStyle(document.documentElement);
      const m4 = cs.getPropertyValue("--muse-400").trim() || "167 139 250";
      const g3 = cs.getPropertyValue("--glow-300").trim() || "103 232 249";
      return { start: `rgb(${m4} / 0.25)`, mid: `rgb(${m4})`, end: `rgb(${g3})` };
    };
    const waveCols = readWaveColours();

    const tick = () => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      let peak = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = buf[i];
        sum += v * v;
        const a = Math.abs(v);
        if (a > peak) peak = a;
      }
      const rms = Math.sqrt(sum / buf.length);
      bars.push(Math.min(1, rms * 9));
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      const maxBars = Math.floor(w / 5);
      while (bars.length > maxBars) bars.shift();
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx2d.clearRect(0, 0, w, h);
      const grad = ctx2d.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, waveCols.start);
      grad.addColorStop(0.7, waveCols.mid);
      grad.addColorStop(1, waveCols.end);
      ctx2d.fillStyle = grad;
      bars.forEach((b, i) => {
        const bh = Math.max(2, b * h * 0.9);
        const x = w - (bars.length - i) * 5;
        ctx2d.beginPath();
        ctx2d.roundRect(x, (h - bh) / 2, 3, bh, 1.5);
        ctx2d.fill();
      });

      // live pitch (every other frame, decimated to ~16 kHz to keep UI fluid)
      if (frame++ % 2 === 0) {
        if (micRef.current) micRef.current.style.transform = `scale(${1 + Math.min(0.12, rms * 1.5)})`;
        if (levelRef.current) {
          levelRef.current.textContent = peak > 0.95 ? "Too loud" : rms > 0.012 ? "Good level" : "Listening…";
        }
        const prep = prepareLiveFrame(buf, rec.sampleRate, 16000, decBuf);
        const r = yin(prep.buf, prep.sr, { minFreq: 70, maxFreq: 1100, threshold: 0.12 }, 0, prep.len, scratch);
        if (r.freq > 0 && r.probability > 0.85 && rms > 0.008) {
          const hist = historyRef.current;
          hist.push(freqToMidiFloat(r.freq));
          if (hist.length > 5) hist.shift();
          const sorted = [...hist].sort((a, b) => a - b);
          const name = midiToName(sorted[Math.floor(sorted.length / 2)]);
          if (hist.length >= 3) {
            if (name !== shownNote) {
              shownNote = name;
              setLiveNote(name);
            }
            if (name !== lastTrailNote) {
              lastTrailNote = name;
              setLiveTrail((t) => [...t.slice(-11), name]);
            }
          }
        } else {
          historyRef.current = [];
          if (shownNote !== null) {
            shownNote = null;
            setLiveNote(null);
          }
          lastTrailNote = null;
        }
        const e = rec.elapsed();
        if (elapsedRef.current) elapsedRef.current.textContent = e.toFixed(1);
        if (progressRef.current) progressRef.current.style.width = `${Math.min(100, (e / MAX_SECONDS) * 100)}%`;
        if (e >= MAX_SECONDS) {
          stopRef.current();
          return;
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, []);

  const start = useCallback(async () => {
    setError(null);
    setWarning(null);
    setLiveTrail([]);
    setLiveNote(null);
    setPhase("requesting");
    try {
      getAudioContext(); // create/resume synchronously inside the user gesture (required on iOS)
      const stream = await openMic();
      streamRef.current = stream;
      recRef.current = await startRecorder(stream, {
        onStreamEnded: () => {
          stopRef.current();
          setWarning("Microphone disconnected — analysed what was recorded so far.");
        },
      });
      setPhase("recording");
      requestAnimationFrame(drawLoop);
    } catch (e) {
      stopStream(streamRef.current);
      streamRef.current = null;
      setError(e instanceof MicError ? e.message : `Couldn't start recording: ${(e as Error).message}`);
      setPhase("error");
    }
  }, [drawLoop]);

  const stop = useCallback(() => {
    const rec = recRef.current;
    if (!rec) return;
    cleanupLoop();
    const samples = rec.stop();
    const sampleRate = rec.sampleRate;
    // Opt-in hook for the automated browser test only (inactive unless the test sets the flag).
    const w = window as unknown as { __KEYMUSE_CAPTURE__?: unknown };
    if (w.__KEYMUSE_CAPTURE__) w.__KEYMUSE_CAPTURE__ = { samples: Array.from(samples), sampleRate };
    recRef.current = null;
    stopStream(streamRef.current);
    streamRef.current = null;
    setPhase("analyzing");
    setLiveNote(null);
    // let the UI paint the analysing state before the CPU-heavy work
    setTimeout(() => {
      try {
        if (samples.length < sampleRate * 0.8) {
          setWarning("That was very short — hum for at least 2–3 seconds.");
          setPhase("idle");
          return;
        }
        const res = analyzeMelody(samples, sampleRate);
        if (!res.notes.length) {
          setWarning(res.warning ?? "No notes detected. Try again a little louder and steadier.");
          setPhase("idle");
          return;
        }
        const key = estimateKey(res.notes);
        const melody: Melody = {
          id: `m_${Date.now().toString(36)}`,
          createdAt: Date.now(),
          notes: res.notes,
          key,
          tempo: res.tempo,
          tuningOffsetCents: res.tuningOffsetCents,
          analysisConfidence: res.overallConfidence,
          voicedRatio: res.voicedRatio,
          title: key ? `Idea in ${key.best.name}` : "Untitled idea",
        };
        setMelody(melody, { samples, sampleRate });
        setWarning(res.warning ?? null);
        setPhase("idle");
        onAnalyzed?.(melody);
      } catch (e) {
        setError(`Analysis failed: ${(e as Error).message}`);
        setPhase("error");
      }
    }, 40);
  }, [setMelody, onAnalyzed]);

  stopRef.current = stop;

  useEffect(() => {
    // Only auto-start when audio was already unlocked by a user gesture (the Home "Start Humming"
    // tap). On a direct page load the browser would keep audio suspended, so show the tap state.
    if (!autoStart || startedRef.current) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = () => {
      if (startedRef.current) return;
      if (audioContextRunning()) {
        startedRef.current = true;
        void start();
      } else if (tries++ < 12) timer = setTimeout(attempt, 50); // resume() may still be settling
    };
    attempt();
    return () => clearTimeout(timer);
  }, [autoStart, start]);

  useEffect(
    () => () => {
      cleanupLoop();
      recRef.current?.stop();
      stopStream(streamRef.current);
    },
    [],
  );

  const recording = phase === "recording";
  const busy = phase === "requesting" || phase === "analyzing";

  return (
    <div className="card relative overflow-hidden">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(600px_200px_at_50%_0%,rgba(139,92,246,0.15),transparent)]" />
      <div className="relative flex flex-col items-center gap-5 px-5 py-8 sm:px-10 sm:py-10">
        <div className="relative">
          {recording && (
            <>
              <span className="absolute inset-0 animate-pulseRing rounded-full bg-rose-500/40" />
              <span className="absolute inset-0 animate-pulseRing rounded-full bg-rose-500/30 [animation-delay:0.8s]" />
            </>
          )}
          <button
            onClick={recording ? stop : start}
            disabled={busy}
            aria-label={recording ? "Stop recording" : "Start recording"}
            className={`relative grid h-24 w-24 place-items-center rounded-full text-white shadow-2xl transition-all duration-200 active:scale-95 disabled:opacity-70 sm:h-28 sm:w-28 ${
              recording ? "bg-gradient-to-br from-rose-500 to-rose-600 shadow-rose-600/40" : "bg-gradient-to-br from-muse-500 to-muse-700 shadow-muse-700/50 hover:scale-105"
            }`}
            ref={micRef}
            style={recording ? undefined : { transform: "none" }}
          >
            {phase === "analyzing" || phase === "requesting" ? (
              <span className="h-8 w-8 animate-spin rounded-full border-[3px] border-contrast/30 border-t-white" />
            ) : recording ? (
              <IconStop size={34} />
            ) : (
              <IconMic size={38} />
            )}
          </button>
        </div>

        <div className="text-center" aria-live="polite">
          <div className="font-display text-xl font-semibold text-fg" data-testid="recorder-status">
            {phase === "requesting" && "Waiting for microphone permission…"}
            {phase === "analyzing" && "Analysing your melody…"}
            {recording && (
              <span className="inline-flex items-center gap-2">
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-500" />
                Recording · <span ref={elapsedRef}>0.0</span>s
              </span>
            )}
            {(phase === "idle" || phase === "error") && "Tap to start humming"}
          </div>
          <p className="mt-1 text-sm text-slate-400">
            {recording ? "Hum or sing a short melody, then tap stop." : `Hum 4–12 clear notes (up to ${MAX_SECONDS}s). Use "da" or "doo" for crisper note detection.`}
          </p>
        </div>

        <div className="relative h-20 w-full max-w-2xl overflow-hidden rounded-xl border border-contrast/[0.06] bg-ink-950/70">
          <canvas ref={canvasRef} className="h-full w-full" />
          {!recording && <div className="absolute inset-0 grid place-items-center text-xs text-slate-600">Live waveform appears here</div>}
          {recording && (
            <>
              <span ref={levelRef} className="absolute left-3 top-2 rounded-md bg-ink-900/80 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                Listening…
              </span>
              <div className="absolute right-3 top-2 rounded-lg bg-ink-900/80 px-2.5 py-1 font-mono text-lg font-bold text-fg">
                {liveNote ?? <span className="text-slate-600">—</span>}
              </div>
            </>
          )}
          {recording && <div ref={progressRef} className="absolute bottom-0 left-0 h-0.5 bg-rose-500/80 transition-all" style={{ width: "0%" }} />}
        </div>

        {recording && liveTrail.length > 0 && (
          <div className="flex max-w-2xl flex-wrap justify-center gap-1.5">
            {liveTrail.map((n, i) => (
              <span key={i} className="animate-fadeUp rounded-md bg-contrast/[0.06] px-2 py-0.5 font-mono text-xs text-slate-300">
                {n}
              </span>
            ))}
          </div>
        )}

        {error && (
          <div role="alert" className="flex max-w-xl gap-2.5 rounded-xl border border-rose-400/25 bg-rose-500/[0.08] p-3.5 text-sm text-rose-200">
            <IconAlert size={18} className="mt-0.5 shrink-0 text-rose-300" />
            <span>{error}</span>
          </div>
        )}
        {warning && !error && (
          <div role="status" className="flex max-w-xl gap-2.5 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] p-3.5 text-sm text-amber-200">
            <IconAlert size={18} className="mt-0.5 shrink-0 text-amber-300" />
            <span>{warning}</span>
          </div>
        )}
      </div>
    </div>
  );
}
