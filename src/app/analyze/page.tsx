"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo } from "react";
import { selectionFor, useApp } from "@/components/AppProvider";
import { ArrangementPanel } from "@/components/arrangement/ArrangementPanel";
import { HumRecorder } from "@/components/HumRecorder";
import { IconArrowRight, IconSparkles } from "@/components/icons";
import { KeyCard } from "@/components/music/KeyCard";
import { MelodyPanel } from "@/components/music/MelodyPanel";
import { ProgressionCard } from "@/components/music/ProgressionCard";
import { suggestProgressions } from "@/lib/music/chords";
import type { KeyCandidate } from "@/lib/music/types";

function AnalyzeInner() {
  const params = useSearchParams();
  const router = useRouter();
  const { melody, updateMelody, arrangement, selectProgression, clearCurrent } = useApp();

  const progressions = useMemo(() => {
    if (!melody?.key) return [];
    return suggestProgressions(melody.notes, melody.key.best.tonic, melody.key.best.mode);
  }, [melody]);

  const chooseKey = (k: KeyCandidate) => {
    if (!melody?.key) return;
    const prev = melody.key;
    updateMelody({
      key: {
        ...prev,
        best: k,
        alternatives: [prev.best, ...prev.alternatives.filter((a) => a.name !== k.name)].slice(0, 3),
        confirmed: true,
        detected: prev.detected ?? prev.best,
      },
      title: `Idea in ${k.name}`,
    });
  };

  const confirmKey = () => {
    if (!melody?.key) return;
    updateMelody({ key: { ...melody.key, confirmed: true, detected: melody.key.detected ?? melody.key.best } });
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <span className="label text-muse-300">Step 1 · Hum → Detect</span>
        <h1 className="font-display text-3xl font-bold tracking-tight text-fg sm:text-4xl">Hum Analyzer</h1>
        <p className="max-w-2xl text-slate-400">Your audio is analysed right here in the browser — pitch detection never leaves your device.</p>
      </header>

      <HumRecorder autoStart={params.get("start") === "1"} />

      {melody && melody.key && (
        <>
          <div className="grid gap-6 lg:grid-cols-5">
            <div className="flex min-w-0 flex-col gap-2 lg:col-span-3">
              <MelodyPanel melody={melody} editable />
              <button onClick={clearCurrent} className="self-start text-xs text-slate-400 underline-offset-4 hover:text-fg hover:underline" data-testid="start-over">
                Start over (clear this analysis — it stays in Recent melodies)
              </button>
            </div>
            <div className="min-w-0 lg:col-span-2">
              <KeyCard estimate={melody.key} notes={melody.notes} onChooseKey={chooseKey} onConfirm={confirmKey} />
            </div>
          </div>

          <section className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <span className="label text-muse-300">Step 2 · Harmonise</span>
                <h2 className="h-section mt-1">Suggested chord progressions</h2>
                <p className="mt-1 max-w-2xl text-sm text-slate-400">
                  These are <strong className="text-slate-200">suggested harmonisations</strong> built from music-theory rules — a hummed melody can&apos;t reveal a song&apos;s original chords.
                  Tap any chord to hear it.
                </p>
              </div>
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              {progressions.map((p, i) => (
                <ProgressionCard
                  key={p.name}
                  prog={p}
                  notes={melody.notes}
                  index={i}
                  arrangement={arrangement}
                  selected={selectionFor(melody, progressions[0])?.chords.join() === p.chords.join()}
                  onSelect={() => selectProgression({ name: p.name, chords: p.chords, source: "theory" })}
                />
              ))}
            </div>
            {progressions[0] && <ArrangementPanel melody={melody} fallback={{ name: progressions[0].name, chords: progressions[0].chords, source: "theory" }} />}
          </section>

          <div className="card card-pad flex flex-col items-start justify-between gap-4 border-muse-400/20 bg-gradient-to-r from-muse-700/20 via-ink-850/70 to-glow-500/10 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-muse-500/20 text-muse-200">
                <IconSparkles />
              </span>
              <div>
                <h3 className="font-display text-lg font-semibold text-fg">Take it further with Gemini</h3>
                <p className="text-sm text-slate-400">Get AI harmonisations, continue your melody, ask theory questions and build a practice plan.</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => router.push("/studio?run=chords")} className="btn-primary">
                <IconSparkles size={16} /> Generate Chords
              </button>
              <Link href="/studio" className="btn-ghost">
                Open AI Studio <IconArrowRight size={16} />
              </Link>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default function AnalyzePage() {
  return (
    <Suspense>
      <AnalyzeInner />
    </Suspense>
  );
}
