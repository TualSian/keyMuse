// Pure tuner logic (no audio): which target note a frequency is being tuned to, and how far off it is.

import { freqToMidiFloat, midiToFreq, midiToName } from "./notes";

export const GUITAR_STANDARD = [
  { string: 6, name: "E2", midi: 40, freq: 82.41 },
  { string: 5, name: "A2", midi: 45, freq: 110.0 },
  { string: 4, name: "D3", midi: 50, freq: 146.83 },
  { string: 3, name: "G3", midi: 55, freq: 196.0 },
  { string: 2, name: "B3", midi: 59, freq: 246.94 },
  { string: 1, name: "E4", midi: 64, freq: 329.63 },
] as const;

export const IN_TUNE_CENTS = 5;
export const CLOSE_CENTS = 15;

export interface TunerTarget {
  midi: number; // target note
  name: string;
  cents: number; // deviation of the input from the target (+ = sharp)
  detected: string; // nearest chromatic note of the input itself
  far: boolean; // more than a semitone away from the target (e.g. wrong string)
}

/** Target for a measured frequency. Guitar mode snaps to the nearest open string (or a locked one). */
export function tunerTarget(freq: number, mode: "guitar" | "chromatic", lockedString: number | null = null): TunerTarget {
  const m = freqToMidiFloat(freq);
  let target: number;
  if (mode === "guitar") {
    target = lockedString !== null ? GUITAR_STANDARD[lockedString].midi : GUITAR_STANDARD.reduce((best, s) => (Math.abs(s.midi - m) < Math.abs(best - m) ? s.midi : best), GUITAR_STANDARD[0].midi as number);
  } else target = Math.round(m);
  const cents = 1200 * Math.log2(freq / midiToFreq(target));
  return { midi: target, name: midiToName(target), cents, detected: midiToName(Math.round(m)), far: Math.abs(cents) > 100 };
}

export function tuningState(cents: number): "in-tune" | "sharp" | "flat" {
  if (Math.abs(cents) <= IN_TUNE_CENTS) return "in-tune";
  return cents > 0 ? "sharp" : "flat";
}
