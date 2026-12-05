export interface DetectedNote {
  midi: number;
  name: string;
  /** start time in seconds */
  start: number;
  /** duration in seconds */
  duration: number;
  /** average deviation from equal temperament after tuning correction, in cents */
  cents: number;
  /** 0..1 average voicing confidence */
  confidence: number;
}

export type KeyMode = "major" | "minor";

export interface KeyCandidate {
  tonic: number; // pitch class 0-11
  mode: KeyMode;
  name: string; // e.g. "C major"
  score: number; // correlation, -1..1
}

export interface KeyEstimate {
  best: KeyCandidate;
  alternatives: KeyCandidate[];
  /** 0..1 — statistical confidence of the detector's estimate */
  confidence: number;
  ambiguous: boolean;
  reason?: string;
  /** true once the user has confirmed (or chosen) the key — it is then no longer just "likely" */
  confirmed?: boolean;
  /** the detector's original best guess, kept when the user picks a different key */
  detected?: KeyCandidate;
}

export interface Melody {
  id: string;
  createdAt: number;
  notes: DetectedNote[];
  key: KeyEstimate | null;
  tempo: number | null;
  tuningOffsetCents: number;
  /** 0..1 overall pitch-detection confidence (mean note confidence weighted by duration) */
  analysisConfidence?: number;
  /** 0..1 share of the recording that was cleanly voiced */
  voicedRatio?: number;
  title?: string;
  /** the chord progression the user chose for arrangements (persisted with the melody) */
  selection?: ProgressionSelection;
}

export interface ProgressionSelection {
  name: string;
  chords: string[];
  source: "theory" | "gemini";
  /** key the progression was chosen in — a key change invalidates it */
  key: string;
}

export type Arrangement = "vocal" | "piano" | "guitar";

export interface ChordProgression {
  name: string;
  chords: string[];
  romans?: string[];
  mood: string;
  explanation: string;
  difficulty?: "beginner" | "intermediate" | "advanced";
  source: "theory" | "gemini";
}
