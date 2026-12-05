"use client";

import { useEffect, useRef, useState } from "react";
import { analyzeProgression, suggestProgressions } from "@/lib/music/chords";
import type { ChordsResult } from "@/lib/ai/types";
import type { Melody } from "@/lib/music/types";
import { aiCacheKey, useApp } from "../AppProvider";
import { IconChord, IconRefresh, IconSparkles } from "../icons";
import { ProgressionCard, type ProgressionView } from "../music/ProgressionCard";
import { InstrumentToggle, Notice, SkeletonLines, Spinner } from "../ui";
import { SectionHeader, SourceBadge, useAiTask } from "./shared";

export function localChords(melody: Melody): ChordsResult {
  const k = melody.key!.best;
  return {
    insight: "",
    progressions: suggestProgressions(melody.notes, k.tonic, k.mode).map((p) => ({
      name: p.name,
      chords: p.chords,
      ...analyzeProgression(p.chords, k.tonic, k.mode),
      mood: p.mood,
      explanation: p.explanation,
      difficulty: p.difficulty ?? "beginner",
      voicing_tip: "",
    })),
  };
}

export function ChordsSection({ melody, autoRun }: { melody: Melody; autoRun?: boolean }) {
  const { cached, loading, error, run } = useAiTask("chords", melody);
  const { aiCache, setAiCache } = useApp();
  const [instrument, setInstrument] = useState<"guitar" | "piano">("guitar");
  const selKey = aiCacheKey(melody, "selected");
  const selected = aiCache[selKey] as string[] | undefined;
  const auto = useRef(false);

  const generate = () => run({}, () => localChords(melody));

  useEffect(() => {
    if (autoRun && !auto.current && !cached && !loading) {
      auto.current = true;
      void generate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun, cached]);

  const views: ProgressionView[] =
    cached?.data.progressions.map((p) => ({
      name: p.name,
      chords: p.chords,
      romans: p.romans,
      diatonic: p.diatonic,
      mood: p.mood,
      explanation: p.explanation,
      difficulty: p.difficulty,
      tip: p.voicing_tip,
      source: cached.source === "gemini" ? "gemini" : "theory",
    })) ?? [];

  return (
    <section id="chords" className="flex scroll-mt-28 flex-col gap-4">
      <SectionHeader
        step="AI Harmonisation"
        title="Three ways to harmonise your melody"
        subtitle="Gemini chooses from the chords of your key and explains its picks; the theory engine re-checks every chord and computes the Roman numerals. These are suggestions, not the original song's chords."
        icon={<IconChord />}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {cached && <InstrumentToggle value={instrument} onChange={setInstrument} />}
            <button onClick={generate} disabled={loading} className={cached ? "btn-ghost" : "btn-primary"} data-testid="generate-chords">
              {loading ? <Spinner /> : cached ? <IconRefresh size={16} /> : <IconSparkles size={16} />}
              {loading ? "Harmonising…" : cached ? "Regenerate" : "Generate Chords"}
            </button>
          </div>
        }
      />

      {error && <Notice tone="error">{error}</Notice>}
      {cached?.note && <Notice tone="warn">{cached.note}</Notice>}

      {loading && !cached && (
        <div className="grid gap-4 lg:grid-cols-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="card card-pad">
              <SkeletonLines lines={5} />
            </div>
          ))}
        </div>
      )}

      {cached && (
        <>
          <div className="card card-pad flex flex-col gap-2 border-glow-400/15 sm:flex-row sm:items-center sm:gap-4">
            <SourceBadge source={cached.source} model={cached.model} modelVersion={cached.modelVersion} />
            <p className="text-sm leading-relaxed text-slate-200">
              {cached.data.insight || "Built by KeyMuse's theory engine from the chords of your key, scored by how many of your notes they support."}
            </p>
          </div>
          <div className={`grid gap-4 lg:grid-cols-3 ${loading ? "opacity-50" : ""}`}>
            {views.map((p, i) => (
              <ProgressionCard
                key={`${p.name}-${i}`}
                prog={p}
                notes={melody.notes}
                index={i}
                instrument={instrument}
                selected={selected?.join() === p.chords.join()}
                onSelect={() => setAiCache(selKey, p.chords)}
              />
            ))}
          </div>
        </>
      )}

      {!cached && !loading && (
        <div className="card card-pad grid place-items-center py-10 text-center text-sm text-slate-400">
          Click <span className="mx-1 font-semibold text-white">Generate Chords</span> to get three AI-assisted harmonisations.
        </div>
      )}
    </section>
  );
}
