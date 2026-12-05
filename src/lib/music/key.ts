// Key estimation with the Krumhansl–Schmuckler algorithm (Krumhansl–Kessler profiles),
// weighted by note duration, with a small tonic bonus for the final note.

import { pcName, pitchClass } from "./notes";
import type { DetectedNote, KeyCandidate, KeyEstimate, KeyMode } from "./types";

const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

// Keys conventionally spelled with flats
const FLAT_MAJOR = new Set([5, 10, 3, 8, 1]); // F Bb Eb Ab Db
const FLAT_MINOR = new Set([2, 7, 0, 5, 10, 3]); // Dm Gm Cm Fm Bbm Ebm

export function keyPrefersFlats(tonic: number, mode: KeyMode): boolean {
  return mode === "major" ? FLAT_MAJOR.has(tonic) : FLAT_MINOR.has(tonic);
}

export function keyName(tonic: number, mode: KeyMode): string {
  return `${pcName(tonic, keyPrefersFlats(tonic, mode))} ${mode}`;
}

function pearson(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0,
    da = 0,
    db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  if (da === 0 || db === 0) return 0;
  return num / Math.sqrt(da * db);
}

export function pitchClassHistogram(notes: DetectedNote[]): number[] {
  const hist = new Array(12).fill(0);
  notes.forEach((n, i) => {
    // sqrt duration so one very long note doesn't dominate; down-weight low-confidence detections
    const conf = 0.35 + 0.65 * Math.max(0, Math.min(1, n.confidence ?? 1));
    let w = Math.sqrt(Math.max(0.05, n.duration)) * conf;
    if (i === notes.length - 1) w *= 1.5; // melodies tend to end on the tonic
    if (i === 0) w *= 1.15;
    hist[pitchClass(n.midi)] += w;
  });
  return hist;
}

export function estimateKey(notes: DetectedNote[]): KeyEstimate | null {
  if (notes.length === 0) return null;
  const hist = pitchClassHistogram(notes);
  const candidates: KeyCandidate[] = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const mode of ["major", "minor"] as KeyMode[]) {
      const profile = mode === "major" ? MAJOR_PROFILE : MINOR_PROFILE;
      const rotated = profile.map((_, i) => profile[(i - tonic + 12) % 12]);
      candidates.push({ tonic, mode, name: keyName(tonic, mode), score: pearson(hist, rotated) });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  const second = candidates[1];
  const distinctPcs = hist.filter((v) => v > 0).length;

  // Confidence: blend absolute fit and separation from runner-up, penalise sparse data.
  const fit = Math.max(0, Math.min(1, (best.score - 0.3) / 0.6));
  const gap = Math.max(0, Math.min(1, (best.score - second.score) / 0.15));
  const coverage = Math.min(1, notes.length / 8) * Math.min(1, distinctPcs / 5);
  let confidence = (0.5 * fit + 0.5 * gap) * (0.4 + 0.6 * coverage);
  confidence = Math.round(Math.max(0.05, Math.min(0.97, confidence)) * 100) / 100;

  let reason: string | undefined;
  if (notes.length < 5) reason = "Only a few notes were detected — try humming a longer phrase.";
  else if (distinctPcs < 4) reason = "The melody uses very few different pitches, so several keys fit equally well.";
  else if (best.score - second.score < 0.04)
    reason = `${best.name} and ${second.name} fit almost equally well (they share most of their notes).`;

  const ambiguous = confidence < 0.55 || !!reason;
  return { best, alternatives: candidates.slice(1, 4), confidence, ambiguous, reason };
}

export function scaleOf(tonic: number, mode: KeyMode): number[] {
  const steps = mode === "major" ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
  return steps.map((s) => (tonic + s) % 12);
}

