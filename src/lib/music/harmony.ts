// Vocal harmony planner (pure music theory, no audio): chooses the notes for two backing-vocal
// lines from the selected chord progression and the detected melody.
//
// Rules, in order of importance:
//  • under each melody note, a harmony note comes from the chord sounding at that moment;
//    over a non-chord (passing) melody tone it may use a diatonic third/sixth instead;
//  • only consonant intervals against the melody (3rds, 6ths, P4, P5) — never 2nds, 7ths, tritones
//    or a doubling of the melody's own pitch class;
//  • smooth voice leading (Viterbi over the whole line): small steps preferred, leaps penalised,
//    parallel perfect fifths/octaves with the melody avoided;
//  • voices stay on their side of the melody (no crossing) inside a comfortable vocal range;
//  • the second voice prefers a different chord tone from the first (fuller triad).
// The rhythm matches the melody note-for-note, because harmony audio is rendered by
// pitch-shifting the user's own voice for each sung note.

import { keyPrefersFlats, scaleOf } from "./key";
import { noteChordIndices, parseChord } from "./chords";
import { midiToName, pitchClass } from "./notes";
import type { DetectedNote, KeyMode } from "./types";

export type VoicePosition = "above" | "below";

export interface HarmonyNote {
  midi: number;
  name: string;
  start: number;
  duration: number;
  /** signed semitones from the melody note it harmonises */
  shift: number;
  chord: string;
}

export interface HarmonyVoice {
  position: VoicePosition;
  notes: HarmonyNote[];
}

export interface VocalHarmonyPlan {
  voices: HarmonyVoice[];
  /** chord symbol sounding under each melody note */
  chordPerNote: string[];
}

export const HARMONY_RANGE = { low: 43, high: 84 }; // G2–C6: comfortable for pitch-shifted voices
const CONSONANT = [3, 4, 5, 7, 8, 9];
const THIRDS_SIXTHS = [3, 4, 8, 9];
// Prefer sweet 3rds, natural 4ths, and moderate shifts (3–5 st) over wide 8–9 st PSOLA stretches
// when both are valid chord tones.
const INTERVAL_COST: Record<number, number> = { 3: 0, 4: 0, 5: 0.35, 8: 0.42, 9: 0.45, 7: 0.55 };

/** A non-chord note a semitone or tritone away from any chord tone (e.g. B over F) sounds wrong. */
function clashesWithChord(pc: number, chordPcs: number[]): boolean {
  return chordPcs.some((c) => [1, 6, 11].includes((pc - c + 12) % 12));
}

function candidates(m: number, chordPcs: number[], scale: number[], position: VoicePosition): number[] {
  const sign = position === "above" ? 1 : -1;
  const inRange = (h: number) => h >= HARMONY_RANGE.low && h <= HARMONY_RANGE.high;
  const melodyIsChordTone = chordPcs.includes(pitchClass(m));
  const out = new Set<number>();
  for (const iv of CONSONANT) {
    const h = m + sign * iv;
    const pc = pitchClass(h);
    if (pc === pitchClass(m) || !inRange(h)) continue;
    if (chordPcs.includes(pc)) out.add(h); // chord tone: always a candidate
    else if (!melodyIsChordTone && THIRDS_SIXTHS.includes(iv) && scale.includes(pc) && !clashesWithChord(pc, chordPcs)) out.add(h); // diatonic 3rd/6th over a passing tone
  }
  if (!out.size) for (const iv of THIRDS_SIXTHS) if (scale.includes(pitchClass(m + sign * iv)) && inRange(m + sign * iv)) out.add(m + sign * iv);
  if (!out.size) out.add(m + sign * (position === "above" ? 4 : 3));
  return [...out];
}

function emitCost(h: number, m: number, chordPcs: number[]): number {
  return (INTERVAL_COST[Math.abs(h - m)] ?? 1) + (chordPcs.includes(pitchClass(h)) ? 0 : 0.8);
}

