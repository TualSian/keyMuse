// Input sanitisation and AI-output validation (server side). Model output is never trusted:
// every field is type-checked, clamped, re-derived from music theory where possible, or dropped.

import { analyzeProgression, parseChord } from "../music/chords";
import { keyPrefersFlats, parseKeyName, scaleOf } from "../music/key";
import { midiToName, nameToMidi, pitchClass } from "../music/notes";
import { AI_TASKS } from "./types";
import type { AiProgression, AiRequest, AiTask, ChordsResult, ContinueResult, ExplainResult, InterpretResult, Level, PracticeResult } from "./types";

export class ValidationError extends Error {}

const LEVELS: Level[] = ["beginner", "intermediate", "advanced"];
const RHYTHM_VALUES = [0.5, 1, 1.5, 2, 3, 4];

export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  // strip control characters, collapse whitespace runs (but keep paragraph breaks)
  return v
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

function num(v: unknown, min: number, max: number): number | null {
  const n = typeof v === "string" ? parseFloat(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, n));
}

export function validateRequest(body: unknown): AiRequest {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ValidationError("Request body must be a JSON object.");
  const b = body as Record<string, unknown>;
  const task = b.task as AiTask;
  if (!AI_TASKS.includes(task)) throw new ValidationError(`task must be one of: ${AI_TASKS.join(", ")}`);

  const key = typeof b.estimated_key === "string" ? parseKeyName(b.estimated_key) : null;
  if (!key) throw new ValidationError('estimated_key must look like "C major" or "F# minor".');
  const flats = keyPrefersFlats(key.tonic, key.mode);

  if (!Array.isArray(b.detected_notes) || b.detected_notes.length === 0)
    throw new ValidationError('detected_notes must be a non-empty array of note names like "C4".');
  if (b.detected_notes.length > 64) throw new ValidationError("A maximum of 64 notes is supported.");
  const notes = b.detected_notes.map((n) => {
    const midi = typeof n === "string" ? nameToMidi(n) : null;
    if (midi === null || midi < 21 || midi > 108) throw new ValidationError(`Invalid note name: ${String(n).slice(0, 10)}`);
    return midiToName(midi, flats);
  });

  let durations: number[] | undefined;
  if (Array.isArray(b.durations) && b.durations.length === notes.length) {
    durations = b.durations.map((d) => Math.round((num(d, 0.01, 10) ?? 0.3) * 100) / 100);
  }

  const altKeys = Array.isArray(b.alternative_keys)
    ? b.alternative_keys.filter((k): k is string => typeof k === "string" && !!parseKeyName(k)).slice(0, 3)
    : undefined;

  const chords = Array.isArray(b.chords)
    ? b.chords
        .map((c) => (typeof c === "string" ? parseChord(c)?.symbol : undefined))
        .filter((c): c is string => !!c)
        .slice(0, 8)
    : undefined;

  const req: AiRequest = {
    task,
    detected_notes: notes,
    durations,
    estimated_key: String(b.estimated_key).trim(),
    confidence: num(b.confidence, 0, 1) ?? 0.5,
    key_confirmed: b.key_confirmed === true,
    alternative_keys: altKeys,
    tempo: b.tempo == null ? null : Math.round(num(b.tempo, 30, 300) ?? 90),
    chords,
  };

  if (task === "explain") {
    // remove our prompt delimiters so a question can't "close" the quoted block
    const q = cleanText(b.question, 300).replace(/<<<|>>>|"""/g, "");
    if (q.length < 3) throw new ValidationError("Please ask a question (3–300 characters).");
    req.question = q;
  }
  if (task === "practice") {
    req.level = LEVELS.includes(b.level as Level) ? (b.level as Level) : "beginner";
  }
  return req;
}

// ---------- Output validation ----------

function asObj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ValidationError("AI response was not an object.");
  return v as Record<string, unknown>;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function strArr(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => cleanText(x, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function validateChords(raw: unknown, req: AiRequest): ChordsResult {
  const o = asObj(raw);
  const key = parseKeyName(req.estimated_key)!;
  const progs = Array.isArray(o.progressions) ? o.progressions : [];
  const progressions: AiProgression[] = [];
  const seen = new Set<string>();
  for (const p of progs) {
    if (!isObj(p)) continue; // skip a malformed item rather than discarding every progression
    const chords = (Array.isArray(p.chords) ? p.chords : [])
      .map((c) => (typeof c === "string" ? parseChord(c)?.symbol : undefined))
      .filter((c): c is string => !!c)
      .slice(0, 8);
    if (chords.length < 2) continue;
    // Reject completely static progressions (e.g. C–C–C–C) and duplicates
    if (new Set(chords).size < 2) continue;
    const sig = chords.join("|");
    if (seen.has(sig)) continue;
    const { romans, diatonic } = analyzeProgression(chords, key.tonic, key.mode);
    // "select, don't invent": reject progressions that are mostly outside the key
    if (diatonic.filter((d) => !d).length > Math.max(2, Math.floor(chords.length / 2))) continue;
    seen.add(sig);
    progressions.push({
      name: cleanText(p.name, 60) || "Suggested progression",
      chords,
      romans,
      diatonic,
      mood: cleanText(p.mood, 80),
      explanation: cleanText(p.explanation, 600),
      difficulty: LEVELS.includes(p.difficulty as Level) ? (p.difficulty as Level) : "beginner",
      voicing_tip: cleanText(p.voicing_tip, 300),
    });
    if (progressions.length === 3) break;
  }
  if (!progressions.length) throw new ValidationError("AI returned no valid chord progressions.");
  return { insight: cleanText(o.insight, 600), progressions };
}

export function validateContinue(raw: unknown, req: AiRequest): ContinueResult {
  const o = asObj(raw);
  const key = parseKeyName(req.estimated_key)!;
  const flats = keyPrefersFlats(key.tonic, key.mode);
  const rawNotes = Array.isArray(o.continuation) ? o.continuation : [];
  const rawRhythm = Array.isArray(o.rhythm_beats) ? o.rhythm_beats : [];
  const scale = scaleOf(key.tonic, key.mode);
  const origMidis = req.detected_notes.map((n) => nameToMidi(n)!).filter((m) => typeof m === "number");
  const rangeLo = origMidis.length ? Math.max(33, Math.min(...origMidis) - 9) : 33;
  const rangeHi = origMidis.length ? Math.min(96, Math.max(...origMidis) + 12) : 96;
  const notes: string[] = [];
  const rhythm: number[] = [];
  const adjusted: ContinueResult["adjusted"] = [];
  rawNotes.forEach((n, i) => {
    if (notes.length >= 8) return;
    const m = typeof n === "string" ? nameToMidi(n) : null;
    if (m === null || m < 33 || m > 96) return;
    // Fold extreme register outliers by octave back into a singable range around the melody,
    // then snap non-diatonic pitches into the key and disclose every adjustment.
    let fixed = m;
    while (fixed > rangeHi && fixed - 12 >= rangeLo) fixed -= 12;
    while (fixed < rangeLo && fixed + 12 <= rangeHi) fixed += 12;
    if (!scale.includes(pitchClass(fixed))) fixed = scale.includes(pitchClass(fixed - 1)) ? fixed - 1 : fixed + 1;
    const name = midiToName(fixed, flats);
    if (fixed !== m) adjusted.push({ index: notes.length, from: String(n).slice(0, 6), to: name });
    notes.push(name);
    const r = num(rawRhythm[i], 0.25, 8) ?? 1;
    rhythm.push(RHYTHM_VALUES.reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a)));
  });
  if (notes.length < 2) throw new ValidationError("AI returned too few valid continuation notes.");
  return {
    original: req.detected_notes,
    continuation: notes,
    rhythm_beats: rhythm,
    explanation: cleanText(o.explanation, 900),
    techniques: strArr(o.techniques, 5, 80),
    adjusted,
  };
}

export function validateExplain(raw: unknown): ExplainResult {
  const o = asObj(raw);
  const answer = cleanText(o.answer, 2500);
  if (!answer) throw new ValidationError("AI returned an empty explanation.");
  return {
    title: cleanText(o.title, 100) || "Music theory",
    answer,
    examples: strArr(o.examples, 5, 200),
    follow_ups: strArr(o.follow_ups, 4, 140),
  };
}

export function validatePractice(raw: unknown, req: AiRequest): PracticeResult {
  const o = asObj(raw);
  const steps = (Array.isArray(o.steps) ? o.steps : [])
    .filter(isObj)
    .map((s) => ({ title: cleanText(s.title, 80), detail: cleanText(s.detail, 400), minutes: Math.round(num(s.minutes, 1, 30) ?? 5) }))
    .filter((s) => s.title)
    .slice(0, 8);
  if (!steps.length) throw new ValidationError("AI returned no practice steps.");
  const noteName = (v: unknown) => {
    const m = typeof v === "string" ? nameToMidi(v) : null;
    return m === null ? null : midiToName(m);
  };
  const focus = (Array.isArray(o.focus_transitions) ? o.focus_transitions : [])
    .filter(isObj)
    .map((t) => ({ from: noteName(t.from), to: noteName(t.to), tip: cleanText(t.tip, 300) }))
    .filter((t): t is { from: string; to: string; tip: string } => !!t.from && !!t.to)
    .slice(0, 5);
  return {
    recommended_bpm: Math.round(num(o.recommended_bpm, 40, 240) ?? 80),
    difficulty: LEVELS.includes(o.difficulty as Level) ? (o.difficulty as Level) : req.level ?? "beginner",
    goal: cleanText(o.goal, 300),
    steps,
    total_minutes: steps.reduce((sum, s) => sum + s.minutes, 0),
    focus_transitions: focus,
    exercises: strArr(o.exercises, 6, 300),
  };
}

export function validateInterpret(raw: unknown): InterpretResult {
  const o = asObj(raw);
  const character = cleanText(o.character, 400);
  const structure = cleanText(o.structure, 800);
  if (!character && !structure) throw new ValidationError("AI returned an empty interpretation.");
  return {
    character,
    structure,
    direction: strArr(o.direction, 4, 300),
    genre_fit: strArr(o.genre_fit, 4, 40),
    title_ideas: strArr(o.title_ideas, 4, 60),
  };
}
