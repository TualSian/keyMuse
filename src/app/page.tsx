"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useApp } from "@/components/AppProvider";
import { IconArrowRight, IconChord, IconMetronome, IconMic, IconPencil, IconSparkles, IconTarget, IconTrash, IconTuner, IconWave } from "@/components/icons";
import { getAudioContext } from "@/lib/audio/engine";
import { parseChord } from "@/lib/music/chords";
import { estimateKey } from "@/lib/music/key";
import { midiToName, nameToMidi } from "@/lib/music/notes";
import type { DetectedNote, Melody } from "@/lib/music/types";

const STEPS = [
  { title: "Hum", body: "Hum or sing any melody into your mic.", Icon: IconMic },
  { title: "Detect", body: "YIN pitch detection finds each note, locally in your browser.", Icon: IconWave },
  { title: "Harmonise", body: "Key-finding plus a theory engine suggest chords that fit.", Icon: IconChord },
  { title: "Create", body: "Gemini continues your melody and explains the theory.", Icon: IconSparkles },
  { title: "Practise", body: "A personalised plan, tuner and metronome get you playing.", Icon: IconTarget },
];

function timeAgo(t: number) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

function parseImportedProject(raw: string): Melody | null {
  try {
    const parsed = JSON.parse(raw) as { melody?: unknown } | Record<string, unknown>;
    const src = (parsed && typeof parsed === "object" && "melody" in parsed ? parsed.melody : parsed) as Record<string, unknown> | null;
    if (!src || typeof src !== "object" || !Array.isArray(src.notes) || src.notes.length === 0) return null;
    const notes: DetectedNote[] = [];
    for (const item of src.notes.slice(0, 64)) {
      if (!item || typeof item !== "object") continue;
      const n = item as Record<string, unknown>;
      const midi = typeof n.midi === "number" && Number.isFinite(n.midi) ? Math.round(n.midi) : typeof n.name === "string" ? nameToMidi(n.name) : null;
      if (midi === null || midi < 21 || midi > 108) continue;
      const start = typeof n.start === "number" && Number.isFinite(n.start) && n.start >= 0 ? n.start : notes.length * 0.4;
      const duration = typeof n.duration === "number" && Number.isFinite(n.duration) ? Math.max(0.08, Math.min(8, n.duration)) : 0.35;
      const cents = typeof n.cents === "number" && Number.isFinite(n.cents) ? Math.max(-50, Math.min(50, Math.round(n.cents))) : 0;
      const confidence = typeof n.confidence === "number" && Number.isFinite(n.confidence) ? Math.max(0, Math.min(1, n.confidence)) : 0.9;
      notes.push({ midi, name: midiToName(midi), start, duration, cents, confidence });
    }
    if (!notes.length) return null;
    const key = estimateKey(notes);
    const rawSel = src.selection as Record<string, unknown> | undefined;
    const selChords = Array.isArray(rawSel?.chords) ? rawSel.chords.map((c) => (typeof c === "string" ? parseChord(c)?.symbol : null)).filter((c): c is string => !!c).slice(0, 8) : [];
    return {
      id: `m_${Date.now().toString(36)}`,
      createdAt: Date.now(),
      notes,
      key,
      tempo: typeof src.tempo === "number" && Number.isFinite(src.tempo) ? Math.max(40, Math.min(240, Math.round(src.tempo))) : null,
      tuningOffsetCents: typeof src.tuningOffsetCents === "number" && Number.isFinite(src.tuningOffsetCents) ? Math.round(src.tuningOffsetCents) : 0,
      title: typeof src.title === "string" && src.title.trim() ? src.title.trim().slice(0, 60) : key ? `Idea in ${key.best.name}` : "Imported idea",
      selection: selChords.length >= 2 && key ? { name: typeof rawSel?.name === "string" ? rawSel.name.slice(0, 60) : "Imported", chords: selChords, source: rawSel?.source === "gemini" ? "gemini" : "theory", key: key.best.name } : undefined,
    };
  } catch {
    return null;
  }
}

