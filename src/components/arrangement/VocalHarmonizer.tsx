"use client";

import Link from "next/link";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { encodeWav, mixToStereo } from "@/lib/audio/mixdown";
import { playMultitrack, stopAllPlayback, type MultitrackHandle } from "@/lib/audio/engine";
import { pitchMarks, psolaShift, trackPitch, type PitchMarks, type PitchTrack } from "@/lib/audio/psola";
import { chordSegments, voiceLeadPianoProgression } from "@/lib/music/chords";
import { planVocalHarmony, smoothShiftAt, type HarmonyNote } from "@/lib/music/harmony";
import { buildMidi } from "@/lib/music/midi";
import type { DetectedNote, Melody, ProgressionSelection } from "@/lib/music/types";
import { useRecording } from "../AppProvider";
import { useTheme } from "../ThemeProvider";
import { IconDownload, IconMic, IconPause, IconPlay, IconRefresh, IconStop } from "../icons";
import { Notice, Spinner } from "../ui";

interface Rendered {
  h1: Float32Array;
  h2: Float32Array;
  ms: number;
}

// Deterministic render caches with bounded LRU eviction so multi-MB Float32Arrays never leak.
const MAX_CACHE = 8;
const renderCache = new Map<string, Rendered>();
const analysisCache = new Map<string, { track: PitchTrack; marks: PitchMarks }>();

function cacheSet<T>(map: Map<string, T>, key: string, val: T) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  while (map.size > MAX_CACHE) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

type TrackId = "orig" | "h1" | "h2";
type Mix = Record<TrackId, { on: boolean; vol: number }>;
const DEFAULT_MIX: Mix = { orig: { on: true, vol: 1 }, h1: { on: true, vol: 0.7 }, h2: { on: true, vol: 0.6 } };
const ORIGINAL_ONLY: Mix = { orig: { on: true, vol: 1 }, h1: { on: false, vol: 0.7 }, h2: { on: false, vol: 0.6 } };
// Light humanising so three copies of one voice sound like three singers, not one doubled voice.
const PAN: Record<TrackId, number> = { orig: 0, h1: -0.35, h2: 0.35 };
const PAN_LABEL: Record<TrackId, string> = { orig: "C", h1: "L35", h2: "R35" };
const DELAY: Record<TrackId, number> = { orig: 0, h1: 0.012, h2: 0.02 };
const DETUNE: Record<"h1" | "h2", number> = { h1: 0.04, h2: -0.04 }; // ±4 cents
const TRACK_CSS_VAR: Record<TrackId, { token: string; fallback: string }> = {
  orig: { token: "--muse-400", fallback: "139 92 246" },
  h1: { token: "--glow-300", fallback: "6 182 212" },
  h2: { token: "--rose-300", fallback: "236 72 153" },
};

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

const Waveform = memo(function Waveform({ samples, trackId, theme, label }: { samples: Float32Array; trackId: TrackId; theme: string; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (w <= 0 || h <= 0) return;
      c.width = w * dpr;
      c.height = h * dpr;
      const g = c.getContext("2d")!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const spec = TRACK_CSS_VAR[trackId];
      const raw = getComputedStyle(document.documentElement).getPropertyValue(spec.token).trim() || spec.fallback;
      g.fillStyle = `rgb(${raw})`;
      let peak = 1e-6;
      for (let i = 0; i < samples.length; i += 16) peak = Math.max(peak, Math.abs(samples[i]));
      const per = Math.max(1, Math.floor(samples.length / w));
      for (let x = 0; x < w; x++) {
        let mx = 0;
        const from = x * per;
        for (let i = from; i < Math.min(samples.length, from + per); i += 4) mx = Math.max(mx, Math.abs(samples[i]));
        const bh = Math.max(1, (mx / peak) * h * 0.9);
        g.fillRect(x, (h - bh) / 2, 1, bh);
      }
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [samples, trackId, theme]);
  return <canvas ref={ref} className="h-14 w-full" role="img" aria-label={label} />;
});

