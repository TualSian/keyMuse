// Shared request/response contracts between the UI, the API route and Gemini.

export const AI_TASKS = ["chords", "continue", "explain", "practice", "interpret"] as const;
export type AiTask = (typeof AI_TASKS)[number];
export type Level = "beginner" | "intermediate" | "advanced";

export interface MusicPayload {
  detected_notes: string[];
  durations?: number[]; // seconds, aligned with detected_notes
  estimated_key: string;
  confidence: number;
  /** true when the user confirmed / chose the key (it is no longer only an estimate) */
  key_confirmed?: boolean;
  alternative_keys?: string[];
  tempo?: number | null;
}

export interface AiRequest extends MusicPayload {
  task: AiTask;
  question?: string; // explain
  level?: Level; // practice
  chords?: string[]; // context for explain / practice
}

export interface AiProgression {
  name: string;
  chords: string[];
  /** Roman numerals computed by the theory engine from the chords + key (not taken from the model) */
  romans: string[];
  /** per-chord: does it belong to the key? (borrowed / chromatic chords are allowed but flagged) */
  diatonic: boolean[];
  mood: string;
  explanation: string;
  difficulty: Level;
  voicing_tip: string;
}

export interface ChordsResult {
  insight: string;
  progressions: AiProgression[];
}

export interface ContinueResult {
  original: string[];
  continuation: string[];
  /** note lengths in beats, aligned with `continuation` */
  rhythm_beats: number[];
  explanation: string;
  techniques: string[];
  /** out-of-key notes the server moved into the key, reported for transparency */
  adjusted: { index: number; from: string; to: string }[];
}

export interface ExplainResult {
  title: string;
  answer: string;
  examples: string[];
  follow_ups: string[];
}

export interface PracticeStep {
  title: string;
  detail: string;
  minutes: number;
}

export interface PracticeResult {
  recommended_bpm: number;
  difficulty: Level;
  goal: string;
  steps: PracticeStep[];
  total_minutes: number;
  focus_transitions: { from: string; to: string; tip: string }[];
  exercises: string[];
}

export interface InterpretResult {
  character: string; // mood / emotional character
  structure: string; // contour, range, motifs, phrase shape, cadence
  direction: string[]; // concrete ideas for developing the melody
  genre_fit: string[];
  title_ideas: string[];
}

export type AiResultMap = {
  chords: ChordsResult;
  continue: ContinueResult;
  explain: ExplainResult;
  practice: PracticeResult;
  interpret: InterpretResult;
};

export interface AiResponse<T> {
  ok: boolean;
  data?: T;
  error?: string;
  /** true when Gemini isn't configured / reachable and the client should use local fallbacks */
  unavailable?: boolean;
  /** true when the browser cancelled an in-flight request (e.g. user changed melody or re-triggered) */
  aborted?: boolean;
  /** the model the server asked for */
  model?: string;
  /** the model version Google reports it actually used (can differ when Google routes a deprecated id) */
  model_version?: string;
}

export type GeminiStatusCode = "ok" | "not_configured" | "model_not_found" | "key_rejected" | "unreachable" | "unverified";

export interface GeminiStatus {
  configured: boolean;
  status: GeminiStatusCode;
  model: string;
  displayName?: string;
  message: string;
  thinkingLevel?: string;
}
