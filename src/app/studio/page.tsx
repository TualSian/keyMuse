"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { aiCacheKey, useApp } from "@/components/AppProvider";
import { IconMic, IconSparkles } from "@/components/icons";
import { confidenceLabel } from "@/components/music/KeyCard";
import { MelodyPanel } from "@/components/music/MelodyPanel";
import { ChordsSection } from "@/components/studio/ChordsSection";
import { ContinueSection, continuationRoll } from "@/components/studio/ContinueSection";
import { InterpretSection } from "@/components/studio/InterpretSection";
import { PracticeSection } from "@/components/studio/PracticeSection";
import type { Cached } from "@/components/studio/shared";
import { TutorSection } from "@/components/studio/TutorSection";
import { Notice } from "@/components/ui";
import type { ContinueResult } from "@/lib/ai/types";

const SECTIONS = [
  { id: "chords", label: "Chords" },
  { id: "continue", label: "Continue" },
  { id: "interpret", label: "Interpretation" },
  { id: "tutor", label: "Theory Tutor" },
  { id: "practice", label: "Practice Coach" },
];

function StudioInner() {
  const params = useSearchParams();
  const { melody, recent, loadMelody, aiCache, geminiStatus, ready } = useApp();
  const [activeSection, setActiveSection] = useState("chords");

  useEffect(() => {
    if (!melody) return;
    const els = SECTIONS.map((s) => document.getElementById(s.id)).filter((el): el is HTMLElement => !!el);
    if (!els.length || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible?.target.id) setActiveSection(visible.target.id);
      },
      { rootMargin: "-25% 0px -60% 0px", threshold: [0.1, 0.4] },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [melody]);

  if (!ready) return null;

  if (!melody || !melody.key) {
    return (
      <div className="card card-pad mx-auto mt-6 flex max-w-xl flex-col items-center gap-4 py-12 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-2xl bg-muse-500/20 text-muse-200">
          <IconSparkles size={28} />
        </span>
        <h1 className="font-display text-2xl font-bold text-fg">AI Music Studio</h1>
        <p className="text-slate-400">The studio works on a melody you&apos;ve hummed. Record one first and KeyMuse will bring it here.</p>
        <Link href="/analyze?start=1" className="btn-primary">
          <IconMic size={16} /> Start Humming
        </Link>
      </div>
    );
  }

  const cont = aiCache[aiCacheKey(melody, "continue")] as Cached<ContinueResult> | undefined;
  const extra = cont ? continuationRoll(melody, cont.data) : undefined;
  const conf = confidenceLabel(melody.key.confidence);
  const st = geminiStatus?.status;

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <span className="label text-muse-300">Step 3–4 · Create → Practise</span>
          <h1 className="font-display text-3xl font-bold tracking-tight text-fg sm:text-4xl">AI Music Studio</h1>
          <div className="flex flex-wrap items-center gap-2 text-slate-400">
            <span>Working on</span>
            {recent.length > 1 ? (
              <select
                value={melody.id}
                onChange={(e) => loadMelody(e.target.value)}
                aria-label="Switch active melody"
                className="rounded-lg border border-contrast/15 bg-ink-900/80 px-2.5 py-1 text-sm font-semibold text-fg focus:border-muse-400 focus:outline-none"
              >
                {recent.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title ?? "Untitled idea"} ({m.notes.length} notes)
                  </option>
                ))}
              </select>
            ) : (
              <span className="font-semibold text-fg">{melody.title}</span>
            )}
            <span className="chip">
              Key: <span className="text-fg">{melody.key.best.name}</span>
              {melody.key.confirmed ? <span className="text-emerald-300">✓ confirmed</span> : <span className={conf.tone}>likely · {Math.round(melody.key.confidence * 100)}%</span>}
            </span>
            <Link href="/analyze" className="text-sm text-muse-300 hover:text-muse-200">
              Record a new one →
            </Link>
          </div>
        </div>
        {geminiStatus && st !== "ok" && st !== "unverified" && (
          <Notice tone={st === "model_not_found" || st === "key_rejected" ? "error" : "warn"}>
            {geminiStatus.message} Every section still works using KeyMuse&apos;s built-in music-theory engine, and offline results are labelled.
          </Notice>
        )}
        <nav aria-label="Studio sections" className="sticky top-16 z-30 -mx-4 flex gap-1 overflow-x-auto border-y border-contrast/[0.06] bg-ink-950/80 px-4 py-2 backdrop-blur-xl scrollbar-thin sm:mx-0 sm:rounded-xl sm:border">
          {SECTIONS.map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              aria-current={activeSection === s.id ? "true" : undefined}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                activeSection === s.id ? "bg-muse-500/20 text-fg" : "text-slate-400 hover:bg-contrast/[0.06] hover:text-fg"
              }`}
            >
              {s.label}
            </a>
          ))}
        </nav>
        <MelodyPanel melody={melody} extra={extra} title="Selected melody" />
      </header>

      <ChordsSection melody={melody} autoRun={params.get("run") === "chords"} />
      <ContinueSection melody={melody} />
      <InterpretSection melody={melody} />
      <TutorSection melody={melody} />
      <PracticeSection melody={melody} />
    </div>
  );
}

export default function StudioPage() {
  return (
    <Suspense>
      <StudioInner />
    </Suspense>
  );
}
