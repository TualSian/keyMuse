// Deterministic chord engine: chord parsing, diatonic harmony, Roman-numeral analysis,
// guitar/piano voicings and rule-based harmonisation of a monophonic melody.

import { keyPrefersFlats, scaleOf } from "./key";
import { midiToName, pcName, pitchClass } from "./notes";
import type { ChordProgression, DetectedNote, KeyMode } from "./types";

export const QUALITY_INTERVALS: Record<string, number[]> = {
  "": [0, 4, 7],
  m: [0, 3, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  "5": [0, 7],
  "7": [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  m7b5: [0, 3, 6, 10],
  dim7: [0, 3, 6, 9],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  "7sus4": [0, 5, 7, 10],
  add9: [0, 4, 7, 14],
  madd9: [0, 3, 7, 14],
  "6": [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  "9": [0, 4, 7, 10, 14],
  mmaj7: [0, 3, 7, 11],
};

/** Qualities the engine can voice and analyse — also given to Gemini as the allowed vocabulary. */
export const SUPPORTED_QUALITIES = Object.keys(QUALITY_INTERVALS);

const QUALITY_ALIASES: Record<string, string> = {
  "": "",
  M: "",
  maj: "",
  major: "",
  m: "m",
  min: "m",
  minor: "m",
  "-": "m",
  dim: "dim",
  "°": "dim",
  o: "dim",
  aug: "aug",
  "+": "aug",
  "5": "5",
  "7": "7",
  dom7: "7",
  maj7: "maj7",
  M7: "maj7",
  "Δ": "maj7",
  "Δ7": "maj7",
  m7: "m7",
  min7: "m7",
  "-7": "m7",
  m7b5: "m7b5",
  "ø": "m7b5",
  "ø7": "m7b5",
  dim7: "dim7",
  "°7": "dim7",
  o7: "dim7",
  sus2: "sus2",
  sus4: "sus4",
  sus: "sus4",
  "7sus4": "7sus4",
  "7sus": "7sus4",
  add9: "add9",
  add2: "add9",
  madd9: "madd9",
  "m(add9)": "madd9",
  "6": "6",
  m6: "m6",
  "9": "9",
  mmaj7: "mmaj7",
  mMaj7: "mmaj7",
  mM7: "mmaj7",
  "m(maj7)": "mmaj7",
};

// Extended / altered chords are simplified to the nearest supported quality instead of being
// dropped, so a progression keeps its length and harmonic meaning.
const SIMPLIFY: [RegExp, string][] = [
  [/^(maj|M|Δ)(9|11|13)$/, "maj7"],
  [/^(m|min|-)(9|11|13)$/, "m7"],
  [/^(11|13)$/, "7"],
  [/^(7|9)(b9|#9|b5|#5|#11|b13|alt|sus)$/, "7"],
  [/^(7)?(b9|#9|#11|b13|alt)$/, "7"],
  [/^(6\/9|69)$/, "6"],
  [/^m(6\/9|69)$/, "m6"],
  [/^(aug7|\+7|7\+)$/, "7"],
  [/^(m|min)(add2|add9)$/, "madd9"],
  [/^(sus2sus4|sus24)$/, "sus4"],
];

export interface ParsedChord {
  symbol: string; // normalised symbol, e.g. "F#m7"
  root: number;
  quality: string;
  bass: number | null;
  pcs: number[];
  /** set when an unsupported extension was simplified (e.g. "maj9" → "maj7") */
  simplifiedFrom?: string;
}

const CHORD_RE = /^([A-G])([#b♯♭]?)([^/]*)(?:\/([A-G])([#b♯♭]?))?$/;

function accidental(pc: number, acc: string): number {
  if (acc === "#" || acc === "♯") return pc + 1;
  if (acc === "b" || acc === "♭") return pc - 1;
  return pc;
}

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const asciiAcc = (a: string) => (a === "♯" ? "#" : a === "♭" ? "b" : a);

export function parseChord(input: string): ParsedChord | null {
  if (typeof input !== "string" || input.length > 16) return null;
  const s = input.trim().replace(/\s+/g, "");
  const m = CHORD_RE.exec(s);
  if (!m) return null;
  const root = (accidental(LETTERS[m[1]], m[2]) + 12) % 12;
  let q = QUALITY_ALIASES[m[3]];
  let simplifiedFrom: string | undefined;
  if (q === undefined) {
    const hit = SIMPLIFY.find(([re]) => re.test(m[3]));
    if (!hit) return null;
    q = hit[1];
    simplifiedFrom = m[3];
  }
  const bass = m[4] ? (accidental(LETTERS[m[4]], m[5]) + 12) % 12 : null;
  const pcs = QUALITY_INTERVALS[q].map((i) => (root + i) % 12);
  const rootName = m[1] + asciiAcc(m[2]);
  const bassName = m[4] ? m[4] + asciiAcc(m[5]) : "";
  return { symbol: `${rootName}${q}${bassName && bass !== root ? "/" + bassName : ""}`, root, quality: q, bass: bass === root ? null : bass, pcs, simplifiedFrom };
}

export function chordSymbol(root: number, quality: string, preferFlats = false): string {
  return `${pcName(root, preferFlats)}${quality}`;
}

// ---------- Diatonic harmony & Roman numerals ----------

export interface DiatonicChord {
  degree: number; // 0..6
  roman: string;
  symbol: string;
  root: number;
  quality: string;
}

const MAJOR_TRIADS = ["", "m", "m", "", "", "m", "dim"];
const MINOR_TRIADS = ["m", "dim", "", "m", "m", "", ""];
const MAJOR_SEVENTHS = ["maj7", "m7", "m7", "maj7", "7", "m7", "m7b5"];
const MINOR_SEVENTHS = ["m7", "m7b5", "maj7", "m7", "m7", "maj7", "7"];
const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];
const MINOR_STEPS = [0, 2, 3, 5, 7, 8, 10];
const NUMERALS = ["I", "II", "III", "IV", "V", "VI", "VII"];

// semitones above the tonic → [scale-degree index, accidental]
const MAJOR_DEGREE: Record<number, [number, string]> = {
  0: [0, ""], 1: [1, "b"], 2: [1, ""], 3: [2, "b"], 4: [2, ""], 5: [3, ""],
  6: [3, "#"], 7: [4, ""], 8: [5, "b"], 9: [5, ""], 10: [6, "b"], 11: [6, ""],
};
const MINOR_DEGREE: Record<number, [number, string]> = {
  0: [0, ""], 1: [1, "b"], 2: [1, ""], 3: [2, ""], 4: [2, "#"], 5: [3, ""],
  6: [3, "#"], 7: [4, ""], 8: [5, ""], 9: [5, "#"], 10: [6, ""], 11: [6, ""], // 11 = leading tone (vii°)
};

const MINORISH = new Set(["m", "dim", "m7", "m7b5", "dim7", "m6", "madd9", "mmaj7"]);
const ROMAN_SUFFIX: Record<string, string> = {
  "": "", m: "", dim: "°", aug: "+", "5": "5", "7": "7", maj7: "maj7", m7: "7", m7b5: "ø7", dim7: "°7",
  sus2: "sus2", sus4: "sus4", "7sus4": "7sus4", add9: "add9", madd9: "add9", "6": "6", m6: "6", "9": "9", mmaj7: "maj7",
};

/** Roman numeral for a chord in a key, computed from music theory (never trusted from AI). */
export function romanNumeral(symbol: string, tonic: number, mode: KeyMode): string {
  const ch = parseChord(symbol);
  if (!ch) return "?";
  const [idx, acc] = (mode === "major" ? MAJOR_DEGREE : MINOR_DEGREE)[(ch.root - tonic + 12) % 12];
  let numeral = NUMERALS[idx];
  if (MINORISH.has(ch.quality)) numeral = numeral.toLowerCase();
  const bass = ch.bass !== null ? `/${pcName(ch.bass, keyPrefersFlats(tonic, mode))}` : "";
  return `${acc}${numeral}${ROMAN_SUFFIX[ch.quality] ?? ""}${bass}`;
}

/** True when every chord tone belongs to the key (minor keys also allow the raised 7th of harmonic minor). */
export function isDiatonic(symbol: string, tonic: number, mode: KeyMode): boolean {
  const ch = parseChord(symbol);
  if (!ch) return false;
  const natural = scaleOf(tonic, mode);
  const tones = ch.bass !== null ? [...ch.pcs, ch.bass] : ch.pcs;
  if (tones.every((p) => natural.includes(p))) return true;
  if (mode === "minor") {
    const harmonic = natural.map((p) => (p === (tonic + 10) % 12 ? (tonic + 11) % 12 : p));
    return tones.every((p) => harmonic.includes(p));
  }
  return false;
}

export function analyzeProgression(chords: string[], tonic: number, mode: KeyMode) {
  return {
    romans: chords.map((c) => romanNumeral(c, tonic, mode)),
    diatonic: chords.map((c) => isDiatonic(c, tonic, mode)),
  };
}

export function diatonicChords(tonic: number, mode: KeyMode, sevenths = false): DiatonicChord[] {
  const steps = mode === "major" ? MAJOR_STEPS : MINOR_STEPS;
  const qualities = mode === "major" ? (sevenths ? MAJOR_SEVENTHS : MAJOR_TRIADS) : sevenths ? MINOR_SEVENTHS : MINOR_TRIADS;
  const flats = keyPrefersFlats(tonic, mode);
  return steps.map((s, i) => {
    const root = (tonic + s) % 12;
    const symbol = chordSymbol(root, qualities[i], flats);
    return { degree: i, roman: romanNumeral(symbol, tonic, mode), symbol, root, quality: qualities[i] };
  });
}

// ---------- Voicings ----------

export interface GuitarVoicing {
  frets: number[]; // low E → high e, -1 = muted
  baseFret: number; // 1 = open position
}

const OPEN_SHAPES: Record<string, number[]> = {
  C: [-1, 3, 2, 0, 1, 0],
  D: [-1, -1, 0, 2, 3, 2],
  E: [0, 2, 2, 1, 0, 0],
  F: [1, 3, 3, 2, 1, 1],
  G: [3, 2, 0, 0, 0, 3],
  A: [-1, 0, 2, 2, 2, 0],
  Am: [-1, 0, 2, 2, 1, 0],
  Dm: [-1, -1, 0, 2, 3, 1],
  Em: [0, 2, 2, 0, 0, 0],
  C7: [-1, 3, 2, 3, 1, 0],
  D7: [-1, -1, 0, 2, 1, 2],
  E7: [0, 2, 0, 1, 0, 0],
  G7: [3, 2, 0, 0, 0, 1],
  A7: [-1, 0, 2, 0, 2, 0],
  B7: [-1, 2, 1, 2, 0, 2],
  Am7: [-1, 0, 2, 0, 1, 0],
  Em7: [0, 2, 0, 0, 0, 0],
  Dm7: [-1, -1, 0, 2, 1, 1],
  Cmaj7: [-1, 3, 2, 0, 0, 0],
  Fmaj7: [-1, -1, 3, 2, 1, 0],
  Gmaj7: [3, 2, 0, 0, 0, 2],
  Amaj7: [-1, 0, 2, 1, 2, 0],
  Dmaj7: [-1, -1, 0, 2, 2, 2],
  Emaj7: [0, 2, 1, 1, 0, 0],
  Asus2: [-1, 0, 2, 2, 0, 0],
  Asus4: [-1, 0, 2, 2, 3, 0],
  Dsus2: [-1, -1, 0, 2, 3, 0],
  Dsus4: [-1, -1, 0, 2, 3, 3],
  Esus4: [0, 2, 2, 2, 0, 0],
  Cadd9: [-1, 3, 2, 0, 3, 0],
  Amadd9: [-1, 0, 2, 4, 1, 0],
};

// Movable shapes relative to the barre fret.
const E_SHAPES: Record<string, number[]> = {
  "": [0, 2, 2, 1, 0, 0],
  m: [0, 2, 2, 0, 0, 0],
  "5": [0, 2, 2, -1, -1, -1],
  "7": [0, 2, 0, 1, 0, 0],
  m7: [0, 2, 0, 0, 0, 0],
  maj7: [0, -1, 1, 1, 0, -1],
  sus4: [0, 2, 2, 2, 0, 0],
  "7sus4": [0, 2, 0, 2, 0, 0],
};
const A_SHAPES: Record<string, number[]> = {
  "": [-1, 0, 2, 2, 2, 0],
  m: [-1, 0, 2, 2, 1, 0],
  "5": [-1, 0, 2, 2, -1, -1],
  "7": [-1, 0, 2, 0, 2, 0],
  m7: [-1, 0, 2, 0, 1, 0],
  maj7: [-1, 0, 2, 1, 2, 0],
  sus2: [-1, 0, 2, 2, 0, 0],
  sus4: [-1, 0, 2, 2, 3, 0],
  "7sus4": [-1, 0, 2, 0, 3, 0],
  dim: [-1, 0, 1, 2, 1, -1],
  m7b5: [-1, 0, 1, 0, 1, -1],
  dim7: [-1, 0, 1, 2, 1, 2],
  aug: [-1, 0, 3, 2, 2, 1],
  "6": [-1, 0, 2, 2, 2, 2],
  m6: [-1, 0, 2, 2, 1, 2],
  add9: [-1, 0, 2, 4, 2, 0],
  madd9: [-1, 0, 2, 4, 1, 0],
  "9": [-1, 0, 2, 0, 2, 2],
  mmaj7: [-1, 0, 2, 1, 1, 0],
};
const FALLBACK_QUALITY: Record<string, string> = { add9: "", madd9: "m", "6": "", "9": "7", m6: "m", mmaj7: "m", aug: "", "7sus4": "sus4" };
const OPEN_STRING_MIDI = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4

function finishVoicing(frets: number[]): GuitarVoicing {
  const pressed = frets.filter((f) => f > 0);
  const max = pressed.length ? Math.max(...pressed) : 0;
  const min = pressed.length ? Math.min(...pressed) : 1;
  return { frets, baseFret: max > 4 ? min : 1 };
}

/** Put the slash-chord bass note on the lowest sounding string (e.g. C/E → 032010, G/B → x20003). */
function applyBass(frets: number[], bass: number): number[] {
  const sounding = frets.map((f, s) => (f < 0 ? null : OPEN_STRING_MIDI[s] + f));
  const lowest = sounding.findIndex((m) => m !== null);
  if (lowest >= 0 && pitchClass(sounding[lowest] as number) === bass) return frets;
  const pressed = frets.filter((f) => f > 0);
  const lo = pressed.length ? Math.min(...pressed) : 0;
  const hi = pressed.length ? Math.max(...pressed) : 3;
  for (const s of [0, 1]) {
    for (const f of [(bass - (OPEN_STRING_MIDI[s] % 12) + 12) % 12, ((bass - (OPEN_STRING_MIDI[s] % 12) + 12) % 12) + 12]) {
      const playable = f === 0 || (f >= lo - 1 && f <= hi + 1);
      const higherStringsOk = sounding.every((m, k) => k <= s || m === null || m > OPEN_STRING_MIDI[s] + f);
      if (playable && higherStringsOk) {
        const out = [...frets];
        out[s] = f;
        for (let k = 0; k < s; k++) out[k] = -1;
        return out;
      }
    }
  }
  // fall back: mute strings below the first string that already plays the bass note
  const first = sounding.findIndex((m) => m !== null && pitchClass(m) === bass);
  if (first > 0 && sounding.slice(first).filter((m) => m !== null).length >= 3) return frets.map((f, k) => (k < first ? -1 : f));
  return frets;
}

export function guitarVoicing(symbol: string): GuitarVoicing | null {
  const chord = parseChord(symbol);
  if (!chord) return null;
  const sharpName = chordSymbol(chord.root, chord.quality, false);
  const flatName = chordSymbol(chord.root, chord.quality, true);
  const open = OPEN_SHAPES[sharpName] ?? OPEN_SHAPES[flatName];
  let frets: number[] | null = open ? [...open] : null;

  if (!frets) {
    const eFret = (chord.root - 4 + 12) % 12;
    const aFret = (chord.root - 9 + 12) % 12;
    const pick = (q: string): number[] | null => {
      const opts: { shape: number[]; fret: number }[] = [];
      if (E_SHAPES[q]) opts.push({ shape: E_SHAPES[q], fret: eFret === 0 ? 12 : eFret });
      if (A_SHAPES[q]) opts.push({ shape: A_SHAPES[q], fret: aFret === 0 ? 12 : aFret });
      if (!opts.length) return null;
      opts.sort((a, b) => a.fret - b.fret);
      const { shape, fret } = opts[0];
      return shape.map((s) => (s < 0 ? -1 : s + fret));
    };
    frets = pick(chord.quality) ?? pick(FALLBACK_QUALITY[chord.quality] ?? "");
  }
  if (!frets) return null;
  if (chord.bass !== null) frets = applyBass(frets, chord.bass);
  return finishVoicing(frets);
}

/** Piano voicing in a comfortable middle register (MIDI numbers), bass note first for slash chords. */
export function pianoVoicing(symbol: string): number[] {
  const chord = parseChord(symbol);
  if (!chord) return [];
  let root = 60 + chord.root;
  if (chord.root >= 7) root -= 12;
  const notes = QUALITY_INTERVALS[chord.quality].map((i) => root + i);
  if (chord.bass !== null) {
    let bass = 48 + chord.bass;
    if (bass >= root) bass -= 12;
    notes.unshift(bass);
  }
  return notes;
}

/** Human-readable piano voicing, e.g. "Bb3 D4 F4". */
export function pianoVoicingNames(symbol: string): string {
  const flats = /^[A-G]b/.test(symbol.trim());
  return pianoVoicing(symbol)
    .map((m) => midiToName(m, flats))
    .join(" ");
}

// ---------- Rule-based harmonisation ----------

export function splitMelody(notes: DetectedNote[], parts: number): DetectedNote[][] {
  if (!notes.length) return [];
  const start = notes[0].start;
  const end = notes[notes.length - 1].start + notes[notes.length - 1].duration;
  const span = Math.max(0.001, end - start);
  const chunks: DetectedNote[][] = Array.from({ length: parts }, () => []);
  for (const n of notes) {
    const mid = n.start + n.duration / 2;
    const idx = Math.min(parts - 1, Math.floor(((mid - start) / span) * parts));
    chunks[idx].push(n);
  }
  return chunks;
}

function coverage(chunk: DetectedNote[], pcs: number[]): number | null {
  if (!chunk.length) return null;
  let total = 0,
    hit = 0;
  for (const n of chunk) {
    const w = Math.max(0.05, n.duration);
    total += w;
    if (pcs.includes(pitchClass(n.midi))) hit += w;
  }
  return hit / total;
}

/** Fraction (0..1) of melody duration that are chord tones under the progression. */
export function progressionFit(notes: DetectedNote[], chords: string[]): number {
  if (!notes.length || !chords.length) return 0;
  const chunks = splitMelody(notes, chords.length);
  let sum = 0,
    count = 0;
  chunks.forEach((c, i) => {
    const parsed = parseChord(chords[i]);
    if (!parsed) return;
    const cov = coverage(c, parsed.pcs);
    if (cov !== null) {
      sum += cov;
      count++;
    }
  });
  return count ? sum / count : 0;
}

interface Template {
  name: string;
  degrees: number[];
  qualityOverride?: Record<number, string>;
  sevenths?: boolean;
  mood: string;
  difficulty: "beginner" | "intermediate" | "advanced";
  blurb: string;
}

const MAJOR_TEMPLATES: Template[] = [
  { name: "Pop Anthem", degrees: [0, 4, 5, 3], mood: "Uplifting, anthemic", difficulty: "beginner", blurb: "The I–V–vi–IV loop behind countless pop songs." },
  { name: "Fifties Doo-Wop", degrees: [0, 5, 3, 4], mood: "Nostalgic, warm", difficulty: "beginner", blurb: "I–vi–IV–V, the classic 1950s ballad turnaround." },
  { name: "Folk Foundation", degrees: [0, 3, 4, 0], mood: "Bright, simple, grounded", difficulty: "beginner", blurb: "I–IV–V–I uses the three primary chords and resolves home." },
  { name: "Heartfelt Turn", degrees: [5, 3, 0, 4], mood: "Emotional, bittersweet", difficulty: "beginner", blurb: "vi–IV–I–V starts on the relative minor for a wistful colour." },
  { name: "Smooth Jazz Cadence", degrees: [1, 4, 0, 0], sevenths: true, mood: "Smooth, sophisticated", difficulty: "intermediate", blurb: "ii7–V7–Imaj7, the cornerstone of jazz harmony." },
  { name: "Gentle Lift", degrees: [0, 2, 3, 4], mood: "Hopeful, rising", difficulty: "intermediate", blurb: "I–iii–IV–V climbs steadily towards the dominant." },
];

const MINOR_TEMPLATES: Template[] = [
  { name: "Epic Minor", degrees: [0, 5, 2, 6], mood: "Cinematic, powerful", difficulty: "beginner", blurb: "i–VI–III–VII, heard in film scores and rock anthems." },
  { name: "Aeolian Drift", degrees: [0, 6, 5, 6], mood: "Moody, hypnotic", difficulty: "beginner", blurb: "i–VII–VI–VII rocks gently between neighbouring chords." },
  { name: "Dark Ballad", degrees: [0, 3, 6, 2], mood: "Melancholic, reflective", difficulty: "beginner", blurb: "i–iv–VII–III moves through the minor key's warmest chords." },
  { name: "Classical Minor", degrees: [0, 3, 4, 0], qualityOverride: { 4: "" }, mood: "Dramatic, tense then resolved", difficulty: "intermediate", blurb: "i–iv–V–i borrows a major V (harmonic minor) for a strong pull home." },
  { name: "Andalusian Cadence", degrees: [0, 6, 5, 4], qualityOverride: { 4: "" }, mood: "Spanish, fiery", difficulty: "intermediate", blurb: "i–VII–VI–V descends step by step, a flamenco favourite." },
];

function templateChords(tonic: number, mode: KeyMode, t: Template): { chords: string[]; romans: string[] } {
  const dia = diatonicChords(tonic, mode, !!t.sevenths);
  const flats = keyPrefersFlats(tonic, mode);
  const chords = t.degrees.map((d) => {
    const override = t.qualityOverride?.[d];
    return override !== undefined ? chordSymbol(dia[d].root, override, flats) : dia[d].symbol;
  });
  return { chords, romans: chords.map((c) => romanNumeral(c, tonic, mode)) };
}

interface Candidate {
  symbol: string;
  root: number;
  quality: string;
  degree: number; // 0..6 scale degree of the root
  pcs: number[];
  penalty: number;
}

// Harmonic function of each scale degree: T = tonic, S = subdominant (pre-dominant), D = dominant.
const FUNCTION: Record<KeyMode, string[]> = {
  major: ["T", "S", "T", "S", "D", "T", "D"],
  minor: ["T", "S", "T", "S", "D", "S", "D"],
};

/**
 * Melody-aware harmonisation by dynamic programming (Viterbi): choose one diatonic chord per
 * melody segment maximising chord-tone coverage PLUS idiomatic chord-to-chord motion
 * (root down a fifth, step up to the dominant, cadences), penalising static repeats.
 */
export function melodyMatchedProgression(notes: DetectedNote[], tonic: number, mode: KeyMode): { chords: string[]; romans: string[] } {
  const parts = notes.length >= 12 ? 8 : 4;
  const chunks = splitMelody(notes, parts);
  const flats = keyPrefersFlats(tonic, mode);
  const cands: Candidate[] = diatonicChords(tonic, mode).map((d) => ({
    symbol: d.symbol,
    root: d.root,
    quality: d.quality,
    degree: d.degree,
    pcs: QUALITY_INTERVALS[d.quality].map((x) => (d.root + x) % 12),
    // diminished triads and the mediant are less idiomatic for beginners
    penalty: d.quality === "dim" ? 0.3 : d.degree === 2 && mode === "major" ? 0.05 : 0,
  }));
  if (mode === "minor") {
    // harmonic-minor major V gives a real cadence in minor keys
    const root = (tonic + 7) % 12;
    cands.push({ symbol: chordSymbol(root, "", flats), root, quality: "", degree: 4, pcs: [root, (root + 4) % 12, (root + 7) % 12], penalty: 0.02 });
  }
  const fn = FUNCTION[mode];

  const emit = (j: number, c: Candidate) => {
    let s = coverage(chunks[j], c.pcs) ?? 0.5;
    s -= c.penalty;
    if (j === 0 && c.degree === 0) s += 0.25; // establish the key first
    if (j === parts - 1 && c.degree === 0) s += 0.2;
    if (j === parts - 1 && c.degree === 4) s += 0.05; // half cadence is acceptable
    return s;
  };
  const trans = (a: Candidate, b: Candidate, j: number) => {
    if (a.symbol === b.symbol) return -0.15;
    const iv = (b.root - a.root + 12) % 12;
    let t = 0;
    if (iv === 5) t += 0.12; // root falls a fifth: V→I, ii→V, vi→ii, I→IV
    else if (iv === 2) t += 0.05; // step up: IV→V
    else if (iv === 8 || iv === 9) t += 0.04; // root falls a third: I→vi, vi→IV
    if (fn[a.degree] === "D" && fn[b.degree] === "S") t -= 0.05; // retrogression
    if (j === parts - 1 && a.degree === 4 && b.degree === 0) t += 0.15; // authentic cadence
    return t;
  };

  // Viterbi
  let score = cands.map((c) => emit(0, c));
  const back: number[][] = [];
  for (let j = 1; j < parts; j++) {
    const next: number[] = [];
    const ptr: number[] = [];
    cands.forEach((c, ci) => {
      let best = -Infinity;
      let arg = 0;
      cands.forEach((p, pi) => {
        const v = score[pi] + trans(p, c, j);
        if (v > best) {
          best = v;
          arg = pi;
        }
      });
      next[ci] = best + emit(j, c);
      ptr[ci] = arg;
    });
    score = next;
    back.push(ptr);
  }
  let idx = score.indexOf(Math.max(...score));
  const path = [idx];
  for (let j = back.length - 1; j >= 0; j--) {
    idx = back[j][idx];
    path.unshift(idx);
  }
  const chords = path.map((i) => cands[i].symbol);
  return { chords, romans: chords.map((c) => romanNumeral(c, tonic, mode)) };
}

/** Three deterministic harmonisations — always available, even without Gemini. */
export function suggestProgressions(notes: DetectedNote[], tonic: number, mode: KeyMode): ChordProgression[] {
  const results: ChordProgression[] = [];
  if (notes.length) {
    const mm = melodyMatchedProgression(notes, tonic, mode);
    const fit = progressionFit(notes, mm.chords);
    const cadence = mm.romans.length >= 2 && /^V/.test(mm.romans[mm.romans.length - 2]) && /^[Ii]$/.test(mm.romans[mm.romans.length - 1]);
    results.push({
      name: "Melody Match",
      chords: mm.chords,
      romans: mm.romans,
      mood: "Follows your tune closely",
      explanation: `Chosen segment by segment so your hummed notes are chord tones (${Math.round(fit * 100)}% of the melody's duration), while moving between chords the way real songs do${cadence ? " and closing with a V → I cadence" : ""}.`,
      difficulty: "beginner",
      source: "theory",
    });
  }
  const templates = mode === "major" ? MAJOR_TEMPLATES : MINOR_TEMPLATES;
  const scored = templates
    .map((t) => {
      const { chords, romans } = templateChords(tonic, mode, t);
      const fit = notes.length ? progressionFit(notes, chords) : 0.5;
      return { t, chords, romans, fit: fit + (t.difficulty === "beginner" ? 0.05 : 0) };
    })
    .sort((a, b) => b.fit - a.fit);
  for (const s of scored) {
    if (results.length >= 3) break;
    if (results.some((r) => r.chords.join() === s.chords.join())) continue;
    const pct = notes.length ? Math.round(progressionFit(notes, s.chords) * 100) : null;
    results.push({
      name: s.t.name,
      chords: s.chords,
      romans: s.romans,
      mood: s.t.mood,
      explanation: s.t.blurb + (pct !== null ? ` About ${pct}% of your melody sits on chord tones.` : ""),
      difficulty: s.t.difficulty,
      source: "theory",
    });
  }
  return results;
}
