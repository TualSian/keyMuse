"use client";

import { pitchClass, SHARP_NAMES } from "@/lib/music/notes";

export interface RollNote {
  midi: number;
  start: number;
  duration: number;
  name: string;
  kind?: "original" | "suggested";
}

/** SVG piano-roll: time on x, pitch on y. Highlights the active note during playback. */
export function PianoRoll({ notes, activeIndex = -1, height = 220, scalePcs }: { notes: RollNote[]; activeIndex?: number; height?: number; scalePcs?: number[] }) {
  if (!notes.length) return null;
  const midis = notes.map((n) => n.midi);
  const lo = Math.min(...midis) - 2;
  const hi = Math.max(...midis) + 2;
  const rows = hi - lo + 1;
  const t0 = notes[0].start;
  const end = Math.max(...notes.map((n) => n.start + n.duration));
  const span = Math.max(0.5, end - t0);
  const W = 1000;
  const H = height;
  const gutter = 38;
  const rowH = H / rows;
  const x = (t: number) => gutter + ((t - t0) / span) * (W - gutter - 8);
  const y = (m: number) => (hi - m) * rowH;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Piano roll of detected notes" preserveAspectRatio="none" style={{ height }}>
      <defs>
        <linearGradient id="roll-orig" x1="0" x2="1">
          <stop offset="0" stopColor="#a78bfa" />
          <stop offset="1" stopColor="#7c3aed" />
        </linearGradient>
        <linearGradient id="roll-sugg" x1="0" x2="1">
          <stop offset="0" stopColor="#67e8f9" />
          <stop offset="1" stopColor="#06b6d4" />
        </linearGradient>
      </defs>
      {Array.from({ length: rows }, (_, i) => {
        const m = hi - i;
        const pc = pitchClass(m);
        const black = SHARP_NAMES[pc].includes("#");
        const inScale = scalePcs ? scalePcs.includes(pc) : true;
        return (
          <g key={m}>
            <rect x={0} y={i * rowH} width={W} height={rowH} fill={black ? "rgba(255,255,255,0.015)" : "rgba(255,255,255,0.035)"} />
            {scalePcs && inScale && <rect x={gutter} y={i * rowH} width={W - gutter} height={rowH} fill="rgba(139,92,246,0.05)" />}
            <line x1={0} x2={W} y1={i * rowH} y2={i * rowH} stroke="rgba(255,255,255,0.04)" />
            {(pc === 0 || rows <= 16) && (
              <text x={4} y={i * rowH + rowH / 2 + 3.5} fontSize={10} fill={pc === 0 ? "#94a3b8" : "#475569"} style={{ fontFamily: "var(--font-mono), ui-monospace, monospace" }}>
                {SHARP_NAMES[pc]}
                {pc === 0 ? Math.floor(m / 12) - 1 : ""}
              </text>
            )}
          </g>
        );
      })}
      {notes.map((n, i) => {
        const active = i === activeIndex;
        const sugg = n.kind === "suggested";
        const w = Math.max(6, x(n.start + n.duration) - x(n.start) - 2);
        return (
          <g key={i}>
            <rect
              x={x(n.start)}
              y={y(n.midi) + 1.5}
              width={w}
              height={Math.max(4, rowH - 3)}
              rx={Math.min(6, rowH / 2.5)}
              fill={sugg ? "url(#roll-sugg)" : "url(#roll-orig)"}
              opacity={activeIndex >= 0 && !active ? 0.55 : 1}
              stroke={active ? "#fff" : sugg ? "rgba(103,232,249,0.6)" : "rgba(196,181,253,0.4)"}
              strokeWidth={active ? 2 : 1}
              strokeDasharray={sugg ? "5 3" : undefined}
              style={{ filter: active ? "drop-shadow(0 0 8px rgba(167,139,250,0.9))" : undefined, transition: "opacity 120ms" }}
            />
            {w > 34 && rowH >= 11 && (
              <text x={x(n.start) + 6} y={y(n.midi) + rowH / 2 + 3.5} fontSize={Math.min(11, rowH - 2)} fill={sugg ? "#083344" : "#fff"} fontWeight={600} style={{ fontFamily: "var(--font-sans), system-ui, sans-serif" }}>
                {n.name}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
