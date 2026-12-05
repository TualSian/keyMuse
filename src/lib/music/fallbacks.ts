// Deterministic offline versions of the AI features, used when Gemini is unavailable.
// Everything here is computed from music theory and clearly labelled "offline" in the UI.

import { diatonicChords, isDiatonic, parseChord } from "./chords";
import { keyPrefersFlats, keyName, relativeKey, scaleOf } from "./key";
import { intervalName, midiToName, pcName, pitchClass } from "./notes";
import type { DetectedNote, KeyMode } from "./types";
import type { ContinueResult, ExplainResult, InterpretResult, Level, PracticeResult } from "../ai/types";

/** Scale tones of the key between lo and hi, always widened to include a tonic. */
function scaleMidis(tonic: number, mode: KeyMode, lo: number, hi: number): number[] {
  const pcs = scaleOf(tonic, mode);
  while (pitchClass(lo) !== tonic && hi - lo < 24) lo--; // make sure a tonic is reachable below…
  while (pitchClass(hi) !== tonic && hi - lo < 24) hi++; // …and above
  const out: number[] = [];
  for (let m = lo; m <= hi; m++) if (pcs.includes(pitchClass(m))) out.push(m);
  return out;
}

/** Step-wise continuation: sequence the opening contour a step higher, then resolve to the tonic. */
export function localContinuation(notes: DetectedNote[], tonic: number, mode: KeyMode): Omit<ContinueResult, "adjusted"> {
  const flats = keyPrefersFlats(tonic, mode);
  const midis = notes.map((n) => n.midi);
  const scale = scaleMidis(tonic, mode, Math.min(...midis) - 2, Math.max(...midis) + 3);
  const idxOf = (m: number) => scale.reduce((best, s, i) => (Math.abs(s - m) < Math.abs(scale[best] - m) ? i : best), 0);
  const steps: number[] = [];
  for (let i = 1; i < Math.min(midis.length, 5); i++) steps.push(Math.sign(idxOf(midis[i]) - idxOf(midis[i - 1])) || 1);
  let pos = Math.min(scale.length - 1, idxOf(midis[midis.length - 1]) + 1);
  const out: number[] = [scale[pos]];
  for (const s of steps.slice(0, 3)) {
    pos = Math.max(0, Math.min(scale.length - 1, pos + s));
    out.push(scale[pos]);
  }
  const tonics = scale.filter((m) => pitchClass(m) === tonic);
  const target = tonics.reduce((a, b) => (Math.abs(b - scale[pos]) < Math.abs(a - scale[pos]) ? b : a), tonics[0]);
  for (let guard = 0; scale[pos] !== target && out.length < 8 && guard < 12; guard++) {
    pos += scale[pos] < target ? 1 : -1;
    out.push(scale[pos]);
  }
  if (out[out.length - 1] !== target) out[Math.min(out.length, 7)] = target;
  while (out.length < 4) out.push(target);
  const final = out.slice(0, 8);
  return {
    original: notes.map((n) => n.name),
    continuation: final.map((m) => midiToName(m, flats)),
    rhythm_beats: final.map((_, i) => (i === final.length - 1 ? 2 : 1)),
    explanation: `This continuation repeats the shape of your opening idea one scale step higher (a "sequence"), then walks step by step back to ${pcName(tonic, flats)}, the home note of ${keyName(tonic, mode)}, so the phrase sounds finished. The last note is held for two beats to make the ending feel settled.`,
    techniques: ["sequence", "stepwise resolution", "cadence on the tonic"],
  };
}

export function hardTransitions(notes: DetectedNote[]) {
  const out: { from: string; to: string; interval: number }[] = [];
  for (let i = 1; i < notes.length; i++) {
    const iv = notes[i].midi - notes[i - 1].midi;
    if (Math.abs(iv) >= 5) out.push({ from: notes[i - 1].name, to: notes[i].name, interval: iv });
  }
  return out.sort((a, b) => Math.abs(b.interval) - Math.abs(a.interval)).slice(0, 4);
}

