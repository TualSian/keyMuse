// Basic pitch / note utilities. Pure functions — safe for server, browser and tests.

export const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
export const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;

export const A4_FREQ = 440;

export function freqToMidiFloat(freq: number, a4 = A4_FREQ): number {
  return 69 + 12 * Math.log2(freq / a4);
}

export function midiToFreq(midi: number, a4 = A4_FREQ): number {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

export function pitchClass(midi: number): number {
  return ((Math.round(midi) % 12) + 12) % 12;
}

export function midiToName(midi: number, preferFlats = false): string {
  const m = Math.round(midi);
  const names = preferFlats ? FLAT_NAMES : SHARP_NAMES;
  const octave = Math.floor(m / 12) - 1;
  return `${names[pitchClass(m)]}${octave}`;
}

export function pcName(pc: number, preferFlats = false): string {
  return (preferFlats ? FLAT_NAMES : SHARP_NAMES)[((pc % 12) + 12) % 12];
}

const NOTE_RE = /^([A-Ga-g])([#b]?)(-?\d)$/;
const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Parse "C#4", "Bb3" etc. into a MIDI number. Returns null when invalid. */
export function nameToMidi(name: string): number | null {
  const m = NOTE_RE.exec(name.trim());
  if (!m) return null;
  const letter = m[1].toUpperCase();
  let pc = LETTER_PC[letter];
  if (m[2] === "#") pc += 1;
  if (m[2] === "b") pc -= 1;
  const octave = parseInt(m[3], 10);
  const midi = (octave + 1) * 12 + pc;
  if (midi < 12 || midi > 120) return null;
  return midi;
}

/** Parse a pitch-class name like "C#", "Eb", "c" into 0-11. */
export function parsePitchClass(name: string): number | null {
  const m = /^([A-Ga-g])([#b]?)$/.exec(name.trim());
  if (!m) return null;
  let pc = LETTER_PC[m[1].toUpperCase()];
  if (m[2] === "#") pc += 1;
  if (m[2] === "b") pc -= 1;
  return (pc + 12) % 12;
}

export function centsOff(freq: number, targetMidi: number): number {
  return 1200 * Math.log2(freq / midiToFreq(targetMidi));
}

export const INTERVAL_NAMES: Record<number, string> = {
  0: "unison",
  1: "minor 2nd",
  2: "major 2nd",
  3: "minor 3rd",
  4: "major 3rd",
  5: "perfect 4th",
  6: "tritone",
  7: "perfect 5th",
  8: "minor 6th",
  9: "major 6th",
  10: "minor 7th",
  11: "major 7th",
  12: "octave",
};

export function intervalName(semitones: number): string {
  const abs = Math.abs(semitones);
  if (abs <= 12) return INTERVAL_NAMES[abs];
  return `${INTERVAL_NAMES[abs % 12] ?? ""} + ${Math.floor(abs / 12)} oct`;
}
