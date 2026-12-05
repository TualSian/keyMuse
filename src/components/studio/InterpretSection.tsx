"use client";

import { localInterpret } from "@/lib/music/fallbacks";
import type { Melody } from "@/lib/music/types";
import { selectionFor } from "../AppProvider";
import { IconRefresh, IconSparkles, IconWave } from "../icons";
import { Notice, SkeletonLines, Spinner } from "../ui";
import { SectionHeader, SourceBadge, useAiTask } from "./shared";

export function InterpretSection({ melody }: { melody: Melody }) {
  const { cached, loading, error, run } = useAiTask("interpret", melody);
  const k = melody.key!.best;
  const selected = selectionFor(melody)?.chords;
  const generate = () => run({ chords: selected }, () => localInterpret(melody.notes, k.tonic, k.mode));
  const d = cached?.data;

  return (
    <section id="interpret" className="flex scroll-mt-28 flex-col gap-4">
      <SectionHeader
        step="AI Musical Interpretation"
        title="What is your melody saying?"
        subtitle="Gemini describes its character and structure and suggests where to take it next."
        icon={<IconWave />}
        action={
          <button onClick={generate} disabled={loading} className={cached ? "btn-ghost" : "btn-primary"} data-testid="interpret-melody">
            {loading ? <Spinner /> : cached ? <IconRefresh size={16} /> : <IconSparkles size={16} />}
            {loading ? "Listening…" : cached ? "Reinterpret" : "Interpret My Melody"}
          </button>
        }
      />
      {error && <Notice tone="error">{error}</Notice>}
      {cached?.note && <Notice tone="warn">{cached.note}</Notice>}
      {loading && !cached && (
        <div className="card card-pad">
          <SkeletonLines lines={4} />
        </div>
      )}
      {!cached && !loading && <div className="card card-pad py-8 text-center text-sm text-slate-400">Get a songwriting mentor&apos;s read on your idea: mood, shape, and three ways to develop it.</div>}
      {d && (
        <div className={`grid gap-4 md:grid-cols-2 ${loading ? "opacity-50" : ""}`}>
          <div className="card card-pad flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="label">Character & structure</span>
              <SourceBadge source={cached!.source} model={cached!.model} modelVersion={cached!.modelVersion} />
            </div>
            {d.character && <p className="text-[15px] font-medium leading-relaxed text-fg">{d.character}</p>}
            {d.structure && <p className="text-sm leading-relaxed text-slate-300">{d.structure}</p>}
            {(d.genre_fit.length > 0 || d.title_ideas.length > 0) && (
              <div className="mt-auto flex flex-wrap gap-2 pt-1">
                {d.genre_fit.map((g) => (
                  <span key={g} className="chip capitalize">
                    {g}
                  </span>
                ))}
                {d.title_ideas.map((t) => (
                  <span key={t} className="chip border-muse-400/25 text-muse-200">
                    “{t}”
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="card card-pad">
            <span className="label">Where to take it next</span>
            <ol className="mt-3 flex flex-col gap-3">
              {d.direction.map((x, i) => (
                <li key={i} className="flex gap-3 text-sm leading-relaxed text-slate-300">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-muse-500/25 font-mono text-xs font-bold text-muse-100">{i + 1}</span>
                  {x}
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </section>
  );
}