/**
 * Voice-leading cost: small motion is preferred, motion parallel to the melody (a stable 3rd/6th)
 * is rewarded, and only leaps larger than the melody's own leap are penalised. Holding a common
 * tone while the melody leaps would otherwise collapse both harmony voices onto one chord tone.
 */
function moveCost(hPrev: number, h: number, mPrev: number, m: number): number {
  const dh = h - hPrev;
  const dm = m - mPrev;
  const leap = Math.abs(dh);
  const allowed = Math.max(4, Math.abs(dm)) + 2;
  let c = 0.12 * leap + 0.1 * Math.abs(dh - dm);
  if (leap > allowed) c += 1.5 + 0.3 * (leap - allowed);
  if (leap > 9) c += 4; // never more than a major sixth in one step
  return c;
}

function parallelCost(hPrev: number, mPrev: number, h: number, m: number): number {
  if (m === mPrev) return 0;
  const a = Math.abs(hPrev - mPrev) % 12;
  const b = Math.abs(h - m) % 12;
  return (a === 7 && b === 7) || (a === 0 && b === 0) ? 1.2 : 0;
}

/** Penalise harsh dissonance (m2, M7, tritone) or pitch-class doubling between two harmony voices. */
function interVoiceCost(h: number, other: number): number {
  const pcDiff = Math.abs(h - other) % 12;
  if (pcDiff === 0) return 1.35; // prefer completing the triad with a third distinct chord tone
  if (pcDiff === 1 || pcDiff === 11) return 1.8; // minor 2nd / major 7th clash between backing voices
  if (pcDiff === 6) return 0.9; // tritone between backing voices
  return 0;
}

/** Viterbi over candidate notes for one voice. `avoid` = another voice's notes (fuller triad, no clashes or parallels). */
function planVoice(melody: number[], chordPcs: number[][], scale: number[], position: VoicePosition, avoid?: number[]): number[] {
  const cands = melody.map((m, i) => candidates(m, chordPcs[i], scale, position));
  const emit = (i: number, h: number) => emitCost(h, melody[i], chordPcs[i]) + (avoid ? interVoiceCost(h, avoid[i]) : 0);
  let cost = cands[0].map((h) => emit(0, h));
  const back: number[][] = [];
  for (let i = 1; i < melody.length; i++) {
    const next: number[] = [];
    const ptr: number[] = [];
    cands[i].forEach((h) => {
      let best = Infinity;
      let arg = 0;
      cands[i - 1].forEach((hp, j) => {
        const interPar = avoid ? parallelCost(hp, avoid[i - 1], h, avoid[i]) * 0.85 : 0;
        const c = cost[j] + moveCost(hp, h, melody[i - 1], melody[i]) + parallelCost(hp, melody[i - 1], h, melody[i]) + interPar;
        if (c < best) {
          best = c;
          arg = j;
        }
      });
      next.push(best + emit(i, h));
      ptr.push(arg);
    });
    cost = next;
    back.push(ptr);
  }
  let idx = cost.indexOf(Math.min(...cost));
  const path = [cands[melody.length - 1][idx]];
  for (let i = back.length - 1; i >= 0; i--) {
    idx = back[i][idx];
    path.unshift(cands[i][idx]);
  }
  return path;
}

export function planVocalHarmony(notes: DetectedNote[], chords: string[], tonic: number, mode: KeyMode, positions: VoicePosition[] = ["above", "below"]): VocalHarmonyPlan {
  if (!notes.length || !chords.length) return { voices: positions.map((position) => ({ position, notes: [] })), chordPerNote: [] };
  const parsed = chords.map((c) => parseChord(c));
  const idx = noteChordIndices(notes, chords.length);
  const chordPcs = idx.map((i) => parsed[i]?.pcs ?? scaleOf(tonic, mode));
  const chordPerNote = idx.map((i) => parsed[i]?.symbol ?? chords[i]);
  const scale = scaleOf(tonic, mode);
  const melody = notes.map((n) => n.midi);
  const flats = keyPrefersFlats(tonic, mode);
  const lines: number[][] = [];
  for (const position of positions) lines.push(planVoice(melody, chordPcs, scale, position, lines[0]));
  return {
    chordPerNote,
    voices: lines.map((line, v) => ({
      position: positions[v],
      // spell like the chord sounding underneath (Bb4 over a Bb chord, not A#4)
      notes: line.map((h, i) => ({ midi: h, name: midiToName(h, flats || /^[A-G]b/.test(chordPerNote[i])), start: notes[i].start, duration: notes[i].duration, shift: h - melody[i], chord: chordPerNote[i] })),
    })),
  };
}

