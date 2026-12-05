"use client";

import { useRef } from "react";
import { useMetronome } from "../MetronomeProvider";
import { IconMetronome, IconPause, IconPlay } from "../icons";
import { Segmented } from "../ui";

function tempoName(bpm: number) {
  if (bpm < 60) return "Largo";
  if (bpm < 76) return "Adagio";
  if (bpm < 108) return "Andante";
  if (bpm < 120) return "Moderato";
  if (bpm < 168) return "Allegro";
  return "Presto";
}

export function MetronomePanel({ compact = false }: { compact?: boolean }) {
  const m = useMetronome();
  const taps = useRef<number[]>([]);

  const tap = () => {
    const now = performance.now();
    const t = taps.current.filter((x) => now - x < 2500);
    t.push(now);
    taps.current = t;
    if (t.length >= 3) {
      const intervals = t.slice(1).map((x, i) => x - t[i]);
      const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      m.setBpm(60000 / avg);
    }
  };

  const fill = ((m.bpm - 40) / 200) * 100;

  return (
    <div className={`card card-pad flex flex-col gap-5 ${compact ? "" : "h-full"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-muse-500/15 text-muse-300">
            <IconMetronome />
          </span>
          <div>
            <h2 className="h-section">Metronome</h2>
            <p className="text-xs text-slate-400">Sample-accurate Web Audio scheduling</p>
          </div>
        </div>
        <Segmented
          label="Time signature"
          value={m.beatsPerBar}
          onChange={(v) => m.setBeatsPerBar(v)}
          options={[
            { value: 4, label: "4/4" },
            { value: 3, label: "3/4" },
          ]}
        />
      </div>

      <div className="flex items-center justify-center gap-3 sm:gap-4">
        {Array.from({ length: m.beatsPerBar }, (_, i) => {
          const on = m.running && m.beat === i;
          return (
            <span
              key={i}
              className={`rounded-full transition-all duration-75 ${i === 0 ? "h-7 w-7 sm:h-8 sm:w-8" : "h-5 w-5 sm:h-6 sm:w-6"} ${
                on ? (i === 0 ? "scale-125 bg-glow-400 shadow-[0_0_24px_rgba(34,211,238,0.8)]" : "scale-125 bg-muse-400 shadow-[0_0_20px_rgba(167,139,250,0.8)]") : "bg-contrast/10"
              }`}
            />
          );
        })}
      </div>

      <div className="text-center">
        <div className="flex items-center justify-center gap-4">
          <button onClick={() => m.setBpm(m.bpm - 1)} className="btn-ghost h-11 w-11 rounded-full p-0 text-xl" aria-label="Decrease BPM">
            −
          </button>
          <div>
            <div className="font-display text-6xl font-bold tabular-nums tracking-tight text-fg">{m.bpm}</div>
            <div className="text-xs uppercase tracking-[0.2em] text-slate-400">BPM · {tempoName(m.bpm)}</div>
          </div>
          <button onClick={() => m.setBpm(m.bpm + 1)} className="btn-ghost h-11 w-11 rounded-full p-0 text-xl" aria-label="Increase BPM">
            +
          </button>
        </div>
      </div>

      <input
        type="range"
        min={40}
        max={240}
        value={m.bpm}
        onChange={(e) => m.setBpm(Number(e.target.value))}
        className="slider w-full"
        style={{ ["--fill" as string]: `${fill}%` }}
        aria-label="Tempo in BPM"
      />
      <div className="-mt-3 flex justify-between text-[10px] text-slate-500">
        <span>40</span>
        <span>240</span>
      </div>

      <div className="flex flex-wrap justify-center gap-2">
        {[60, 80, 100, 120, 140].map((b) => (
          <button key={b} onClick={() => m.setBpm(b)} className={`chip transition hover:text-fg ${m.bpm === b ? "border-muse-400/50 text-fg" : ""}`}>
            {b}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-contrast/[0.06] bg-ink-900/50 px-3.5 py-2.5">
        <label className="flex items-center gap-2.5 text-xs text-slate-300">
          <span className="label">Click volume</span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(m.volume * 100)}
            onChange={(e) => m.setVolume(Number(e.target.value) / 100)}
            className="slider w-24 sm:w-28"
            style={{ ["--fill" as string]: `${Math.round(m.volume * 100)}%` }}
            aria-label="Metronome volume"
          />
          <span className="w-8 font-mono text-slate-400">{Math.round(m.volume * 100)}%</span>
        </label>
        <button
          type="button"
          role="switch"
          aria-checked={m.accentFirst}
          onClick={() => m.setAccentFirst(!m.accentFirst)}
          className="inline-flex items-center gap-2 text-xs text-slate-300"
        >
          <span>Accent beat 1</span>
          <span className={`relative inline-block h-5 w-9 rounded-full transition ${m.accentFirst ? "bg-muse-500" : "bg-contrast/15"}`}>
            <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${m.accentFirst ? "left-[18px]" : "left-0.5"}`} />
          </span>
        </button>
      </div>

      <div className="mt-auto grid grid-cols-3 gap-2">
        <button onClick={tap} className="btn-ghost py-3">
          Tap tempo
        </button>
        <button onClick={m.toggle} className={`${m.running ? "btn-ghost" : "btn-primary"} col-span-2 py-3`}>
          {m.running ? <IconPause size={18} /> : <IconPlay size={18} />}
          {m.running ? "Stop" : "Start"}
        </button>
      </div>
    </div>
  );
}