/** Parse "C major" / "F# minor" / "Bb minor" */
export function parseKeyName(name: string): { tonic: number; mode: KeyMode } | null {
  const m = /^([A-G])([#b]?)\s+(major|minor)$/.exec(name.trim());
  if (!m) return null;
  const letters: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let pc = letters[m[1]];
  if (m[2] === "#") pc++;
  if (m[2] === "b") pc--;
  return { tonic: (pc + 12) % 12, mode: m[3] as KeyMode };
}

export function relativeKey(tonic: number, mode: KeyMode): { tonic: number; mode: KeyMode; name: string } {
  const t = mode === "major" ? (tonic + 9) % 12 : (tonic + 3) % 12;
  const md: KeyMode = mode === "major" ? "minor" : "major";
  return { tonic: t, mode: md, name: keyName(t, md) };
}

const MAJOR_DEGREE_LABELS = ["1", "b2", "2", "b3", "3", "4", "#4", "5", "b6", "6", "b7", "7"];
const MINOR_DEGREE_LABELS = ["1", "b2", "2", "3", "#3", "4", "#4", "5", "6", "#6", "7", "#7"];

/** Scale-degree label of a note in a key ("1".."7", with accidentals for chromatic notes). */
export function scaleDegreeLabel(midi: number, tonic: number, mode: KeyMode): string {
  return (mode === "major" ? MAJOR_DEGREE_LABELS : MINOR_DEGREE_LABELS)[(pitchClass(midi) - tonic + 12) % 12];
}

export interface KeyExplanation {
  /** pitch-class weights normalised to 0..1 (index = pitch class) */
  histogram: number[];
  scalePcs: number[];
  usedPcs: number[];
  outOfScale: number[];
  tonicTriadShare: number;
  startsOnTonic: boolean;
  endsOnTonic: boolean;
  /** plain-language reasons, grounded in the user's actual notes */
  reasons: string[];
}

/** Explain, in terms of the user's own notes, why `best` beat the runner-up. */
export function explainKey(notes: DetectedNote[], estimate: KeyEstimate): KeyExplanation {
  const { best } = estimate;
  const flats = keyPrefersFlats(best.tonic, best.mode);
  const nm = (pc: number) => pcName(pc, flats);
  const hist = pitchClassHistogram(notes);
  const max = Math.max(...hist, 1e-9);
  const scale = scaleOf(best.tonic, best.mode);
  const used = hist.map((v, pc) => (v > 0 ? pc : -1)).filter((pc) => pc >= 0);
  const outOfScale = used.filter((pc) => !scale.includes(pc));
  const third = (best.tonic + (best.mode === "major" ? 4 : 3)) % 12;
  const triad = [best.tonic, third, (best.tonic + 7) % 12];
  let total = 0,
    triadDur = 0;
  for (const n of notes) {
    total += n.duration;
    if (triad.includes(pitchClass(n.midi))) triadDur += n.duration;
  }
  const first = notes.length ? pitchClass(notes[0].midi) : -1;
  const last = notes.length ? pitchClass(notes[notes.length - 1].midi) : -1;

  const reasons: string[] = [];
  const inScale = used.filter((pc) => scale.includes(pc));
  reasons.push(
    `${inScale.length} of the ${used.length} different notes you hummed (${used.map(nm).join(", ")}) belong to the ${best.name} scale` +
      (outOfScale.length ? `; ${outOfScale.map(nm).join(", ")} ${outOfScale.length === 1 ? "is" : "are"} outside it.` : "."),
  );
  if (first === best.tonic || last === best.tonic) {
    const where = first === best.tonic && last === best.tonic ? "starts and ends" : first === best.tonic ? "starts" : "ends";
    reasons.push(`It ${where} on ${nm(best.tonic)}, the home note (tonic) of ${best.name}.`);
  } else if (last >= 0) {
    reasons.push(`It ends on ${nm(last)} rather than the tonic ${nm(best.tonic)}, so the phrase may feel open-ended.`);
  }
  reasons.push(`Notes of the ${best.name} tonic chord (${triad.map(nm).join("–")}) fill ${Math.round((triadDur / Math.max(total, 1e-9)) * 100)}% of the melody's duration.`);

  const runner = estimate.alternatives[0];
  if (runner) {
    const runnerScale = scaleOf(runner.tonic, runner.mode);
    const distinguishing = [...scale.filter((p) => !runnerScale.includes(p)), ...runnerScale.filter((p) => !scale.includes(p))];
    if (!distinguishing.length) {
      reasons.push(`${runner.name} is the runner-up: it uses exactly the same notes (relative keys), so the deciding factor is which note feels like home.`);
    } else {
      const heard = distinguishing.filter((p) => used.includes(p));
      reasons.push(
        heard.length
          ? `${runner.name} is the runner-up; the notes that tell them apart are ${distinguishing.map(nm).join(" / ")}, and your melody uses ${heard.map(nm).join(", ")}.`
          : `${runner.name} is the runner-up; only ${distinguishing.map(nm).join(" / ")} would tell them apart, and your melody uses neither — so treat this as a best guess.`,
      );
    }
  }
  return {
    histogram: hist.map((v) => v / max),
    scalePcs: scale,
    usedPcs: used,
    outOfScale,
    tonicTriadShare: triadDur / Math.max(total, 1e-9),
    startsOnTonic: first === best.tonic,
    endsOnTonic: last === best.tonic,
    reasons,
  };
}
