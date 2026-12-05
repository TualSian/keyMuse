"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { pianoVoicing, pianoVoicingNames, progressionFit, voiceLeadPianoProgression } from "@/lib/music/chords";
import { playChordNotes, playChordSequence, playMelody, stopAllPlayback } from "@/lib/audio/engine";
import type { Arrangement, DetectedNote } from "@/lib/music/types";
import { GuitarDiagram, PianoKeys } from "./ChordDiagrams";
import { IconPlay, IconStop } from "../icons";

export interface ProgressionView {
  name: string;
  chords: string[];
  romans?: string[];
  /** per chord: belongs to the key? (false → borrowed / chromatic, shown with a marker) */
  diatonic?: boolean[];
  mood?: string;
  explanation?: string;
  difficulty?: string;
  tip?: string;
  source: "theory" | "gemini";
}

const DIFF_STYLE: Record<string, string> = {
  beginner: "text-emerald-300 border-emerald-400/25",
  intermediate: "text-amber-300 border-amber-400/25",
  advanced: "text-rose-300 border-rose-400/25",
};

export const ProgressionCard = memo(function ProgressionCard({
  prog,
  notes,
  selected,
  onSelect,
  index,
  arrangement,
}: {
  prog: ProgressionView;
  notes: DetectedNote[];
  selected?: boolean;
  onSelect?: () => void;
  index: number;
  arrangement: Arrangement;
}) {
  const [playing, setPlaying] = useState(false);
  const [activeChord, setActiveChord] = useState(-1);
  const fit = useMemo(() => (notes.length ? Math.round(progressionFit(notes, prog.chords) * 100) : null), [notes, prog.chords]);
  const voicings = useMemo(() => voiceLeadPianoProgression(prog.chords), [prog.chords]);
  const outside = prog.diatonic?.filter((d) => !d).length ?? 0;

  // stop our playback only when the card unmounts (not when another card preempts us)
  const playingRef = useRef(false);
  playingRef.current = playing;
  useEffect(
    () => () => {
      if (playingRef.current) stopAllPlayback();
    },
    [],
  );

  const reset = () => {
    setPlaying(false);
    setActiveChord(-1);
  };

  const play = () => {
    if (playing) return stopAllPlayback(); // our onEnd resets the UI
    setPlaying(true);
    if (!notes.length) {
      playChordSequence(voicings, { onStep: setActiveChord, onEnd: reset });
      return;
    }
    // place voice-led chords proportionally under the (playback-timed) melody
    const seq = notes.map((n) => ({ midi: n.midi, duration: Math.max(0.12, Math.min(1.5, n.duration)) }));
    const total = seq.reduce((s, n) => s + n.duration + 0.02, 0);
    const per = total / prog.chords.length;
    playMelody(seq, {
      chords: voicings.map((midis, i) => ({ midis, at: i * per, duration: per * 0.95 })),
      onStep: (i) => {
        const t = seq.slice(0, i).reduce((s, n) => s + n.duration + 0.02, 0);
        setActiveChord(Math.min(prog.chords.length - 1, Math.floor(t / per)));
      },
      onEnd: reset,
    });
  };

  return (
    <div
      className={`card card-pad animate-fadeUp flex min-w-0 flex-col gap-4 transition ${selected ? "border-muse-400/50 ring-1 ring-muse-400/40" : "hover:border-contrast/15"}`}
      style={{ animationDelay: `${index * 80}ms` }}
      data-testid="progression-card"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="label">Option {index + 1}</span>
            {prog.source === "gemini" ? (
              <span className="chip border-glow-400/25 py-0.5 text-[10px] text-glow-300">Gemini</span>
            ) : (
              <span className="chip py-0.5 text-[10px]">Theory engine</span>
            )}
            {prog.difficulty && <span className={`chip py-0.5 text-[10px] capitalize ${DIFF_STYLE[prog.difficulty] ?? ""}`}>{prog.difficulty}</span>}
          </div>
          <h3 className="mt-1.5 font-display text-lg font-semibold text-fg">{prog.name}</h3>
          {prog.mood && <p className="text-sm text-muse-300">{prog.mood}</p>}
        </div>
        {fit !== null && (
          <div className="shrink-0 text-right" title="Share of your melody's duration that lands on chord tones">
            <div className="font-display text-xl font-bold text-fg">{fit}%</div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">melody fit</div>
          </div>
        )}
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-thin" role="list" aria-label={`${prog.name} chords`}>
        {prog.chords.map((c, i) => {
          const borrowed = prog.diatonic && prog.diatonic[i] === false;
          return (
            <button
              key={i}
              role="listitem"
              onClick={() => playChordNotes(pianoVoicing(c))}
              className={`group relative flex min-w-[64px] flex-col items-center rounded-xl border px-3 py-2 transition ${
                activeChord === i ? "border-glow-400/70 bg-glow-500/15" : borrowed ? "border-amber-400/30 bg-amber-400/[0.06] hover:border-amber-300/60" : "border-contrast/10 bg-contrast/[0.04] hover:border-muse-400/50 hover:bg-muse-500/10"
              }`}
              title={`Play ${c}${borrowed ? " — outside the key (borrowed / chromatic colour)" : ""}`}
              aria-label={`Play ${c}${prog.romans?.[i] ? `, ${prog.romans[i]}` : ""}${borrowed ? ", outside the key" : ""}`}
            >
              <span className="font-display text-base font-bold text-fg">{c}</span>
              {prog.romans?.[i] && <span className={`font-mono text-[10px] ${borrowed ? "text-amber-300" : "text-slate-400"}`}>{prog.romans[i]}</span>}
              {borrowed && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-amber-400" aria-hidden />}
            </button>
          );
        })}
      </div>
      {outside > 0 && <p className="-mt-2 text-[11px] text-amber-300/90">● {outside} chord{outside > 1 ? "s" : ""} from outside the key, used for colour.</p>}

      {arrangement !== "vocal" && (
      // focusable so keyboard users can scroll the row (WCAG 2.1.1)
      <div className="flex gap-3 overflow-x-auto pb-1 scrollbar-thin" tabIndex={0} role="group" aria-label={`${prog.name} ${arrangement} diagrams`}>
        {prog.chords
          .filter((c, i, a) => a.indexOf(c) === i)
          .map((c) => (
            <figure key={c} className="flex shrink-0 flex-col items-center gap-1 rounded-xl bg-ink-900/60 p-2">
              {arrangement === "guitar" ? <GuitarDiagram chord={c} size={78} /> : <PianoKeys chord={c} width={112} />}
              <figcaption className="text-center">
                <span className="block text-xs font-semibold text-slate-300">{c}</span>
                {arrangement === "piano" && <span className="block font-mono text-[10px] text-slate-500">{pianoVoicingNames(c)}</span>}
              </figcaption>
            </figure>
          ))}
      </div>
      )}

      {prog.explanation && <p className="text-sm leading-relaxed text-slate-300">{prog.explanation}</p>}
      {prog.tip && (
        <p className="rounded-xl border border-glow-400/15 bg-glow-500/[0.06] px-3 py-2 text-xs leading-relaxed text-glow-200">
          <span className="font-semibold text-glow-300">Voicing tip: </span>
          {prog.tip}
        </p>
      )}

      <div className="mt-auto flex flex-wrap gap-2">
        <button onClick={play} className="btn-ghost" aria-pressed={playing}>
          {playing ? <IconStop size={16} /> : <IconPlay size={16} />}
          {playing ? "Stop" : notes.length ? "Play with melody" : "Play chords"}
        </button>
        {onSelect && (
          <button onClick={onSelect} className={selected ? "btn-primary" : "btn-ghost"} aria-pressed={!!selected}>
            {selected ? "Selected" : "Use this progression"}
          </button>
        )}
      </div>
    </div>
  );
});
