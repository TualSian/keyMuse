"use client";

import Link from "next/link";
import { useState } from "react";
import { playMelody } from "@/lib/audio/engine";
import { localPractice } from "@/lib/music/fallbacks";
import { nameToMidi } from "@/lib/music/notes";
import type { Level } from "@/lib/ai/types";
import type { Melody } from "@/lib/music/types";
import { aiCacheKey, useApp } from "../AppProvider";
import { useMetronome } from "../MetronomeProvider";
import { IconArrowRight, IconMetronome, IconPause, IconPlay, IconRefresh, IconSparkles, IconTarget } from "../icons";
import { Notice, Segmented, SkeletonLines, Spinner } from "../ui";
import { SectionHeader, SourceBadge, useAiTask } from "./shared";

export function PracticeSection({ melody }: { melody: Melody }) {
  const [level, setLevel] = useState<Level>("beginner");
  const { cached, loading, error, run } = useAiTask("practice", melody, `:${level}`);
  const { aiCache } = useApp();
  const metronome = useMetronome();
  const selected = aiCache[aiCacheKey(melody, "selected")] as string[] | undefined;

  const generate = () => run({ level, chords: selected }, () => localPractice(melody.notes, melody.key!.best.name, melody.tempo, level));

  const startMetronome = (bpm: number) => {
    metronome.setBpm(bpm);
    if (!metronome.running) metronome.start();
  };

  const plan = cached?.data;
  const totalMinutes = plan?.total_minutes ?? plan?.steps.reduce((s, x) => s + x.minutes, 0) ?? 0;
  const metroOnAtPlan = plan && metronome.running && metronome.bpm === plan.recommended_bpm;

  return (
    <section id="practice" className="flex scroll-mt-28 flex-col gap-4">
      <SectionHeader
        step="AI Practice Coach"
        title="Your personalised practice plan"
        subtitle="A routine built around the tricky parts of your melody, wired straight into the metronome."
        icon={<IconTarget />}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label="Difficulty"
              value={level}
              onChange={setLevel}
              options={[
                { value: "beginner", label: "Beginner" },
                { value: "intermediate", label: "Intermediate" },
                { value: "advanced", label: "Advanced" },
              ]}
            />
            <button onClick={generate} disabled={loading} className={plan ? "btn-ghost" : "btn-primary"} data-testid="create-plan">
              {loading ? <Spinner /> : plan ? <IconRefresh size={16} /> : <IconSparkles size={16} />}
              {loading ? "Planning…" : plan ? "Regenerate" : "Create Plan"}
            </button>
          </div>
        }
      />
      {error && <Notice tone="error">{error}</Notice>}
      {cached?.note && <Notice tone="warn">{cached.note}</Notice>}

      {loading && !plan && (
        <div className="card card-pad">
          <SkeletonLines lines={6} />
        </div>
      )}
      {!plan && !loading && (
        <div className="card card-pad py-10 text-center text-sm text-slate-400">
          Pick a difficulty and click <span className="font-semibold text-white">Create Plan</span>.
        </div>
      )}

      {plan && (
        <div className={`grid gap-4 lg:grid-cols-3 ${loading ? "opacity-50" : ""}`}>
          <div className="card card-pad flex flex-col gap-4 bg-gradient-to-b from-muse-700/25 to-ink-850/70">
            <div className="flex items-center justify-between">
              <span className="label">Start at</span>
              <SourceBadge source={cached!.source} model={cached!.model} modelVersion={cached!.modelVersion} compact />
            </div>
            <div>
              <div className="font-display text-6xl font-bold text-white">{plan.recommended_bpm}</div>
              <div className="text-sm uppercase tracking-[0.2em] text-slate-400">BPM · {plan.difficulty}</div>
            </div>
            {plan.goal && <p className="text-sm leading-relaxed text-slate-200">{plan.goal}</p>}
            <div className="mt-auto flex flex-col gap-2">
              <button onClick={() => (metroOnAtPlan ? metronome.stop() : startMetronome(plan.recommended_bpm))} className={metroOnAtPlan ? "btn-ghost" : "btn-primary"}>
                {metroOnAtPlan ? <IconPause size={16} /> : <IconMetronome size={16} />}
                {metroOnAtPlan ? "Stop metronome" : `Start metronome at ${plan.recommended_bpm}`}
              </button>
              <Link href="/tools" onClick={() => metronome.setBpm(plan.recommended_bpm)} className="btn-ghost">
                Open tuner & metronome <IconArrowRight size={16} />
              </Link>
            </div>
          </div>

          <div className="card card-pad lg:col-span-2">
            <div className="mb-3 flex items-center justify-between">
              <span className="label">Routine</span>
              <span className="text-xs text-slate-400">Suggested practice time: ~{totalMinutes} min</span>
            </div>
            <ol className="relative flex flex-col gap-4 border-l border-white/10 pl-6">
              {plan.steps.map((s, i) => (
                <li key={i} className="relative">
                  <span className="absolute -left-[34px] grid h-6 w-6 place-items-center rounded-full bg-muse-500/25 font-mono text-xs font-bold text-muse-100 ring-4 ring-ink-850">{i + 1}</span>
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <h4 className="font-semibold text-white">{s.title}</h4>
                    <span className="text-xs text-slate-500">{s.minutes} min</span>
                  </div>
                  <p className="mt-0.5 text-sm leading-relaxed text-slate-300">{s.detail}</p>
                </li>
              ))}
            </ol>
          </div>

          {plan.focus_transitions.length > 0 && (
            <div className="card card-pad lg:col-span-2">
              <span className="label">Tricky transitions to focus on</span>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {plan.focus_transitions.map((t, i) => {
                  const a = nameToMidi(t.from);
                  const b = nameToMidi(t.to);
                  return (
                    <div key={i} className="flex flex-col gap-2 rounded-xl bg-ink-900/60 p-3.5">
                      <div className="flex items-center gap-2">
                        <span className="rounded-md bg-muse-500/20 px-2 py-0.5 font-mono text-sm font-semibold text-muse-100">{t.from}</span>
                        <IconArrowRight size={14} className="text-slate-500" />
                        <span className="rounded-md bg-glow-500/15 px-2 py-0.5 font-mono text-sm font-semibold text-glow-200">{t.to}</span>
                        {a !== null && b !== null && (
                          <button
                            onClick={() =>
                              playMelody([
                                { midi: a, duration: 0.5 },
                                { midi: b, duration: 0.5 },
                                { midi: a, duration: 0.5 },
                                { midi: b, duration: 0.8 },
                              ])
                            }
                            className="ml-auto grid h-8 w-8 place-items-center rounded-lg bg-white/[0.06] text-slate-300 hover:bg-white/10"
                            aria-label={`Play ${t.from} to ${t.to}`}
                          >
                            <IconPlay size={14} />
                          </button>
                        )}
                      </div>
                      <p className="text-sm leading-relaxed text-slate-300">{t.tip}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {plan.exercises.length > 0 && (
            <div className={`card card-pad ${plan.focus_transitions.length ? "" : "lg:col-span-3"}`}>
              <span className="label">Accuracy exercises</span>
              <ul className="mt-3 flex flex-col gap-2.5">
                {plan.exercises.map((e, i) => (
                  <li key={i} className="flex gap-2.5 text-sm leading-relaxed text-slate-300">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-glow-400" />
                    {e}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