export function localPractice(notes: DetectedNote[], key: string, tempo: number | null, level: Level): PracticeResult {
  const base = tempo ?? 90;
  const factor = level === "beginner" ? 0.6 : level === "intermediate" ? 0.8 : 1;
  const bpm = Math.max(40, Math.min(200, Math.round((base * factor) / 5) * 5));
  const hard = hardTransitions(notes);
  const names = notes.map((n) => n.name).join(" ");
  const steps = [
    { title: "Tune up", detail: "Use the KeyMuse tuner to make sure your instrument is in tune before you start.", minutes: 2 },
    { title: `Warm up in ${key}`, detail: `Play the ${key} scale up and down slowly, one note per click.`, minutes: 3 },
    { title: "Learn the phrase in chunks", detail: "Split the melody in half. Play each half three times without mistakes before joining them.", minutes: 5 },
    { title: "Lock in with the metronome", detail: `Set the metronome to ${bpm} BPM and play the full melody, one note per beat.`, minutes: 5 },
    ...(level !== "beginner"
      ? [{ title: "Push the tempo", detail: `Once it's clean, raise the tempo by 5 BPM at a time up to ${bpm + (level === "advanced" ? 30 : 15)} BPM.`, minutes: 5 }]
      : []),
  ];
  return {
    recommended_bpm: bpm,
    difficulty: level,
    goal: `Play your melody (${names}) cleanly in ${key} at ${bpm} BPM.`,
    steps,
    total_minutes: steps.reduce((s, x) => s + x.minutes, 0),
    focus_transitions: hard.map((h) => ({
      from: h.from,
      to: h.to,
      tip: `This is a ${intervalName(h.interval)} ${h.interval > 0 ? "leap up" : "leap down"} — practise just these two notes back and forth slowly until the jump feels automatic.`,
    })),
    exercises: [
      "Sing each note before you play it to train your ear.",
      "Play the melody with your eyes closed to build muscle memory.",
      level === "advanced" ? "Improvise a variation that keeps the first and last notes the same." : "Clap the rhythm of the melody before playing it.",
    ],
  };
}