function Lane(props: {
  id: TrackId;
  title: string;
  badge: string;
  generated: boolean;
  samples: Float32Array;
  notes: { name: string; start: number; duration: number }[];
  duration: number;
  mix: Mix;
  solo: TrackId | null;
  theme: string;
  onToggleOn: (id: TrackId) => void;
  onToggleSolo: (id: TrackId) => void;
  onVolume: (id: TrackId, vol: number) => void;
  onSeek: (sec: number) => void;
}) {
  const { id, title, badge, generated, samples, notes, duration, mix, solo, theme, onToggleOn, onToggleSolo, onVolume, onSeek } = props;
  const state = mix[id];
  const isSolo = solo === id;
  const audible = solo ? isSolo : state.on;
  const pct = (t: number) => `${(Math.max(0, Math.min(duration, t)) / duration) * 100}%`;
  const dotBg = `rgb(var(${TRACK_CSS_VAR[id].token}))`;

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
  };

  return (
    <div className={`rounded-xl border p-3 ${generated ? "border-dashed border-glow-400/30 bg-glow-500/[0.03]" : "border-muse-400/25 bg-muse-500/[0.04]"}`} data-testid={`lane-${id}`}>
      <div className="mb-2 flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: dotBg }} aria-hidden />
        <span className="text-sm font-semibold text-fg">{title}</span>
        <span className={`chip py-0.5 text-[10px] ${generated ? "border-glow-400/25 text-glow-300" : "border-muse-400/25 text-muse-300"}`}>{badge}</span>
        <span className="font-mono text-[10px] text-slate-500" title={`Stereo pan: ${PAN_LABEL[id]}`}>
          {PAN_LABEL[id]}
        </span>
        <div className="ml-auto flex items-center gap-2 sm:gap-2.5">
          <button
            type="button"
            onClick={() => onToggleSolo(id)}
            aria-pressed={isSolo}
            aria-label={`Solo ${title}`}
            title={isSolo ? `Unsolo ${title}` : `Solo ${title}`}
            className={`grid h-6 w-6 place-items-center rounded-md border font-mono text-[11px] font-bold transition ${
              isSolo ? "border-amber-400/60 bg-amber-400/25 text-amber-200" : "border-contrast/10 bg-contrast/[0.04] text-slate-400 hover:border-contrast/25 hover:text-fg"
            }`}
          >
            S
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={state.on}
            aria-label={`${title}: ${state.on ? "on" : "off"}`}
            onClick={() => onToggleOn(id)}
            className={`relative h-6 w-11 rounded-full transition ${state.on ? "bg-muse-500" : "bg-contrast/15"}`}
          >
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${state.on ? "left-[22px]" : "left-0.5"}`} />
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(state.vol * 100)}
            onChange={(e) => onVolume(id, Number(e.target.value) / 100)}
            className="slider w-20 sm:w-28"
            style={{ ["--fill" as string]: `${Math.round(state.vol * 100)}%` }}
            aria-label={`${title} volume`}
            disabled={!audible}
          />
          <span className="w-9 text-right font-mono text-xs text-slate-400">{Math.round(state.vol * 100)}%</span>
        </div>
      </div>
      <div className={`relative cursor-pointer ${audible ? "" : "opacity-40"}`} onClick={handleClick} title="Click anywhere on the waveform to seek">
        <Waveform samples={samples} trackId={id} theme={theme} label={`${title} waveform`} />
        <div className="relative mt-1 h-6" aria-label={`${title} notes: ${notes.map((n) => n.name).join(" ")}`} role="img">
          {notes.map((n, i) => (
            <span
              key={i}
              className="absolute top-0 overflow-hidden whitespace-nowrap rounded bg-contrast/[0.06] px-1 font-mono text-[10px] leading-6 text-slate-300"
              style={{ left: pct(n.start), width: `max(1.5rem, calc(${pct(n.start + n.duration)} - ${pct(n.start)}))` }}
            >
              {n.name}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function download(bytes: Uint8Array, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 40) || "melody";

export function VocalHarmonizer({ melody, selection }: { melody: Melody; selection: ProgressionSelection }) {
  const { recording, loading } = useRecording(melody.id);
  const { resolved: theme } = useTheme();
  const key = melody.key!.best;
  const plan = useMemo(() => planVocalHarmony(melody.notes, selection.chords, key.tonic, key.mode), [melody.notes, selection.chords, key.tonic, key.mode]);
  const cacheKey = `${melody.id}|${key.name}|${selection.chords.join("-")}`;
  const [rendered, setRendered] = useState<Rendered | null>(() => renderCache.get(cacheKey) ?? null);
  const [status, setStatus] = useState<"idle" | "rendering" | "ready" | "error">(renderCache.has(cacheKey) ? "ready" : "idle");
  const [mix, setMix] = useState<Mix>(DEFAULT_MIX);
  const [solo, setSolo] = useState<TrackId | null>(null);
  const [playing, setPlaying] = useState(false);
  const handle = useRef<MultitrackHandle | null>(null);
  const pausedAt = useRef(0);
  const pausing = useRef(false);
  const raf = useRef<number | null>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const duration = recording ? recording.samples.length / recording.sampleRate : 1;

  // ---- render the harmony voices locally (formant-preserving PSOLA with smooth legato glides) ----
  useEffect(() => {
    if (!recording) return;
    const hit = renderCache.get(cacheKey);
    if (hit) {
      setRendered(hit);
      setStatus("ready");
      return;
    }
    setStatus("rendering");
    setRendered(null);
    const timer = setTimeout(() => {
      try {
        const t0 = performance.now();
        let an = analysisCache.get(melody.id);
        if (!an) {
          const track = trackPitch(recording.samples, recording.sampleRate);
          an = { track, marks: pitchMarks(recording.samples, track) };
          cacheSet(analysisCache, melody.id, an);
        }
        const [v1, v2] = plan.voices;
        const opts = { track: an.track, marks: an.marks };
        const h1 = psolaShift(recording.samples, recording.sampleRate, (t) => smoothShiftAt(v1.notes, t) + DETUNE.h1, opts);
        const h2 = psolaShift(recording.samples, recording.sampleRate, (t) => smoothShiftAt(v2.notes, t) + DETUNE.h2, opts);
        const r = { h1, h2, ms: Math.round(performance.now() - t0) };
        cacheSet(renderCache, cacheKey, r);
        setRendered(r);
        setStatus("ready");
        // Opt-in hook for the automated browser test only (inactive unless the test sets the flag).
        const w = window as unknown as { __KEYMUSE_CAPTURE__?: unknown; __KEYMUSE_VOCAL__?: unknown };
        if (w.__KEYMUSE_CAPTURE__) {
          w.__KEYMUSE_VOCAL__ = { sampleRate: recording.sampleRate, voice1: v1.notes.map((n) => n.name), voice2: v2.notes.map((n) => n.name), h1: Array.from(h1), h2: Array.from(h2) };
        }
      } catch {
        setStatus("error");
      }
    }, 30); // let the "rendering" state paint first
    return () => clearTimeout(timer);
  }, [recording, cacheKey, plan, melody.id]);

  const isAudible = useCallback((id: TrackId, m: Mix, s: TrackId | null) => (s ? s === id : m[id].on), []);
  const gainOf = useCallback((id: TrackId, m: Mix, s: TrackId | null) => (isAudible(id, m, s) ? m[id].vol : 0), [isAudible]);

  // live mixer changes while playing
  useEffect(() => {
    const h = handle.current;
    if (!h) return;
    (["orig", "h1", "h2"] as TrackId[]).forEach((id, i) => h.setGain(i, gainOf(id, mix, solo)));
  }, [mix, solo, gainOf]);

  // stop when leaving or when the arrangement changes underneath
  useEffect(
    () => () => {
      if (raf.current) cancelAnimationFrame(raf.current);
      if (handle.current) stopAllPlayback();
    },
    [cacheKey],
  );

  const updateCursor = useCallback(
    (pos: number) => {
      const clamped = Math.max(0, Math.min(duration, pos));
      if (playheadRef.current) playheadRef.current.style.left = `${(clamped / duration) * 100}%`;
      if (timeRef.current) timeRef.current.textContent = fmt(clamped);
    },
    [duration],
  );

  const tick = useCallback(() => {
    const h = handle.current;
    if (!h) return;
    updateCursor(h.position());
    raf.current = requestAnimationFrame(tick);
  }, [updateCursor]);

  const startFrom = useCallback(
    (fromSec: number) => {
      if (!recording || !rendered) return;
      const from = fromSec >= duration - 0.05 ? 0 : Math.max(0, fromSec);
      handle.current = playMultitrack(
        [
          { samples: recording.samples, gain: gainOf("orig", mix, solo), pan: PAN.orig },
          { samples: rendered.h1, gain: gainOf("h1", mix, solo), pan: PAN.h1, delay: DELAY.h1 },
          { samples: rendered.h2, gain: gainOf("h2", mix, solo), pan: PAN.h2, delay: DELAY.h2 },
        ],
        recording.sampleRate,
        {
          offset: from,
          onEnd: () => {
            if (!pausing.current) pausedAt.current = 0;
            handle.current = null;
            setPlaying(false);
            if (raf.current) cancelAnimationFrame(raf.current);
            if (!pausing.current) updateCursor(0);
          },
        },
      );
      setPlaying(true);
      raf.current = requestAnimationFrame(tick);
    },
    [recording, rendered, duration, gainOf, mix, solo, updateCursor, tick],
  );

  const play = () => startFrom(pausedAt.current);

  const seek = useCallback(
    (sec: number) => {
      const target = Math.max(0, Math.min(duration - 0.05, sec));
      pausedAt.current = target;
      updateCursor(target);
      if (handle.current) {
        pausing.current = true;
        handle.current.stop();
        pausing.current = false;
        startFrom(target);
      }
    },
    [duration, updateCursor, startFrom],
  );

  const pause = () => {
    const h = handle.current;
    if (!h) return;
    pausing.current = true;
    pausedAt.current = h.position();
    h.stop();
    pausing.current = false;
  };

  const stop = () => {
    pausedAt.current = 0;
    if (handle.current) handle.current.stop();
    updateCursor(0);
  };

  const reset = () => {
    stop();
    setSolo(null);
    setMix(ORIGINAL_ONLY);
  };

  const onToggleOn = useCallback((id: TrackId) => {
    setSolo(null);
    setMix((prev) => ({ ...prev, [id]: { ...prev[id], on: !prev[id].on } }));
  }, []);

  const onToggleSolo = useCallback((id: TrackId) => {
    setSolo((prev) => (prev === id ? null : id));
  }, []);

  const onVolume = useCallback((id: TrackId, vol: number) => {
    setMix((prev) => ({ ...prev, [id]: { ...prev[id], vol } }));
  }, []);

  const downloadMix = () => {
    if (!recording || !rendered) return;
    const { left, right } = mixToStereo(
      [
        { samples: recording.samples, gain: mix.orig.vol, pan: PAN.orig, enabled: isAudible("orig", mix, solo) },
        { samples: rendered.h1, gain: mix.h1.vol, pan: PAN.h1, delay: DELAY.h1, enabled: isAudible("h1", mix, solo) },
        { samples: rendered.h2, gain: mix.h2.vol, pan: PAN.h2, delay: DELAY.h2, enabled: isAudible("h2", mix, solo) },
      ],
      recording.sampleRate,
      { targetPeak: 0.89 },
    );
    download(encodeWav([left, right], recording.sampleRate), "audio/wav", `keymuse-${slug(melody.title ?? "melody")}-vocal-harmony.wav`);
  };

  const exportMidi = () => {
    const t0 = melody.notes[0]?.start ?? 0;
    const shift = (n: { midi: number; start: number; duration: number }) => ({ midi: n.midi, start: n.start - t0, duration: n.duration });
    const voicings = voiceLeadPianoProgression(selection.chords);
    const chordNotes = chordSegments(melody.notes, selection.chords).flatMap((s, i) => (voicings[i] ?? []).map((m) => ({ midi: m - 12, start: s.start - t0, duration: s.end - s.start, velocity: 70 })));
    const bytes = buildMidi(
      [
        { name: "Melody (your voice)", program: 53, notes: melody.notes.map(shift) },
        { name: "Harmony 1", program: 52, notes: plan.voices[0].notes.map(shift) },
        { name: "Harmony 2", program: 52, notes: plan.voices[1].notes.map(shift) },
        { name: `Chords (${selection.chords.join(" ")})`, program: 0, notes: chordNotes },
      ],
      melody.tempo ?? 100,
    );
    download(bytes, "audio/midi", `keymuse-${slug(melody.title ?? "melody")}.mid`);
  };

  const origNotes = useMemo(() => melody.notes.map((n: DetectedNote) => ({ name: n.name, start: n.start, duration: n.duration })), [melody.notes]);
  const h1Notes = useMemo(() => plan.voices[0].notes.map((n: HarmonyNote) => ({ name: n.name, start: n.start, duration: n.duration })), [plan.voices]);
  const h2Notes = useMemo(() => plan.voices[1].notes.map((n: HarmonyNote) => ({ name: n.name, start: n.start, duration: n.duration })), [plan.voices]);

  if (loading) return <p className="py-6 text-center text-sm text-slate-400">Loading your recording…</p>;
  if (!recording)
    return (
      <div className="flex flex-col items-center gap-3 py-6 text-center" data-testid="vocal-no-recording">
        <p className="max-w-md text-sm text-slate-400">The original recording for this melody isn&apos;t on this device any more, so there is no voice to harmonise. Record it again to use your voice.</p>
        <Link href="/analyze?start=1" className="btn-primary">
          <IconMic size={16} /> Record again
        </Link>
      </div>
    );

  const segs = chordSegments(melody.notes, selection.chords);
  const pct = (t: number) => `${(Math.max(0, Math.min(duration, t)) / duration) * 100}%`;
  const allOff = !isAudible("orig", mix, solo) && !isAudible("h1", mix, solo) && !isAudible("h2", mix, solo);

  const handleTimelineClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    seek(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * duration);
  };

  return (
    <div className="flex flex-col gap-4" data-testid="vocal-harmonizer">
      <p className="text-sm text-slate-400">
        Your original recording stays the lead vocal. KeyMuse chooses harmony notes from <span className="font-semibold text-fg">{selection.chords.join(" – ")}</span> with voice-leading rules, then
        renders them by pitch-shifting copies of <em>your own voice</em>. Click any waveform to seek, or use <strong className="text-slate-200">S</strong> to solo a track. Nothing is uploaded.
      </p>

      {status === "rendering" && (
        <div className="flex items-center gap-3 rounded-xl bg-ink-900/60 p-4 text-sm text-slate-300" role="status" data-testid="vocal-status">
          <Spinner /> Rendering two harmony voices from your recording…
        </div>
      )}
      {status === "error" && <Notice tone="error">Couldn&apos;t render the harmony voices from this recording. Try recording again with clearer, steadier notes.</Notice>}

      {rendered && (
        <>
          <div className="relative flex flex-col gap-2">
            {/* chord timeline (click to seek) */}
            <div className="relative h-7 cursor-pointer rounded-lg bg-ink-900/60" aria-label={`Chord timeline: ${selection.chords.join(", ")}`} role="img" onClick={handleTimelineClick} title="Click to seek">
              {segs.map((s, i) => (
                <span
                  key={i}
                  className="absolute top-1 bottom-1 grid place-items-center overflow-hidden rounded-md border border-contrast/10 bg-contrast/[0.05] font-display text-xs font-bold text-fg"
                  style={{ left: pct(s.start), width: `calc(${pct(s.end)} - ${pct(s.start)} - 2px)` }}
                >
                  {s.chord}
                </span>
              ))}
            </div>
            <Lane id="orig" title="Original vocal" badge="Your recording · untouched" generated={false} samples={recording.samples} notes={origNotes} duration={duration} mix={mix} solo={solo} theme={theme} onToggleOn={onToggleOn} onToggleSolo={onToggleSolo} onVolume={onVolume} onSeek={seek} />
            <Lane id="h1" title="Harmony 1 (above)" badge="Generated · pitch-shifted from your voice" generated samples={rendered.h1} notes={h1Notes} duration={duration} mix={mix} solo={solo} theme={theme} onToggleOn={onToggleOn} onToggleSolo={onToggleSolo} onVolume={onVolume} onSeek={seek} />
            <Lane id="h2" title="Harmony 2 (below)" badge="Generated · pitch-shifted from your voice" generated samples={rendered.h2} notes={h2Notes} duration={duration} mix={mix} solo={solo} theme={theme} onToggleOn={onToggleOn} onToggleSolo={onToggleSolo} onVolume={onVolume} onSeek={seek} />
            <div ref={playheadRef} className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-contrast/80 shadow-[0_0_8px_rgb(var(--contrast)/0.6)]" style={{ left: "0%" }} aria-hidden />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button onClick={playing ? pause : play} className="btn-primary" disabled={allOff} data-testid="vocal-play" aria-label={playing ? "Pause arrangement" : "Play arrangement"}>
              {playing ? <IconPause size={16} /> : <IconPlay size={16} />}
              {playing ? "Pause" : pausedAt.current > 0 ? "Resume" : "Play arrangement"}
            </button>
            <button onClick={stop} className="btn-ghost" aria-label="Stop and rewind">
              <IconStop size={16} /> Stop
            </button>
            <span className="font-mono text-sm text-slate-400" aria-live="off">
              <span ref={timeRef}>0:00</span> / {fmt(duration)}
            </span>
            <span className="ml-auto text-xs text-slate-500" data-testid="vocal-rendered">
              Rendered locally in {rendered.ms} ms · formant-preserving PSOLA
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Compare">
            <span className="label mr-1">Compare</span>
            <button className="chip py-1.5 transition hover:text-fg" onClick={() => (setSolo(null), setMix(ORIGINAL_ONLY))} aria-pressed={!solo && mix.orig.on && !mix.h1.on && !mix.h2.on}>
              Original only
            </button>
            <button className="chip py-1.5 transition hover:text-fg" onClick={() => (setSolo(null), setMix({ ...DEFAULT_MIX, h2: { ...DEFAULT_MIX.h2, on: false } }))} aria-pressed={!solo && mix.orig.on && mix.h1.on && !mix.h2.on}>
              + 1 harmony
            </button>
            <button className="chip py-1.5 transition hover:text-fg" onClick={() => (setSolo(null), setMix(DEFAULT_MIX))} aria-pressed={!solo && mix.orig.on && mix.h1.on && mix.h2.on}>
              Full harmony
            </button>
            <button className="chip py-1.5 transition hover:text-fg" onClick={reset}>
              <IconRefresh size={12} /> Reset to original
            </button>
            <span className="ml-auto flex flex-wrap gap-2">
              <button className="btn-ghost py-2 text-xs" onClick={downloadMix} disabled={allOff} data-testid="download-wav">
                <IconDownload size={14} /> Download mix (WAV)
              </button>
              <button className="btn-ghost py-2 text-xs" onClick={exportMidi} data-testid="download-midi">
                <IconDownload size={14} /> Export MIDI
              </button>
            </span>
          </div>
        </>
      )}
    </div>
  );
}