/** Piecewise-constant pitch shift (semitones) for a voice at time t: the note sounding, else the nearest one. */
export function shiftAt(voice: HarmonyNote[], t: number): number {
  if (!voice.length) return 0;
  let best = voice[0];
  for (const n of voice) {
    if (t >= n.start && t < n.start + n.duration) return n.shift;
    if (n.start <= t) best = n;
  }
  return best.shift;
}

/**
 * Smooth pitch-shift curve for PSOLA rendering: exact target shift across the body of every note,
 * with a short raised-cosine glide (`rampSec`, default 24 ms) across connected/legato boundaries
 * where the harmony interval changes, eliminating artificial abrupt step glitches.
 */
export function smoothShiftAt(voice: HarmonyNote[], t: number, rampSec = 0.024): number {
  if (!voice.length) return 0;
  if (t <= voice[0].start) return voice[0].shift;
  const last = voice[voice.length - 1];
  if (t >= last.start + last.duration) return last.shift;

  for (let i = 0; i < voice.length; i++) {
    const cur = voice[i];
    const curEnd = cur.start + cur.duration;
    const next = voice[i + 1];
    if (t < curEnd) {
      // Near the end of `cur`, blend smoothly toward `next` if legato / close enough
      if (next && next.shift !== cur.shift) {
        const gap = Math.max(0, next.start - curEnd);
        if (gap < 0.06) {
          const half = Math.min(rampSec / 2, cur.duration * 0.25, next.duration * 0.25);
          const mid = (curEnd + next.start) / 2;
          if (t >= mid - half && half > 1e-4) {
            const u = Math.max(0, Math.min(1, (t - (mid - half)) / (2 * half)));
            const w = 0.5 - 0.5 * Math.cos(Math.PI * u);
            return cur.shift + (next.shift - cur.shift) * w;
          }
        }
      }
      // Near the start of `cur`, finish blending from `prev`
      const prev = voice[i - 1];
      if (prev && prev.shift !== cur.shift) {
        const prevEnd = prev.start + prev.duration;
        const gap = Math.max(0, cur.start - prevEnd);
        if (gap < 0.06) {
          const half = Math.min(rampSec / 2, prev.duration * 0.25, cur.duration * 0.25);
          const mid = (prevEnd + cur.start) / 2;
          if (t <= mid + half && half > 1e-4) {
            const u = Math.max(0, Math.min(1, (t - (mid - half)) / (2 * half)));
            const w = 0.5 - 0.5 * Math.cos(Math.PI * u);
            return prev.shift + (cur.shift - prev.shift) * w;
          }
        }
      }
      return cur.shift;
    }
    if (next && t < next.start) {
      // Inside a gap between `cur` and `next`: switch smoothly at the midpoint
      if (next.shift === cur.shift) return cur.shift;
      const mid = (curEnd + next.start) / 2;
      const half = Math.min(rampSec / 2, Math.max(0.005, (next.start - curEnd) / 2));
      if (t <= mid - half) return cur.shift;
      if (t >= mid + half) return next.shift;
      const u = (t - (mid - half)) / (2 * half);
      const w = 0.5 - 0.5 * Math.cos(Math.PI * u);
      return cur.shift + (next.shift - cur.shift) * w;
    }
  }
  return last.shift;
}
