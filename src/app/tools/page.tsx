"use client";

import { MetronomePanel } from "@/components/tools/MetronomePanel";
import { Tuner } from "@/components/tools/Tuner";

export default function ToolsPage() {
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <span className="label text-muse-300">Step 5 · Practise</span>
        <h1 className="font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">Music Tools</h1>
        <p className="max-w-2xl text-slate-400">Tune up, then lock in your timing. The metronome keeps running while you move around the app.</p>
      </header>
      <div className="grid gap-6 lg:grid-cols-2">
        <div id="tuner" className="scroll-mt-24">
          <Tuner />
        </div>
        <div id="metronome" className="scroll-mt-24">
          <MetronomePanel />
        </div>
      </div>
    </div>
  );
}
