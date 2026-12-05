"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { prepareLiveFrame } from "@/lib/audio/dsp";
import { connectStream, getAudioContext, MicError, openMic, playTone, stopStream } from "@/lib/audio/engine";
import { yin } from "@/lib/audio/yin";
import { midiToName } from "@/lib/music/notes";
import { CLOSE_CENTS, GUITAR_STANDARD, IN_TUNE_CENTS, tunerTarget } from "@/lib/music/tuning";
import { IconAlert, IconMic, IconStop, IconTuner } from "../icons";
import { Segmented } from "../ui";

const GUITAR = GUITAR_STANDARD;

interface Reading {
  freq: number;
  midi: number; // target
  cents: number;
  detected: string;
  far: boolean;
}

export function Tuner() {
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"guitar" | "chromatic">("guitar");
  const [lockedString, setLockedString] = useState<number | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const [signal, setSignal] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const nodesRef = useRef<{ source: MediaStreamAudioSourceNode; analyser: AnalyserNode; track?: MediaStreamTrack; onEnded?: () => void } | null>(null);
  const rafRef = useRef<number | null>(null);
  const modeRef = useRef(mode);
  const lockRef = useRef(lockedString);
  modeRef.current = mode;
  lockRef.current = lockedString;

  const stop = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (nodesRef.current) {
      const { source, analyser, track, onEnded } = nodesRef.current;
      if (track && onEnded) track.removeEventListener("ended", onEnded);
      try {
        source.disconnect();
        analyser.disconnect();
      } catch {
        /* already disconnected */
      }
      nodesRef.current = null;
    }
    stopStream(streamRef.current);
    streamRef.current = null;
    setActive(false);
    setSignal(false);
  }, []);

  const start = useCallback(async () => {
    setError(null);
    try {
      getAudioContext(); // unlock audio inside the click
      const stream = await openMic();
      streamRef.current = stream;
      const { ac, source: src } = connectStream(stream);
      await ac.resume();
      const analyser = ac.createAnalyser();
      analyser.fftSize = 4096;
      src.connect(analyser);
      const track = stream.getAudioTracks()[0];
      const onEnded = () => {
        stop();
        setError("Microphone disconnected. Reconnect it and start the tuner again.");
      };
      track?.addEventListener("ended", onEnded);
      nodesRef.current = { source: src, analyser, track, onEnded };
      const buf = new Float32Array(analyser.fftSize);
      const decBuf = new Float32Array(analyser.fftSize);
      const scratch = new Float32Array(analyser.fftSize / 2);
      const freqs: number[] = [];
      let smoothCents = 0;
      let lastTarget = -1;
      let lastHeard = 0;
      let hasSignal = false;
      let frame = 0;
      setActive(true);

      const tick = () => {
        rafRef.current = requestAnimationFrame(tick);
        if (frame++ % 2) return; // ~30 Hz is plenty
        analyser.getFloatTimeDomainData(buf);
        // Anti-aliased decimation to ~16 kHz + DC removal cuts YIN CPU ~9× with <1¢ accuracy.
        const prep = prepareLiveFrame(buf, ac.sampleRate, 16000, decBuf);
        const r = yin(prep.buf, prep.sr, { minFreq: 60, maxFreq: 1400, threshold: 0.1 }, 0, prep.len, scratch);
        const now = performance.now();
        if (r.freq > 0 && r.probability > 0.88 && r.rms > 0.006) {
          freqs.push(r.freq);
          if (freqs.length > 5) freqs.shift();
          const sorted = [...freqs].sort((a, b) => a - b);
          const f = sorted[Math.floor(sorted.length / 2)];
          const t = tunerTarget(f, modeRef.current, lockRef.current);
          smoothCents = t.midi === lastTarget ? smoothCents * 0.7 + t.cents * 0.3 : t.cents;
          lastTarget = t.midi;
          lastHeard = now;
          if (!hasSignal) {
            hasSignal = true;
            setSignal(true);
          }
          setReading({ freq: f, midi: t.midi, cents: smoothCents, detected: t.detected, far: t.far });
        } else {
          freqs.length = 0;
          if (hasSignal && now - lastHeard > 1200) {
            hasSignal = false;
            setSignal(false); // hold the last reading briefly
          }
        }
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch (e) {
      stop();
      setError(e instanceof MicError ? e.message : `Couldn't start the tuner: ${(e as Error).message}`);
    }
  }, [stop]);

  useEffect(() => stop, [stop]);

  const cents = reading?.cents ?? 0;
  const inTune = signal && Math.abs(cents) <= IN_TUNE_CENTS;
  const close = signal && Math.abs(cents) <= CLOSE_CENTS;
  const status = !signal
    ? active
      ? "Play a single note…"
      : "Tuner is off"
    : reading?.far
      ? `Heard ${reading.detected} — ${cents > 0 ? "tune down" : "tune up"} a lot`
      : inTune
        ? "In tune"
        : cents > 0
          ? "Sharp — tune down"
          : "Flat — tune up";
  const color = !signal ? "rgb(var(--status-idle))" : inTune ? "rgb(var(--status-good))" : close ? "rgb(var(--status-warn))" : "rgb(var(--status-bad))";
  const angle = (Math.max(-50, Math.min(50, cents)) / 50) * 60;

  return (
    <div className="card card-pad flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-glow-500/15 text-glow-300">
            <IconTuner />
          </span>
          <div>
            <h2 className="h-section">Instrument Tuner</h2>
            <p className="text-xs text-slate-400">Real-time pitch detection, entirely on your device</p>
          </div>
        </div>
        <Segmented
          label="Tuner mode"
          value={mode}
          onChange={(v) => {
            setMode(v);
            setLockedString(null);
          }}
          options={[
            { value: "guitar", label: "Guitar" },
            { value: "chromatic", label: "Chromatic" },
          ]}
        />
      </div>

      <div className="relative mx-auto w-full max-w-md">
        <svg viewBox="0 0 300 175" className="w-full" role="img" aria-label={`Tuning meter: ${status}`}>
          <defs>
            <linearGradient id="arc" x1="0" x2="1">
              <stop offset="0" style={{ stopColor: "rgb(var(--status-bad))" }} />
              <stop offset="0.38" style={{ stopColor: "rgb(var(--status-warn))" }} />
              <stop offset="0.5" style={{ stopColor: "rgb(var(--status-good))" }} />
              <stop offset="0.62" style={{ stopColor: "rgb(var(--status-warn))" }} />
              <stop offset="1" style={{ stopColor: "rgb(var(--status-bad))" }} />
            </linearGradient>
          </defs>
          <path d="M 30 160 A 120 120 0 0 1 270 160" fill="none" className="stroke-contrast/[0.08]" strokeWidth="18" strokeLinecap="round" />
          <path d="M 30 160 A 120 120 0 0 1 270 160" fill="none" stroke="url(#arc)" strokeWidth="4" strokeLinecap="round" opacity={0.8} />
          {Array.from({ length: 11 }, (_, i) => {
            const a = ((-60 + i * 12) * Math.PI) / 180;
            const r1 = 104,
              r2 = i === 5 ? 88 : 96;
            return (
              <line key={i} x1={150 + r1 * Math.sin(a)} y1={160 - r1 * Math.cos(a)} x2={150 + r2 * Math.sin(a)} y2={160 - r2 * Math.cos(a)} className={i === 5 ? "stroke-status-good" : "stroke-contrast/30"} strokeWidth={i === 5 ? 2.5 : 1.5} />
            );
          })}
          <text x="30" y="174" fontSize="10" className="fill-slate-500" textAnchor="middle">-50¢</text>
          <text x="270" y="174" fontSize="10" className="fill-slate-500" textAnchor="middle">+50¢</text>
          <g style={{ transform: `rotate(${signal ? angle : 0}deg)`, transformOrigin: "150px 160px", transition: "transform 120ms linear" }}>
            <line x1="150" y1="160" x2="150" y2="50" stroke={color} strokeWidth="3.5" strokeLinecap="round" />
          </g>
          <circle cx="150" cy="160" r="8" fill={color} />
        </svg>
        <div className="pointer-events-none absolute inset-x-0 top-[34%] text-center">
          <div className="font-display text-6xl font-bold leading-none tracking-tight sm:text-7xl" style={{ color: signal ? "rgb(var(--contrast))" : "rgb(var(--slate-600))", textShadow: inTune ? "0 0 30px rgb(var(--status-good) / 0.55)" : undefined }}>
            {reading && signal ? midiToName(reading.midi).replace(/-?\d+$/, "") : "–"}
            <span className="text-2xl text-slate-400">{reading && signal ? midiToName(reading.midi).match(/-?\d+$/)?.[0] : ""}</span>
          </div>
        </div>
      </div>

      <div className="-mt-2 grid grid-cols-3 items-center text-center">
        <div>
          <div className="label">Frequency</div>
          <div className="font-mono text-lg text-fg">{reading && signal ? `${reading.freq.toFixed(1)} Hz` : "—"}</div>
        </div>
        <div>
          <div className="text-base font-semibold" style={{ color }}>
            {status}
          </div>
        </div>
        <div>
          <div className="label">Offset</div>
          <div className="font-mono text-lg text-fg">{reading && signal ? `${cents > 0 ? "+" : ""}${cents.toFixed(0)}¢` : "—"}</div>
        </div>
      </div>

      {mode === "guitar" && (
        <div>
          <div className="label mb-2 text-center">Standard tuning · tap a string to lock it & hear a reference</div>
          <div className="grid grid-cols-6 gap-2">
            {GUITAR.map((s, i) => {
              const isTarget = signal && reading?.midi === s.midi;
              const locked = lockedString === i;
              return (
                <button
                  key={s.name}
                  onClick={() => {
                    setLockedString(locked ? null : i);
                    if (!locked) {
                      const ac = getAudioContext();
                      playTone(s.midi, ac.currentTime + 0.02, 1.6, 0.6);
                    }
                  }}
                  className={`rounded-xl border py-2.5 text-center transition ${
                    locked ? "border-muse-400/70 bg-muse-500/20" : isTarget ? (inTune ? "border-emerald-400/60 bg-emerald-400/10" : "border-amber-400/50 bg-amber-400/10") : "border-contrast/10 bg-contrast/[0.03] hover:border-contrast/25"
                  }`}
                >
                  <div className="font-display text-lg font-bold text-fg">{s.name.replace(/\d/, "")}</div>
                  <div className="font-mono text-[10px] text-slate-400">{s.name}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="flex gap-2.5 rounded-xl border border-rose-400/25 bg-rose-500/[0.08] p-3 text-sm text-rose-200">
          <IconAlert size={17} className="mt-0.5 shrink-0" />
          {error}
        </div>
      )}

      <button onClick={active ? stop : start} className={active ? "btn-ghost w-full py-3" : "btn-cyan w-full py-3"}>
        {active ? <IconStop size={18} /> : <IconMic size={18} />}
        {active ? "Stop tuner" : "Start tuner"}
      </button>
    </div>
  );
}