export default function Home() {
  const router = useRouter();
  const { recent, setMelody, clearAll } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 200_000) {
      setImportError("That file is too large to be a KeyMuse project JSON.");
      return;
    }
    const text = await file.text();
    const mel = parseImportedProject(text);
    if (!mel) {
      setImportError("Couldn't read that file as a KeyMuse project JSON.");
      return;
    }
    setImportError(null);
    setMelody(mel);
    router.push("/analyze");
  };

  const startHumming = () => {
    // Create/resume the AudioContext inside the click so browsers allow audio.
    try {
      getAudioContext();
    } catch {
      /* the analyzer will report unsupported browsers */
    }
    router.push("/analyze?start=1");
  };

  return (
    <div className="flex flex-col gap-14">
      <section className="relative flex flex-col items-center pt-6 text-center sm:pt-12">
        <div className="pointer-events-none absolute -top-10 left-1/2 h-64 w-[36rem] max-w-full -translate-x-1/2 rounded-full bg-muse-600/20 blur-3xl" />
        <span className="chip relative mb-6 border-muse-400/25 text-muse-200">
          <IconSparkles size={14} /> Powered by Google Gemini
        </span>
        <h1 className="relative font-display text-5xl font-bold tracking-tight text-fg sm:text-7xl">
          Key<span className="bg-gradient-to-r from-muse-300 via-muse-400 to-glow-300 bg-clip-text text-transparent">Muse</span>
        </h1>
        <p className="relative mt-4 font-display text-2xl font-medium text-slate-200 sm:text-3xl">Hear it. Find it. Play it.</p>
        <p className="relative mt-4 max-w-xl text-slate-400">
          Hum a melody and KeyMuse turns it into notes, finds the key, suggests chords, and helps you develop and practise your idea.
        </p>

        <button onClick={startHumming} className="group relative mt-10 inline-flex items-center gap-3 rounded-2xl bg-gradient-to-r from-muse-600 to-muse-500 px-8 py-4 text-lg font-semibold text-white shadow-2xl shadow-muse-700/40 transition hover:scale-[1.03] hover:from-muse-500 hover:to-muse-400 active:scale-[0.98]">
          <span className="relative grid h-9 w-9 place-items-center rounded-full bg-white/15">
            <span className="absolute inset-0 animate-pulseRing rounded-full bg-white/30" />
            <IconMic size={20} />
          </span>
          Start Humming
        </button>
        <div className="relative mt-4 flex flex-wrap justify-center gap-3">
          <Link href="/tools#tuner" className="btn-ghost">
            <IconTuner size={17} /> Open Tuner
          </Link>
          <Link href="/tools#metronome" className="btn-ghost">
            <IconMetronome size={17} /> Open Metronome
          </Link>
          <button type="button" onClick={() => fileRef.current?.click()} className="btn-ghost">
            Import Project
          </button>
          <input ref={fileRef} type="file" accept=".json,application/json" onChange={handleImport} className="sr-only" aria-label="Import KeyMuse project JSON" />
        </div>
        {importError && (
          <p role="alert" className="relative mt-3 text-sm text-rose-300">
            {importError}
          </p>
        )}
      </section>

      <section>
        <h2 className="label mb-4 text-center">How KeyMuse works</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {STEPS.map(({ title, body, Icon }, i) => (
            <div key={title} className="card card-pad animate-fadeUp relative flex flex-col gap-3" style={{ animationDelay: `${i * 70}ms` }}>
              <div className="flex items-center justify-between">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-muse-500/25 to-glow-500/15 text-muse-200">
                  <Icon size={19} />
                </span>
                <span className="font-mono text-xs text-slate-600">0{i + 1}</span>
              </div>
              <div>
                <h3 className="font-display font-semibold text-fg">{title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-400">{body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {recent.length > 0 && (
        <section aria-labelledby="recent-title">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
            <h2 id="recent-title" className="h-section">
              Recent melodies
            </h2>
            <span className="flex items-center gap-3 text-xs text-slate-500">
              Stored on this device only (recordings in your browser&apos;s IndexedDB)
              <button
                onClick={() => {
                  if (window.confirm("Delete all saved melodies and their recordings from this device?")) clearAll();
                }}
                className="rounded-lg border border-contrast/10 px-2 py-1 text-slate-400 transition hover:border-rose-400/40 hover:text-rose-300"
                data-testid="clear-all"
              >
                Clear all
              </button>
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {recent.map((m) => (
              <RecentCard key={m.id} melody={m} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function RecentCard({ melody: m }: { melody: Melody }) {
  const router = useRouter();
  const { loadMelody, deleteMelody, renameMelody } = useApp();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(m.title ?? "");
  const save = () => {
    renameMelody(m.id, title);
    setEditing(false);
  };
  return (
    <div className="card group flex flex-col gap-3 p-4 transition hover:border-muse-400/30" data-testid="recent-card">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          {editing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                save();
              }}
              className="flex gap-1"
            >
              <input
                autoFocus
                value={title}
                maxLength={60}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={save}
                onKeyDown={(e) => e.key === "Escape" && (setTitle(m.title ?? ""), setEditing(false))}
                className="input py-1 text-sm"
                aria-label="Melody name"
              />
            </form>
          ) : (
            <div className="truncate font-semibold text-fg">{m.title ?? "Untitled idea"}</div>
          )}
          <div className="text-xs text-slate-500">
            {m.notes.length} notes · {m.key?.best.name ?? "no key"} · {timeAgo(m.createdAt)}
          </div>
        </div>
        <button onClick={() => setEditing(true)} className="rounded-lg p-1.5 text-slate-500 transition hover:bg-contrast/5 hover:text-fg" aria-label={`Rename ${m.title ?? "melody"}`}>
          <IconPencil size={16} />
        </button>
        <button onClick={() => deleteMelody(m.id)} className="rounded-lg p-1.5 text-slate-500 transition hover:bg-contrast/5 hover:text-rose-300" aria-label={`Delete ${m.title ?? "melody"}`}>
          <IconTrash size={16} />
        </button>
      </div>
      <div className="flex flex-wrap gap-1">
        {m.notes.slice(0, 10).map((n, i) => (
          <span key={i} className="rounded bg-contrast/[0.05] px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
            {n.name}
          </span>
        ))}
        {m.notes.length > 10 && <span className="px-1 text-[11px] text-slate-500">+{m.notes.length - 10}</span>}
      </div>
      <div className="mt-auto flex gap-2">
        <button
          onClick={() => {
            loadMelody(m.id);
            router.push("/analyze");
          }}
          className="btn-ghost flex-1 py-2 text-xs"
        >
          Open
        </button>
        <button
          onClick={() => {
            loadMelody(m.id);
            router.push("/studio");
          }}
          className="btn-ghost flex-1 py-2 text-xs"
        >
          AI Studio <IconArrowRight size={14} />
        </button>
      </div>
    </div>
  );
}
