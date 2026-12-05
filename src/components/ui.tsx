"use client";

import { IconAlert } from "./icons";

export function InstrumentToggle({ value, onChange }: { value: "guitar" | "piano"; onChange: (v: "guitar" | "piano") => void }) {
  return (
    <div className="inline-flex rounded-xl border border-white/10 bg-white/[0.04] p-1" role="radiogroup" aria-label="Instrument">
      {(["guitar", "piano"] as const).map((v) => (
        <button
          key={v}
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={`rounded-lg px-3.5 py-1.5 text-sm font-medium capitalize transition ${value === v ? "bg-muse-500/30 text-white" : "text-slate-400 hover:text-slate-200"}`}
        >
          {v}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="inline-flex rounded-xl border border-white/10 bg-white/[0.04] p-1" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${value === o.value ? "bg-muse-500/30 text-white" : "text-slate-400 hover:text-slate-200"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return <span className={`inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/25 border-t-white ${className}`} />;
}

export function Notice({ tone = "warn", children }: { tone?: "warn" | "error" | "info"; children: React.ReactNode }) {
  const styles = {
    warn: "border-amber-400/25 bg-amber-400/[0.07] text-amber-200",
    error: "border-rose-400/25 bg-rose-500/[0.08] text-rose-200",
    info: "border-glow-400/20 bg-glow-500/[0.06] text-glow-100",
  }[tone];
  return (
    <div className={`flex gap-2.5 rounded-xl border p-3 text-sm leading-relaxed ${styles}`} role={tone === "error" ? "alert" : "status"}>
      <IconAlert size={17} className="mt-0.5 shrink-0 opacity-80" />
      <div>{children}</div>
    </div>
  );
}

export function SkeletonLines({ lines = 3 }: { lines?: number }) {
  return (
    <div className="flex animate-pulse flex-col gap-2.5">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="h-3.5 rounded bg-white/[0.07]" style={{ width: `${90 - ((i * 17) % 35)}%` }} />
      ))}
    </div>
  );
}
