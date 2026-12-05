"use client";

import { useEffect, useState } from "react";
import { playMelody, playSamples, stopAllPlayback } from "@/lib/audio/engine";
import { scaleDegreeLabel, scaleOf } from "@/lib/music/key";
import type { Melody } from "@/lib/music/types";
import { useApp } from "../AppProvider";
import { IconMic, IconPlay, IconStop } from "../icons";
import { PianoRoll, type RollNote } from "./PianoRoll";

export function MelodyPanel({ melody, extra, title = "Detected melody" }: { melody: Melody; extra?: RollNote[]; title?: string }) {
  const { getRecording } = useApp();
  const [active, setActive] = useState(-1);
  const [mode, setMode] = useState<"none" | "notes" | "recording">("none");
  const recording = getRecording(melody.id);
  const key = melody.key?.best;
  const scale = key ? scaleOf(key.tonic, key.mode) : undefined;

  const roll: RollNote[] = [...melody.notes.map((n) => ({ ...n, kind: "original" as const })), ...(extra ?? [])];

  // stop our own playback when the panel unmounts or the melody changes
  useEffect(() => () => stopAllPlayback(), [melody.id]);

  const reset = () => {
    setMode("none");
    setActive(-1);
  };

  const playNotes = () => {
    if (mode !== "none") return stopAllPlayback();
    setMode("notes");
    playMelody(
      roll.map((n) => ({ midi: n.midi, duration: n.duration })),
      { onStep: setActive, onEnd: reset },
    );
  };

  const playRec = () => {
    if (mode !== "none") return stopAllPlayback();
    if (!recording) return;
    setMode("recording");
    playSamples(recording.samples, recording.sampleRate, reset);
  };

  return (
    <div className="card card-pad flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="label">{title}</div>
          <div className="mt-1 text-sm text-slate-400">
            {melody.notes.length} notes
            {melody.tempo ? ` · ~${melody.tempo} BPM` : ""}
            {Math.abs(melody.tuningOffsetCents) >= 5 && ` · you hummed ${Math.abs(melody.tuningOffsetCents)}¢ ${melody.tuningOffsetCents > 0 ? "sharp" : "flat"} (auto-corrected)`}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={playNotes} className="btn-ghost" disabled={mode === "recording"} aria-pressed={mode === "notes"}>
            {mode === "notes" ? <IconStop size={16} /> : <IconPlay size={16} />}
            {mode === "notes" ? "Stop" : extra?.length ? "Play all notes" : "Play notes"}
          </button>
          {recording && (
            <button onClick={playRec} className="btn-ghost" disabled={mode === "notes"} aria-pressed={mode === "recording"}>
              {mode === "recording" ? <IconStop size={16} /> : <IconMic size={16} />}
              {mode === "recording" ? "Stop" : "Replay recording"}
            </button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-white/[0.06] bg-ink-950/60">
        <PianoRoll notes={roll} activeIndex={active} scalePcs={scale} height={Math.min(260, Math.max(160, roll.length * 10))} />
      </div>

      <ol className="flex flex-wrap gap-1.5" aria-label="Detected notes">
        {roll.map((n, i) => (
          <li
            key={i}
            className={`flex flex-col items-center rounded-lg px-2.5 py-1 transition ${
              i === active
                ? "scale-110 bg-white text-ink-950"
                : n.kind === "suggested"
                  ? "border border-dashed border-glow-400/50 bg-glow-500/10 text-glow-200"
                  : "bg-muse-500/15 text-muse-100"
            }`}
          >
            <span className="font-mono text-sm font-semibold">{n.name}</span>
            {key && (
              <span className={`font-mono text-[10px] leading-none ${i === active ? "text-ink-950/70" : "text-slate-400"}`} title="Scale degree in the key">
                {scaleDegreeLabel(n.midi, key.tonic, key.mode)}
              </span>
            )}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-4 text-xs text-slate-400">
        {key && <span>Small numbers = scale degree in {key.name} (1 = home note)</span>}
        {extra?.length ? (
          <>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-muse-400" /> Your melody
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-glow-300 bg-glow-500/40" /> Suggested continuation
            </span>
          </>
        ) : null}
      </div>
    </div>
  );
}
