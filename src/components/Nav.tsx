"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconHome, IconSparkles, IconTools, IconWave } from "./icons";
import { useApp } from "./AppProvider";
import { useMetronome } from "./MetronomeProvider";
import { ThemeToggle } from "./ThemeProvider";
import type { GeminiStatus } from "@/lib/ai/types";

const LINKS = [
  { href: "/", label: "Home", Icon: IconHome },
  { href: "/analyze", label: "Hum Analyzer", short: "Analyze", Icon: IconWave },
  { href: "/tools", label: "Music Tools", short: "Tools", Icon: IconTools },
  { href: "/studio", label: "AI Music Studio", short: "Studio", Icon: IconSparkles },
];

export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <span className="relative grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-muse-500 via-muse-600 to-glow-500 shadow-lg shadow-muse-700/40">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M4 14v-4M8 17V7M12 20V4M16 16V8M20 13v-2" stroke="white" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      </span>
      <span className="font-display text-xl font-bold tracking-tight text-fg">
        Key<span className="bg-gradient-to-r from-muse-300 to-glow-300 bg-clip-text text-transparent">Muse</span>
      </span>
    </span>
  );
}

export function Nav() {
  const path = usePathname();
  const { geminiStatus } = useApp();
  const metronome = useMetronome();
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-contrast/[0.06] bg-ink-950/70 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" aria-label="KeyMuse home">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-1 md:flex">
            {LINKS.map(({ href, label, Icon }) => (
              <Link
                key={href}
                href={href}
                className={`flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium transition ${
                  active(href) ? "bg-contrast/[0.08] text-fg" : "text-slate-400 hover:bg-contrast/[0.04] hover:text-slate-200"
                }`}
              >
                <Icon size={17} className={active(href) ? "text-muse-300" : ""} />
                {label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            {metronome.running && (
              <button onClick={metronome.stop} className="chip border-muse-400/30 text-muse-200" title="Stop metronome">
                <span className="h-2 w-2 animate-pulse rounded-full bg-muse-400" />
                {metronome.bpm} BPM
              </button>
            )}
            {geminiStatus && <GeminiChip status={geminiStatus} />}
            <ThemeToggle />
          </div>
        </div>
      </header>

      {/* Mobile bottom tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-contrast/[0.07] bg-ink-950/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden">
        <div className="grid grid-cols-4">
          {LINKS.map(({ href, label, short, Icon }) => (
            <Link key={href} href={href} className={`flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium ${active(href) ? "text-fg" : "text-slate-500"}`}>
              <Icon size={21} className={active(href) ? "text-muse-300" : ""} />
              {short ?? label}
            </Link>
          ))}
        </div>
      </nav>
    </>
  );
}

const CHIP: Record<GeminiStatus["status"], { label: (s: GeminiStatus) => string; tone: string; dot: string }> = {
  ok: { label: (s) => `Gemini · ${s.displayName ?? s.model}`, tone: "border-glow-400/25 text-glow-300", dot: "bg-glow-400" },
  unverified: { label: (s) => `Gemini · ${s.model} (unverified)`, tone: "border-glow-400/20 text-glow-200", dot: "bg-glow-300" },
  not_configured: { label: () => "Offline mode", tone: "border-amber-400/25 text-amber-300", dot: "bg-amber-400" },
  unreachable: { label: () => "Gemini unreachable", tone: "border-amber-400/25 text-amber-300", dot: "bg-amber-400" },
  model_not_found: { label: () => "Gemini model not found", tone: "border-rose-400/30 text-rose-300", dot: "bg-rose-400" },
  key_rejected: { label: () => "Gemini key rejected", tone: "border-rose-400/30 text-rose-300", dot: "bg-rose-400" },
};

function GeminiChip({ status }: { status: GeminiStatus }) {
  const c = CHIP[status.status] ?? CHIP.unreachable;
  return (
    <span className={`chip hidden max-w-[260px] sm:inline-flex ${c.tone}`} title={`${status.message}${status.thinkingLevel ? ` · thinking: ${status.thinkingLevel}` : ""}`}>
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${c.dot}`} />
      <span className="truncate">{c.label(status)}</span>
    </span>
  );
}
