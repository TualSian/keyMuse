"use client";

import { memo } from "react";
import { guitarFingering, guitarVoicing, pianoVoicing } from "@/lib/music/chords";

/**
 * Guitar chord box. Colours come from theme tokens (Tailwind fill/stroke classes) so the diagram
 * reads in both themes. With `fingers`, each dot shows the suggested finger (1 = index … 4 = pinky)
 * and barres are drawn as a bar.
 */
export const GuitarDiagram = memo(function GuitarDiagram({ chord, size = 92, fingers = false }: { chord: string; size?: number; fingers?: boolean }) {
  const v = guitarVoicing(chord);
  if (!v) return <div className="text-xs text-slate-500">No diagram</div>;
  const fing = fingers ? guitarFingering(v.frets) : null;
  const strings = 6;
  const frets = 4;
  const w = size;
  const h = size * 1.2;
  const padX = 12;
  const padTop = 18;
  const gx = (w - padX * 2) / (strings - 1);
  const gy = (h - padTop - 8) / frets;
  const base = v.baseFret;
  const r = Math.min(fingers ? 7 : 6, gx * (fingers ? 0.44 : 0.38));
  const label = `Guitar chord diagram for ${chord}: ${v.frets.map((f) => (f < 0 ? "x" : f)).join(" ")}${base > 1 ? `, starting at fret ${base}` : ""}`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
      {base === 1 ? (
        <rect x={padX - 1} y={padTop - 3} width={w - padX * 2 + 2} height={3} rx={1} className="fill-slate-300" />
      ) : (
        <text x={2} y={padTop + gy / 2 + 3} fontSize={9} className="fill-slate-400" style={{ fontFamily: "var(--font-mono), ui-monospace, monospace" }}>
          {base}fr
        </text>
      )}
      {Array.from({ length: frets + 1 }, (_, i) => (
        <line key={`f${i}`} x1={padX} x2={w - padX} y1={padTop + i * gy} y2={padTop + i * gy} className="stroke-contrast/25" />
      ))}
      {Array.from({ length: strings }, (_, i) => (
        <line key={`s${i}`} x1={padX + i * gx} x2={padX + i * gx} y1={padTop} y2={padTop + frets * gy} className="stroke-contrast/[0.35]" />
      ))}
      {fing?.barre && (
        <rect
          x={padX + fing.barre.from * gx - r}
          y={padTop + (fing.barre.fret - base + 0.5) * gy - r}
          width={(fing.barre.to - fing.barre.from) * gx + 2 * r}
          height={2 * r}
          rx={r}
          className="fill-muse-500"
        />
      )}
      {v.frets.map((f, s) => {
        const cx = padX + s * gx;
        if (f < 0)
          return (
            <text key={s} x={cx} y={padTop - 7} fontSize={9} textAnchor="middle" className="fill-slate-500">
              ×
            </text>
          );
        if (f === 0) return <circle key={s} cx={cx} cy={padTop - 9} r={3} fill="none" strokeWidth={1.2} className="stroke-slate-400" />;
        const cy = padTop + (f - base + 0.5) * gy;
        const finger = fing?.fingers[s];
        const onBarre = fing?.barre && f === fing.barre.fret && s >= fing.barre.from && s <= fing.barre.to;
        return (
          <g key={s}>
            {!onBarre && <circle cx={cx} cy={cy} r={r} className="fill-muse-500" />}
            {finger && (!onBarre || s === fing!.barre!.from) && (
              <text x={cx} y={cy + 3} fontSize={r * 1.25} fontWeight={700} textAnchor="middle" fill="#fff">
                {finger}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
});

export const PianoKeys = memo(function PianoKeys({ chord, midis, width = 150 }: { chord: string; midis?: number[]; width?: number }) {
  const notes = midis && midis.length ? midis : pianoVoicing(chord);
  if (!notes.length) return null;
  const startC = Math.floor(Math.min(...notes) / 12) * 12;
  const octaves = Math.max(...notes) - startC >= 12 ? 2 : 1;
  const whitePcs = [0, 2, 4, 5, 7, 9, 11];
  const blackPcs = [1, 3, 6, 8, 10];
  const whites: number[] = [];
  for (let o = 0; o < octaves; o++) whitePcs.forEach((p) => whites.push(startC + o * 12 + p));
  const ww = width / whites.length;
  const h = 56;
  const on = new Set(notes);
  return (
    <svg width={width} height={h} viewBox={`0 0 ${width} ${h}`} role="img" aria-label={`Piano voicing for ${chord}`}>
      {whites.map((m, i) => (
        <rect
          key={m}
          x={i * ww + 0.5}
          y={0.5}
          width={ww - 1}
          height={h - 1}
          rx={2}
          style={{ fill: on.has(m) ? "rgb(var(--piano-active-white))" : "rgb(var(--piano-white))" }}
          className="stroke-slate-600/50"
          strokeWidth={0.75}
        />
      ))}
      {Array.from({ length: octaves }, (_, o) =>
        blackPcs.map((p) => {
          const m = startC + o * 12 + p;
          const whiteIdx = o * 7 + whitePcs.filter((w) => w < p).length;
          return (
            <rect
              key={m}
              x={whiteIdx * ww - ww * 0.3}
              y={0}
              width={ww * 0.6}
              height={h * 0.6}
              rx={1.5}
              style={{ fill: on.has(m) ? "rgb(var(--piano-active-black))" : "rgb(var(--piano-black))" }}
            />
          );
        }),
      )}
    </svg>
  );
});
