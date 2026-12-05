"use client";

import { guitarVoicing, pianoVoicing } from "@/lib/music/chords";

export function GuitarDiagram({ chord, size = 92 }: { chord: string; size?: number }) {
  const v = guitarVoicing(chord);
  if (!v) return <div className="text-xs text-slate-500">No diagram</div>;
  const strings = 6;
  const frets = 4;
  const w = size;
  const h = size * 1.2;
  const padX = 12;
  const padTop = 18;
  const gx = (w - padX * 2) / (strings - 1);
  const gy = (h - padTop - 8) / frets;
  const base = v.baseFret;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Guitar chord diagram for ${chord}`}>
      {base === 1 ? (
        <rect x={padX - 1} y={padTop - 3} width={w - padX * 2 + 2} height={3} fill="#e2e8f0" rx={1} />
      ) : (
        <text x={2} y={padTop + gy / 2 + 3} fontSize={9} fill="#94a3b8" style={{ fontFamily: "var(--font-mono), ui-monospace, monospace" }}>
          {base}fr
        </text>
      )}
      {Array.from({ length: frets + 1 }, (_, i) => (
        <line key={`f${i}`} x1={padX} x2={w - padX} y1={padTop + i * gy} y2={padTop + i * gy} stroke="rgba(255,255,255,0.25)" />
      ))}
      {Array.from({ length: strings }, (_, i) => (
        <line key={`s${i}`} x1={padX + i * gx} x2={padX + i * gx} y1={padTop} y2={padTop + frets * gy} stroke="rgba(255,255,255,0.35)" />
      ))}
      {v.frets.map((f, s) => {
        const cx = padX + s * gx;
        if (f < 0)
          return (
            <text key={s} x={cx} y={padTop - 7} fontSize={9} fill="#64748b" textAnchor="middle">
              ×
            </text>
          );
        if (f === 0) return <circle key={s} cx={cx} cy={padTop - 9} r={3} fill="none" stroke="#94a3b8" strokeWidth={1.2} />;
        const rel = f - base + 1;
        return <circle key={s} cx={cx} cy={padTop + (rel - 0.5) * gy} r={Math.min(6, gx * 0.38)} fill="#a78bfa" />;
      })}
    </svg>
  );
}

export function PianoKeys({ chord, width = 150 }: { chord: string; width?: number }) {
  const notes = pianoVoicing(chord);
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
        <rect key={m} x={i * ww + 0.5} y={0.5} width={ww - 1} height={h - 1} rx={2} fill={on.has(m) ? "#a78bfa" : "#e2e8f0"} />
      ))}
      {Array.from({ length: octaves }, (_, o) =>
        blackPcs.map((p) => {
          const m = startC + o * 12 + p;
          const whiteIdx = o * 7 + whitePcs.filter((w) => w < p).length;
          return <rect key={m} x={whiteIdx * ww - ww * 0.3} y={0} width={ww * 0.6} height={h * 0.6} rx={1.5} fill={on.has(m) ? "#22d3ee" : "#0f172a"} />;
        }),
      )}
    </svg>
  );
}
