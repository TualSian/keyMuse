"use client";

import { useEffect, useState } from "react";
import { playMelody, stopAllPlayback } from "@/lib/audio/engine";
import { localContinuation } from "@/lib/music/fallbacks";
import { nameToMidi } from "@/lib/music/notes";
import type { ContinueResult } from "@/lib/ai/types";
import type { Melody } from "@/lib/music/types";
import { selectionFor } from "../AppProvider";
import { IconNote, IconPlay, IconRefresh, IconSparkles, IconStop } from "../icons";
import type { RollNote } from "../music/PianoRoll";
import { Notice, SkeletonLines, Spinner } from "../ui";
import { SectionHeader, SourceBadge, useAiTask } from "./shared";

const BEAT_LABEL: Record<number, string> = { 0.5: "½", 1: "1", 1.5: "1½", 2: "2", 3: "3", 4: "4" };

/** Lay the suggested notes out after the original melody, using the suggested rhythm at the melody's tempo. */
export function continuationRoll(melody: Melody, cont: ContinueResult): RollNote[] {
  if (!melody.notes.length) return [];
  const beat = 60 / (melody.tempo ?? 90);
  const last = melody.notes[melody.notes.length - 1];
  let t = last.start + last.duration + 0.08;
  return cont.continuation
    .map((name, i) => {
      const midi = nameToMidi(name);
      if (midi === null) return null;
      const d = Math.max(0.15, Math.min(2.5, (cont.rhythm_beats[i] ?? 1) * beat));
      const n: RollNote = { midi, name, start: t, duration: d * 0.92, kind: "suggested" };
      t += d;
      return n;
    })
    .filter((n): n is RollNote => !!n);
}

export function ContinueSection({ melody }: { melody: Melody }) {
  const { cached, loading, error, run } = useAiTask("continue", melody);
  const [playing, setPlaying] = useState<"none" | "cont" | "all">("none");
  const [active, setActive] = useState(-1);

  useEffect(() => () => stopAllPlayback(), []);

  const selected = selectionFor(melody)?.chords;

  const generate = () =>
    run({ chords: selected }, (): ContinueResult => {
      const k = melody.key!.best;
      return { ...localContinuation(melody.notes, k.tonic, k.mode), adjusted: [] };
    });

  const roll = cached ? continuationRoll(melody, cached.data) : [];

  const reset = () => {
    setPlaying("none");
    setActive(-1);
  };

  const play = (which: "cont" | "all") => {
    if (playing !== "none") return stopAllPlayback();
    const orig = melody.notes.map((n) => ({ midi: n.midi, duration: n.duration }));
    const sugg = roll.map((n) => ({ midi: n.midi, duration: n.duration }));
    const offset = which === "all" ? orig.length : 0;
    setPlaying(which);
    playMelody(which === "all" ? [...orig, ...sugg] : sugg, { onStep: (i) => setActive(i - offset), onEnd: reset });
  };

  return (
    <section id="continue" className="flex scroll-mt-28 flex-col gap-4">
      <SectionHeader
        step="AI Melody Continuation"
        title="Continue my melody"
        subtitle="Gemini writes 4–8 new notes, with a rhythm, that grow out of your idea and stay in your key."
        icon={<IconNote />}
        action={
          <button onClick={generate} disabled={loading} className={cached ? "btn-ghost" : "btn-primary"} data-testid="continue-melody">
            {loading ? <Spinner /> : cached ? <IconRefresh size={16} /> : <IconSparkles size={16} />}
            {loading ? "Composing…" : cached ? "Try another" : "Continue My Melody"}
          </button>
        }
      />
      {error && <Notice tone="error">{error}</Notice>}
      {cached?.note && <Notice tone="warn">{cached.note}</Notice>}

      <div className="card card-pad flex flex-col gap-5">
        {loading && !cached && <SkeletonLines lines={4} />}
        {!cached && !loading && <p className="py-4 text-center text-sm text-slate-400">Your continuation will appear here — and on the piano roll above, in cyan.</p>}
        {cached && (
          <>
            <div className="grid gap-5 md:grid-cols-2">
              <div>
                <div className="label mb-2">Your melody</div>
                <div className="flex flex-wrap gap-1.5">
                  {cached.data.original.map((n, i) => (
                    <span key={i} className="rounded-lg bg-muse-500/15 px-2.5 py-1 font-mono text-sm font-semibold text-muse-100">
                      {n}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <div className="label mb-2 text-glow-300">Suggested continuation · beats</div>
                <div className="flex flex-wrap gap-1.5" data-testid="continuation-notes">
                  {cached.data.continuation.map((n, i) => (
                    <span
                      key={i}
                      className={`flex flex-col items-center rounded-lg border border-dashed px-2.5 py-1 transition ${
                        i === active ? "scale-110 border-contrast bg-contrast text-ink-950" : "border-glow-400/50 bg-glow-500/10 text-glow-200"
                      }`}
                    >
                      <span className="font-mono text-sm font-semibold">{n}</span>
                      <span className={`font-mono text-[10px] leading-none ${i === active ? "text-ink-950/70" : "text-glow-300/70"}`}>{BEAT_LABEL[cached.data.rhythm_beats[i]] ?? cached.data.rhythm_beats[i] ?? 1}</span>
                    </span>
                  ))}
                </div>
              </div>
            </div>
            {cached.data.adjusted.length > 0 && (
              <Notice tone="info">
                {cached.data.adjusted.length} suggested note{cached.data.adjusted.length > 1 ? "s were" : " was"} outside {melody.key!.best.name} and moved into the key:{" "}
                {cached.data.adjusted.map((a) => `${a.from} → ${a.to}`).join(", ")}.
              </Notice>
            )}
            <div className="flex flex-col gap-3 rounded-xl bg-ink-900/60 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <SourceBadge source={cached.source} model={cached.model} modelVersion={cached.modelVersion} />
                {cached.data.techniques.map((t) => (
                  <span key={t} className="chip capitalize">
                    {t}
                  </span>
                ))}
              </div>
              <p className="text-sm leading-relaxed text-slate-200">{cached.data.explanation}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => play("all")} className="btn-cyan" disabled={playing === "cont"} aria-pressed={playing === "all"}>
                {playing === "all" ? <IconStop size={16} /> : <IconPlay size={16} />}
                {playing === "all" ? "Stop" : "Play original + continuation"}
              </button>
              <button onClick={() => play("cont")} className="btn-ghost" disabled={playing === "all"} aria-pressed={playing === "cont"}>
                {playing === "cont" ? <IconStop size={16} /> : <IconPlay size={16} />}
                {playing === "cont" ? "Stop" : "Play continuation only"}
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
