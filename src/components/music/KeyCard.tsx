"use client";

import { memo, useMemo } from "react";
import { explainKey, keyPrefersFlats, relativeKey, scaleOf } from "@/lib/music/key";
import { pcName } from "@/lib/music/notes";
import type { DetectedNote, KeyCandidate, KeyEstimate } from "@/lib/music/types";
import { IconAlert } from "../icons";

export function confidenceLabel(c: number) {
  if (c >= 0.75) return { text: "Strong", color: "from-emerald-400 to-glow-400", tone: "text-emerald-300" };
  if (c >= 0.5) return { text: "Moderate", color: "from-amber-300 to-muse-400", tone: "text-amber-300" };
  return { text: "Tentative", color: "from-rose-400 to-amber-300", tone: "text-rose-300" };
}

// Theme-token chart colours (validated WCAG contrast on both dark & light cards).
const IN_KEY = "rgb(var(--chart-in-key))";
const OUT_KEY = "rgb(var(--chart-out-key))";

function PitchHistogram({ hist, scalePcs, tonic, flats }: { hist: number[]; scalePcs: number[]; tonic: number; flats: boolean }) {
  const W = 300,
    H = 92,
    base = 70,
    colW = W / 12,
    barW = colW - 2; // 2px surface gap between bars
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="How long you hummed each note name. Notes in the key are violet, notes outside it are amber.">
        <line x1={0} x2={W} y1={base + 0.5} y2={base + 0.5} className="stroke-contrast/[0.15]" />
        {hist.map((v, pc) => {
          const inKey = scalePcs.includes(pc);
          const h = v > 0 ? Math.max(4, v * (base - 6)) : 0;
          const x = pc * colW + 1;
          const y = base - h;
          const r = Math.min(4, barW / 2, h / 2);
          const name = pcName(pc, flats);
          return (
            <g key={pc}>
              <title>{`${name}: ${v > 0 ? `${Math.round(v * 100)}% of the most-hummed note` : "not hummed"} · ${inKey ? "in the key" : "outside the key"}${pc === tonic ? " · tonic" : ""}`}</title>
              {/* generous hit target for hover */}
              <rect x={pc * colW} y={0} width={colW} height={H} fill="transparent" />
              {h > 0 && <path d={`M${x},${base} V${y + r} Q${x},${y} ${x + r},${y} H${x + barW - r} Q${x + barW},${y} ${x + barW},${y + r} V${base} Z`} fill={inKey ? IN_KEY : OUT_KEY} />}
              <text x={pc * colW + colW / 2} y={base + 12} fontSize={9} textAnchor="middle" className={pc === tonic ? "fill-slate-200" : inKey ? "fill-slate-400" : "fill-slate-500"} fontWeight={pc === tonic ? 700 : 400}>
                {name}
              </text>
              {!inKey && v > 0 && (
                <text x={pc * colW + colW / 2} y={base + 21} fontSize={8} textAnchor="middle" className="fill-slate-400">
                  ●
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-slate-400">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: IN_KEY }} /> in the key
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: OUT_KEY }} /> outside the key (●)
        </span>
        <span>bold = tonic</span>
      </div>
      <table className="sr-only">
        <caption>Time spent on each note name</caption>
        <thead>
          <tr>
            <th>Note</th>
            <th>Relative amount</th>
            <th>In key</th>
          </tr>
        </thead>
        <tbody>
          {hist.map((v, pc) => (
            <tr key={pc}>
              <td>{pcName(pc, flats)}</td>
              <td>{Math.round(v * 100)}%</td>
              <td>{scalePcs.includes(pc) ? "yes" : "no"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const KeyCard = memo(function KeyCard({
  estimate,
  notes,
  onChooseKey,
  onConfirm,
}: {
  estimate: KeyEstimate;
  notes: DetectedNote[];
  onChooseKey?: (k: KeyCandidate) => void;
  onConfirm?: () => void;
}) {
  const { best, alternatives, confidence, ambiguous, reason, confirmed, detected } = estimate;
  const conf = confidenceLabel(confidence);
  const flats = keyPrefersFlats(best.tonic, best.mode);
  const scale = scaleOf(best.tonic, best.mode).map((p) => pcName(p, flats));
  const rel = relativeKey(best.tonic, best.mode);
  const why = useMemo(() => explainKey(notes, estimate), [notes, estimate]);

  return (
    <div className="card card-pad flex h-full flex-col gap-4" data-testid="key-card">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="label">{confirmed ? "Your key" : "Likely key"}</span>
            {confirmed ? (
              <span className="chip border-emerald-400/30 py-0.5 text-[10px] text-emerald-300">✓ Confirmed by you</span>
            ) : (
              <span className="chip py-0.5 text-[10px]">Estimate</span>
            )}
          </div>
          <div className="mt-1 font-display text-4xl font-bold tracking-tight text-fg sm:text-5xl" data-testid="key-name">
            {pcName(best.tonic, flats)}
            <span className="ml-2 text-2xl font-semibold text-muse-300 sm:text-3xl">{best.mode}</span>
          </div>
          <div className="mt-1 text-xs text-slate-400">Relative {rel.mode}: {rel.name}</div>
        </div>
        <div className="text-right">
          {confirmed ? (
            <>
              <div className="label">Detector</div>
              <div className="mt-1 text-sm font-semibold text-slate-300">{detected && detected.name !== best.name ? `guessed ${detected.name}` : "agreed"}</div>
              <div className="text-xs text-slate-500">{Math.round(confidence * 100)}% confidence</div>
            </>
          ) : (
            <>
              <div className="label">Confidence</div>
              <div className={`mt-1 font-display text-2xl font-bold ${conf.tone}`}>{Math.round(confidence * 100)}%</div>
              <div className={`text-xs ${conf.tone}`}>{conf.text}</div>
            </>
          )}
        </div>
      </div>

      {!confirmed && (
        <div className="h-2 overflow-hidden rounded-full bg-contrast/[0.06]" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(confidence * 100)} aria-label="Key confidence">
          <div className={`h-full rounded-full bg-gradient-to-r ${conf.color} transition-all duration-700`} style={{ width: `${Math.round(confidence * 100)}%` }} />
        </div>
      )}

      <div className="flex flex-wrap gap-1.5" aria-label={`${best.name} scale`}>
        {scale.map((n, i) => (
          <span key={n} className={`rounded-md px-2 py-1 font-mono text-xs ${i === 0 ? "bg-muse-500/25 text-muse-200" : "bg-contrast/[0.05] text-slate-300"}`}>
            {n}
          </span>
        ))}
      </div>

      {!confirmed && ambiguous && (
        <div className="flex gap-2.5 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-3 text-xs leading-relaxed text-amber-200">
          <IconAlert size={16} className="mt-0.5 shrink-0 text-amber-300" />
          <span>{reason ?? "This melody could belong to more than one key."} Pick the key that sounds right below.</span>
        </div>
      )}

      <details className="group rounded-xl border border-contrast/[0.06] bg-ink-900/50 px-3 py-2">
        <summary className="cursor-pointer select-none text-sm font-medium text-slate-200 marker:text-muse-300">Why {best.name}?</summary>
        <div className="mt-3 flex flex-col gap-3">
          <PitchHistogram hist={why.histogram} scalePcs={why.scalePcs} tonic={best.tonic} flats={flats} />
          <ul className="flex flex-col gap-1.5">
            {why.reasons.map((r, i) => (
              <li key={i} className="flex gap-2 text-xs leading-relaxed text-slate-300">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muse-300" />
                {r}
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-slate-500">Method: duration-weighted pitch-class profile matched against the 24 Krumhansl–Kessler major/minor key profiles.</p>
        </div>
      </details>

      <div className="mt-auto flex flex-col gap-3">
        {!confirmed && onConfirm && (
          <button onClick={onConfirm} className="btn-ghost self-start border-emerald-400/30 text-emerald-200 hover:bg-emerald-400/10">
            ✓ Sounds right — confirm {best.name}
          </button>
        )}
        <div>
          <div className="label mb-2">{confirmed ? "Change key" : ambiguous ? "Also possible" : "Other candidates"}</div>
          <div className="flex flex-wrap gap-2">
            {alternatives.map((a) => (
              <button
                key={a.name}
                onClick={() => onChooseKey?.(a)}
                disabled={!onChooseKey}
                className="chip transition hover:border-muse-400/50 hover:text-fg disabled:cursor-default"
                title={`Profile correlation ${a.score.toFixed(2)} (best: ${best.score.toFixed(2)})`}
              >
                Use {a.name}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
});
