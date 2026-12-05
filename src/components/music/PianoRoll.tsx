"use client";

import { memo, useId } from "react";
import { pitchClass, SHARP_NAMES } from "@/lib/music/notes";

export interface RollNote {
  midi: number;
  start: number;
  duration: number;
  name: string;
  cents?: number;
  confidence?: number;
  kind?: "original" | "suggested";
}

/**
 * Interactive SVG piano-roll: time on x, pitch on y.
 * Highlights the active note + playback cursor during playback, exposes note confidence,
 * and allows clicking notes to audition / select them for inline editing.
 */
export const PianoRoll = memo(function PianoRoll({
  notes,
  activeIndex = -1,
  selectedIndex = -1,
  onSelectNote,
  height = 220,
  scalePcs,
}: {
  notes: RollNote[];
  activeIndex?: number;
  selectedIndex?: number;
  onSelectNote?: (index: number) => void;
  height?: number;
  scalePcs?: number[];
}) {
  const uid = useId().replace(/:/g, "");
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

  const activeNote = activeIndex >= 0 && activeIndex < notes.length ? notes[activeIndex] : null;
  const origGradId = `roll-orig-${uid}`;
  const suggGradId = `roll-sugg-${uid}`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full select-none" role="img" aria-label="Piano roll of detected notes" preserveAspectRatio="none" style={{ height }}>
      <defs>
        <linearGradient id={origGradId} x1="0" x2="1">
          <stop offset="0" style={{ stopColor: "rgb(var(--roll-orig-a))" }} />
          <stop offset="1" style={{ stopColor: "rgb(var(--roll-orig-b))" }} />
        </linearGradient>
        <linearGradient id={suggGradId} x1="0" x2="1">
          <stop offset="0" style={{ stopColor: "rgb(var(--roll-sugg-a))" }} />
          <stop offset="1" style={{ stopColor: "rgb(var(--roll-sugg-b))" }} />
        </linearGradient>
      </defs>
      {Array.from({ length: rows }, (_, i) => {
        const m = hi - i;
        const pc = pitchClass(m);
        const black = SHARP_NAMES[pc].includes("#");
        const inScale = scalePcs ? scalePcs.includes(pc) : true;
        return (
          <g key={m}>
            <rect x={0} y={i * rowH} width={W} height={rowH} className={black ? "fill-contrast/[0.02]" : "fill-contrast/[0.045]"} />
            {scalePcs && inScale && <rect x={gutter} y={i * rowH} width={W - gutter} height={rowH} className="fill-muse-500/[0.07]" />}
            <line x1={0} x2={W} y1={i * rowH} y2={i * rowH} className="stroke-contrast/[0.06]" />
            {(pc === 0 || rows <= 16) && (
              <text x={4} y={i * rowH + rowH / 2 + 3.5} fontSize={10} className={pc === 0 ? "fill-slate-400" : "fill-slate-600"} style={{ fontFamily: "var(--font-mono), ui-monospace, monospace" }}>
                {SHARP_NAMES[pc]}
                {pc === 0 ? Math.floor(m / 12) - 1 : ""}
              </text>
            )}
          </g>
        );
      })}
      {notes.map((n, i) => {
        const active = i === activeIndex;
        const selected = i === selectedIndex;
        const sugg = n.kind === "suggested";
        const lowConf = !sugg && typeof n.confidence === "number" && n.confidence < 0.8;
        const w = Math.max(6, x(n.start + n.duration) - x(n.start) - 2);
        const interactive = !!onSelectNote && !sugg;
        const confText = typeof n.confidence === "number" ? ` · ${Math.round(n.confidence * 100)}% confidence` : "";
        const centsText = typeof n.cents === "number" && Math.abs(n.cents) >= 3 ? ` · ${n.cents > 0 ? "+" : ""}${n.cents}¢` : "";
        return (
          <g
            key={i}
            onClick={interactive ? () => onSelectNote(i) : undefined}
            style={interactive ? { cursor: "pointer" } : undefined}
          >
            <title>{`${n.name} (${n.duration.toFixed(2)}s${centsText}${confText})${interactive ? " — click to hear or edit" : ""}`}</title>
            <rect
              x={x(n.start)}
              y={y(n.midi) + 1.5}
              width={w}
              height={Math.max(4, rowH - 3)}
              rx={Math.min(6, rowH / 2.5)}
              fill={sugg ? `url(#${suggGradId})` : `url(#${origGradId})`}
              opacity={activeIndex >= 0 && !active ? 0.55 : lowConf ? 0.78 : 1}
              style={{
                stroke: active || selected ? "rgb(var(--contrast))" : lowConf ? "rgb(var(--status-warn))" : sugg ? "rgb(var(--glow-300) / 0.65)" : "rgb(var(--muse-300) / 0.45)",
                filter: active ? "drop-shadow(0 0 8px rgb(var(--muse-400) / 0.9))" : undefined,
                transition: "opacity 120ms",
              }}
              strokeWidth={active || selected ? 2.2 : lowConf ? 1.5 : 1}
              strokeDasharray={sugg ? "5 3" : lowConf ? "3 2" : undefined}
            />
            {w > 34 && rowH >= 11 && (
              <text
                x={x(n.start) + 6}
                y={y(n.midi) + rowH / 2 + 3.5}
                fontSize={Math.min(11, rowH - 2)}
                style={{ fill: sugg ? "rgb(var(--roll-sugg-text))" : "rgb(var(--roll-orig-text))", fontFamily: "var(--font-sans), system-ui, sans-serif", pointerEvents: "none" }}
                fontWeight={600}
              >
                {n.name}
              </text>
            )}
          </g>
        );
      })}
      {activeNote && (
        <line
          x1={x(activeNote.start)}
          x2={x(activeNote.start)}
          y1={0}
          y2={H}
          style={{ stroke: "rgb(var(--contrast) / 0.75)", pointerEvents: "none" }}
          strokeWidth={2}
        />
      )}
    </svg>
  );
});
