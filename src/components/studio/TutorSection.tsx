"use client";

import { useMemo, useState } from "react";
import { diatonicChords } from "@/lib/music/chords";
import { localExplain } from "@/lib/music/fallbacks";
import { relativeKey } from "@/lib/music/key";
import type { Melody } from "@/lib/music/types";
import { aiCacheKey, useApp } from "../AppProvider";
import { IconBook, IconSend } from "../icons";
import { Notice, SkeletonLines, Spinner } from "../ui";
import { SectionHeader, SourceBadge, useAiTask } from "./shared";

export function TutorSection({ melody }: { melody: Melody }) {
  const { aiCache } = useApp();
  const { cached, loading, error, run } = useAiTask("explain", melody);
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const selected = aiCache[aiCacheKey(melody, "selected")] as string[] | undefined;
  const k = melody.key!.best;

  const suggestions = useMemo(() => {
    const rel = relativeKey(k.tonic, k.mode);
    const dia = diatonicChords(k.tonic, k.mode);
    const chord = selected?.[1] ?? dia[4].symbol;
    return [
      `Why is this melody likely in ${k.name}?`,
      `What is the relationship between ${k.name} and ${rel.name}?`,
      `Why does ${chord} work as a chord here?`,
      "What is the difference between a major and minor chord?",
    ];
  }, [k, selected]);

  const ask = (q: string) => {
    const text = q.trim().slice(0, 300);
    if (text.length < 3 || loading) return;
    setAsked(text);
    setQuestion("");
    void run({ question: text, chords: selected }, () => localExplain(text, melody.notes, k.tonic, k.mode, selected));
  };

  return (
    <section id="tutor" className="flex scroll-mt-28 flex-col gap-4">
      <SectionHeader step="AI Music Theory Tutor" title="Understand your melody" subtitle="Ask anything — explanations use your actual notes, key and chords." icon={<IconBook />} />

      <div className="card card-pad flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <button key={s} onClick={() => ask(s)} disabled={loading} className="chip py-1.5 text-left transition hover:border-muse-400/50 hover:text-white disabled:opacity-50">
              {s}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(question);
          }}
          className="flex gap-2"
        >
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={300}
            placeholder="Ask about your melody, key or chords…"
            className="input"
            aria-label="Ask the music theory tutor"
            data-testid="tutor-input"
          />
          <button type="submit" disabled={loading || question.trim().length < 3} className="btn-primary shrink-0" aria-label="Ask">
            {loading ? <Spinner /> : <IconSend size={16} />}
            <span className="hidden sm:inline">Ask</span>
          </button>
        </form>

        {error && <Notice tone="error">{error}</Notice>}
        {loading && (
          <div className="rounded-xl bg-ink-900/60 p-4">
            {asked && <p className="mb-3 text-sm font-medium text-muse-200">“{asked}”</p>}
            <SkeletonLines lines={4} />
          </div>
        )}
        {cached && !loading && (
          <article className="animate-fadeUp flex flex-col gap-4 rounded-xl border border-white/[0.06] bg-ink-900/60 p-4 sm:p-5">
            {cached.note && <Notice tone="warn">{cached.note}</Notice>}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-lg font-semibold text-white">{cached.data.title}</h3>
              <SourceBadge source={cached.source} model={cached.model} modelVersion={cached.modelVersion} />
            </div>
            {asked && <p className="-mt-2 text-xs text-slate-500">You asked: “{asked}”</p>}
            <div className="flex flex-col gap-3 text-[15px] leading-relaxed text-slate-200">
              {cached.data.answer.split(/\n\s*\n/).map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
            {cached.data.examples.length > 0 && (
              <div>
                <div className="label mb-2">From your melody</div>
                <ul className="flex flex-col gap-1.5">
                  {cached.data.examples.map((ex, i) => (
                    <li key={i} className="flex gap-2 text-sm text-slate-300">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-glow-400" />
                      {ex}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {cached.data.follow_ups.length > 0 && (
              <div>
                <div className="label mb-2">Ask next</div>
                <div className="flex flex-wrap gap-2">
                  {cached.data.follow_ups.map((f) => (
                    <button key={f} onClick={() => ask(f)} className="chip border-muse-400/25 py-1.5 text-left text-muse-200 transition hover:bg-muse-500/15">
                      {f}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </article>
        )}
      </div>
    </section>
  );
}