/** Offline tutor: routes the question to a matching explanation built from the user's notes. */
export function localExplain(question: string, notes: DetectedNote[], tonic: number, mode: KeyMode, chords?: string[]): ExplainResult {
  const flats = keyPrefersFlats(tonic, mode);
  const key = keyName(tonic, mode);
  const scale = scaleOf(tonic, mode).map((p) => pcName(p, flats));
  const used = Array.from(new Set(notes.map((n) => pcName(pitchClass(n.midi), flats))));
  const rel = relativeKey(tonic, mode);
  const dia = diatonicChords(tonic, mode);
  const q = question.toLowerCase();
  const follow_ups = [`What is the relationship between ${key} and ${rel.name}?`, "What's the difference between a major and a minor chord?", `Why does ${dia[4].symbol} lead back to ${dia[0].symbol}?`];

  // "Why does G (major) work here?" — a chord mentioned in the question. "in C major" / "A minor"
  // without chord words is a KEY phrase, not a chord.
  const chordWords = /(chord|work|fit|sound|use)/.test(q);
  let mentioned: ReturnType<typeof parseChord> = null;
  for (const m of question.matchAll(/\b([A-G][#b]?)(maj7|m7b5|m7|dim7|dim|aug|sus2|sus4|add9|m|7|6|9)?(?![\w#])(\s+(major|minor))?/g)) {
    if (m[3] && !chordWords) continue;
    mentioned = parseChord(m[1] + (m[2] ?? (m[4] === "minor" ? "m" : "")));
    if (mentioned) break;
  }
  if (mentioned && chordWords) {
    const tones = mentioned.pcs.map((p) => pcName(p, flats));
    const shared = used.filter((u) => tones.includes(u));
    return {
      title: `Why ${mentioned.symbol} fits your melody`,
      answer: [
        `${mentioned.symbol} is built from ${tones.join(", ")}. ${shared.length ? `Your melody uses ${shared.join(", ")} — ${shared.length === 1 ? "that note is" : "those notes are"} chord tones, so they blend with the chord instead of clashing.` : "None of its notes appear in your melody, so it would add colour rather than support your tune."}`,
        isDiatonic(mentioned.symbol, tonic, mode)
          ? `It is also one of the seven chords that belong to ${key} (${dia.map((d) => d.symbol).join(", ")}), so it sounds "at home" in this key.`
          : `It is not one of ${key}'s own chords, so it works as a borrowed or chromatic colour — use it for a surprising moment.`,
      ].join("\n\n"),
      examples: [`${mentioned.symbol}: ${tones.join(" – ")}`, `Your notes: ${notes.map((n) => n.name).join(" ")}`],
      follow_ups,
    };
  }
  if (/(major and minor|minor and major|major or minor|minor chord|major chord)/.test(q)) {
    const maj = dia.find((d) => d.quality === "")!;
    const min = dia.find((d) => d.quality === "m")!;
    const tones = (s: string) => parseChord(s)!.pcs.map((p) => pcName(p, flats)).join("–");
    return {
      title: "Major vs minor chords",
      answer: [
        `Both are three-note chords built from a root, a third and a fifth. The only difference is the middle note: a major chord's third is 4 semitones above the root, a minor chord's is 3 semitones above.`,
        `In ${key}, ${maj.symbol} (${tones(maj.symbol)}) is major and sounds bright; ${min.symbol} (${tones(min.symbol)}) is minor and sounds darker. Try playing them back to back under your melody to hear the change in mood.`,
      ].join("\n\n"),
      examples: [`${maj.symbol} = ${tones(maj.symbol)} (major third)`, `${min.symbol} = ${tones(min.symbol)} (minor third)`],
      follow_ups,
    };
  }
  if (/(relative|relationship|related)/.test(q)) {
    return {
      title: `${key} and ${rel.name}`,
      answer: [
        `${key} and ${rel.name} are relative keys: they use exactly the same seven notes (${scale.join(" ")}). The difference is which note feels like home — ${pcName(tonic, flats)} for ${key}, ${pcName(rel.tonic, flats)} for ${rel.name}.`,
        `That's why the key detector can confuse them. Your melody ${notes.length && pitchClass(notes[notes.length - 1].midi) === tonic ? `ends on ${pcName(tonic, flats)}, which points to ${key}` : "doesn't end on either tonic, so both are plausible"}.`,
      ].join("\n\n"),
      examples: [`Shared notes: ${scale.join(" ")}`, `${key} tonic: ${pcName(tonic, flats)} · ${rel.name} tonic: ${pcName(rel.tonic, flats)}`],
      follow_ups,
    };
  }
  // default: why this key
  const inScale = used.filter((u) => scale.includes(u));
  const last = notes.length ? pcName(pitchClass(notes[notes.length - 1].midi), flats) : "";
  return {
    title: `Your melody in ${key}`,
    answer: [
      `Your melody uses the notes ${used.join(", ")}. ${inScale.length} of these ${used.length} belong to the ${key} scale (${scale.join(" ")}), which is why KeyMuse picked ${key}.`,
      last === scale[0]
        ? `It also ends on ${last}, the home note (tonic) of ${key}, which makes the key feel settled.`
        : `It ends on ${last}, so it may feel slightly unresolved — try ending on ${scale[0]} to sound "finished".`,
      `The chords built from this scale are ${dia.map((d) => d.symbol).join(", ")}${chords?.length ? `; your selected progression uses ${chords.join(" – ")}` : ""}.`,
    ].join("\n\n"),
    examples: [`Scale of ${key}: ${scale.join(" ")}`, `Your notes: ${notes.map((n) => n.name).join(" ")}`],
    follow_ups,
  };
}

/** Offline melody interpretation from contour statistics. */
export function localInterpret(notes: DetectedNote[], tonic: number, mode: KeyMode): InterpretResult {
  const flats = keyPrefersFlats(tonic, mode);
  const midis = notes.map((n) => n.midi);
  const range = Math.max(...midis) - Math.min(...midis);
  const ivs = midis.slice(1).map((m, i) => m - midis[i]);
  const steps = ivs.filter((v) => Math.abs(v) <= 2).length;
  const leaps = ivs.filter((v) => Math.abs(v) >= 5).length;
  const net = midis[midis.length - 1] - midis[0];
  const peakAt = midis.indexOf(Math.max(...midis)) / Math.max(1, midis.length - 1);
  const shape = peakAt > 0.25 && peakAt < 0.75 && range >= 3 ? "an arch — it rises to a peak and comes back down" : net > 2 ? "an upward climb" : net < -2 ? "a descending line" : "a fairly level line";
  // repeated interval patterns (motifs) of length 2
  const grams = new Map<string, number>();
  for (let i = 0; i + 1 < ivs.length; i++) grams.set(`${ivs[i]},${ivs[i + 1]}`, (grams.get(`${ivs[i]},${ivs[i + 1]}`) ?? 0) + 1);
  const motif = [...grams.values()].some((c) => c >= 2);
  const endsHome = pitchClass(midis[midis.length - 1]) === tonic;
  const key = keyName(tonic, mode);
  return {
    character: `${mode === "major" ? "Bright and open" : "Darker and more introspective"}${steps >= ivs.length * 0.6 ? ", smooth and singable (mostly stepwise)" : leaps >= 2 ? ", bold and energetic (several leaps)" : ""}.`,
    structure: `Spanning ${intervalName(range)} over ${notes.length} notes, the melody traces ${shape}. ${steps} of ${ivs.length} moves are steps and ${leaps} are leaps of a fourth or more.${motif ? " A short interval pattern repeats, which gives it a recognisable motif." : ""} It ${endsHome ? `ends on the tonic ${pcName(tonic, flats)}, so it sounds complete` : `ends away from the tonic ${pcName(tonic, flats)}, so it sounds like a question waiting for an answer`}.`,
    direction: [
      endsHome ? "Write an 'answer' phrase that starts like this one but ends on the fifth, then repeat the original to close." : `Answer it with a second phrase that resolves to ${pcName(tonic, flats)}.`,
      `Try the same melody over ${relativeKey(tonic, mode).name} chords for a contrasting section.`,
      leaps >= 2 ? "Fill one of the leaps with passing notes for a smoother variation." : "Add one upward leap near the middle to create a climax.",
    ],
    genre_fit: mode === "major" ? ["pop", "folk", "children's song"] : ["ballad", "cinematic", "indie"],
    title_ideas: [`Idea in ${key}`, mode === "major" ? "Morning Light" : "Night Walk"],
  };
}
