"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useApp } from "@/components/AppProvider";
import { IconArrowRight, IconChord, IconMetronome, IconMic, IconSparkles, IconTarget, IconTrash, IconTuner, IconWave } from "@/components/icons";
import { getAudioContext } from "@/lib/audio/engine";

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

export default function Home() {
  const router = useRouter();
  const { recent, loadMelody, deleteMelody } = useApp();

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
        <h1 className="relative font-display text-5xl font-bold tracking-tight text-white sm:text-7xl">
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
        </div>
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
                <h3 className="font-display font-semibold text-white">{title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-400">{body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {recent.length > 0 && (
        <section>
          <div className="mb-4 flex items-end justify-between">
            <h2 className="h-section">Recent melodies</h2>
            <span className="text-xs text-slate-500">Stored on this device</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {recent.map((m) => (
              <div key={m.id} className="card group flex flex-col gap-3 p-4 transition hover:border-muse-400/30">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-white">{m.title ?? "Untitled idea"}</div>
                    <div className="text-xs text-slate-500">
                      {m.notes.length} notes · {timeAgo(m.createdAt)}
                    </div>
                  </div>
                  <button onClick={() => deleteMelody(m.id)} className="rounded-lg p-1.5 text-slate-600 transition hover:bg-white/5 hover:text-rose-300" aria-label="Delete melody">
                    <IconTrash size={16} />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {m.notes.slice(0, 10).map((n, i) => (
                    <span key={i} className="rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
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
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
