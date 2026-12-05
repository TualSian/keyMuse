"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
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
  const { melody, aiCache, geminiStatus, ready } = useApp();

  if (!ready) return null;

  if (!melody || !melody.key) {
    return (
      <div className="card card-pad mx-auto mt-6 flex max-w-xl flex-col items-center gap-4 py-12 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-2xl bg-muse-500/20 text-muse-200">
          <IconSparkles size={28} />
        </span>
        <h1 className="font-display text-2xl font-bold text-white">AI Music Studio</h1>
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
          <h1 className="font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">AI Music Studio</h1>
          <p className="flex flex-wrap items-center gap-2 text-slate-400">
            Working on <span className="font-semibold text-white">{melody.title}</span>
            <span className="chip">
              Key: <span className="text-white">{melody.key.best.name}</span>
              {melody.key.confirmed ? <span className="text-emerald-300">✓ confirmed</span> : <span className={conf.tone}>likely · {Math.round(melody.key.confidence * 100)}%</span>}
            </span>
            <Link href="/analyze" className="text-sm text-muse-300 hover:text-muse-200">
              Record a new one →
            </Link>
          </p>
        </div>
        {geminiStatus && st !== "ok" && st !== "unverified" && (
          <Notice tone={st === "model_not_found" || st === "key_rejected" ? "error" : "warn"}>
            {geminiStatus.message} Every section still works using KeyMuse&apos;s built-in music-theory engine, and offline results are labelled.
          </Notice>
        )}
        <nav aria-label="Studio sections" className="sticky top-16 z-30 -mx-4 flex gap-1 overflow-x-auto border-y border-white/[0.06] bg-ink-950/80 px-4 py-2 backdrop-blur-xl scrollbar-thin sm:mx-0 sm:rounded-xl sm:border">
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#${s.id}`} className="shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium text-slate-400 transition hover:bg-white/[0.06] hover:text-white">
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
