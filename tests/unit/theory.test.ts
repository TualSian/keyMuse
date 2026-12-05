import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  analyzeProgression,
  diatonicChords,
  guitarVoicing,
  isDiatonic,
  melodyMatchedProgression,
  parseChord,
  pianoVoicing,
  pianoVoicingNames,
  progressionFit,
  romanNumeral,
  suggestProgressions,
  SUPPORTED_QUALITIES,
  voiceLeadPianoProgression,
} from "../../src/lib/music/chords";
import { localContinuation, localExplain, localInterpret, localPractice } from "../../src/lib/music/fallbacks";
import { estimateKey, explainKey, keyName, parseKeyName, relativeKey, scaleDegreeLabel, scaleOf } from "../../src/lib/music/key";
import { midiToName, nameToMidi, pitchClass } from "../../src/lib/music/notes";
import type { DetectedNote } from "../../src/lib/music/types";

/** Build DetectedNotes from names (0.4 s each, back to back). */
function mel(list: string, dur = 0.4): DetectedNote[] {
  return list.split(" ").map((name, i) => {
    const midi = nameToMidi(name)!;
    return { midi, name: midiToName(midi), start: i * dur, duration: dur * 0.9, cents: 0, confidence: 0.95 };
  });
}

describe("key estimation", () => {
  it("finds major and minor keys", () => {
    assert.equal(estimateKey(mel("C4 D4 E4 F4 G4 A4 B4 C5 G4 E4 C4"))!.best.name, "C major");
    assert.equal(estimateKey(mel("A3 C4 E4 D4 C4 B3 A3 E4 A3"))!.best.name, "A minor");
    assert.equal(estimateKey(mel("G4 A4 B4 C5 D5 E5 F#5 G5 D5 B4 G4"))!.best.name, "G major");
    assert.equal(estimateKey(mel("D4 E4 F4 G4 A4 Bb4 C#5 D5 A4 F4 D4"))!.best.name, "D minor");
  });
  it("spells flat keys with flats", () => {
    assert.equal(keyName(10, "major"), "Bb major");
    assert.equal(keyName(1, "minor"), "C# minor");
    assert.equal(keyName(3, "minor"), "Eb minor");
  });
  it("is confidence-aware: short or sparse melodies are flagged ambiguous with alternatives", () => {
    const k = estimateKey(mel("C4 E4 G4"))!;
    assert.equal(k.ambiguous, true);
    assert.ok(k.confidence < 0.6, `confidence ${k.confidence}`);
    assert.equal(k.alternatives.length, 3);
    assert.ok(k.reason);
  });
  it("is more confident for a long, tonal melody than for a 3-note one", () => {
    const long = estimateKey(mel("C4 D4 E4 F4 G4 A4 B4 C5 B4 A4 G4 F4 E4 D4 C4"))!;
    const short = estimateKey(mel("C4 E4 G4"))!;
    assert.ok(long.confidence > short.confidence);
  });
  it("explains the estimate using the user's notes, including what separates it from the runner-up", () => {
    const notes = mel("C4 D4 E4 G4 E4 D4 C4");
    const k = estimateKey(notes)!;
    const why = explainKey(notes, k);
    assert.equal(why.reasons.length >= 3, true);
    assert.match(why.reasons[0], /belong to the C major scale/);
    assert.ok(why.endsOnTonic && why.startsOnTonic);
    assert.ok(why.reasons.some((r) => /runner-up/.test(r)));
  });
  it("relative keys, parsing and scale degrees", () => {
    assert.equal(relativeKey(0, "major").name, "A minor");
    assert.equal(relativeKey(9, "minor").name, "C major");
    assert.deepEqual(parseKeyName("F# minor"), { tonic: 6, mode: "minor" });
    assert.equal(parseKeyName("H major"), null);
    assert.deepEqual(scaleOf(0, "major"), [0, 2, 4, 5, 7, 9, 11]);
    assert.equal(scaleDegreeLabel(64, 0, "major"), "3");
    assert.equal(scaleDegreeLabel(70, 0, "major"), "b7");
    assert.equal(scaleDegreeLabel(63, 0, "minor"), "3");
  });
});

describe("diatonic harmony & Roman numerals", () => {
  it("builds correct triads and sevenths", () => {
    assert.deepEqual(
      diatonicChords(0, "major").map((d) => d.symbol),
      ["C", "Dm", "Em", "F", "G", "Am", "Bdim"],
    );
    assert.deepEqual(
      diatonicChords(9, "minor").map((d) => d.symbol),
      ["Am", "Bdim", "C", "Dm", "Em", "F", "G"],
    );
    assert.deepEqual(
      diatonicChords(7, "major", true).map((d) => d.symbol),
      ["Gmaj7", "Am7", "Bm7", "Cmaj7", "D7", "Em7", "F#m7b5"],
    );
    assert.deepEqual(
      diatonicChords(5, "major").map((d) => d.symbol),
      ["F", "Gm", "Am", "Bb", "C", "Dm", "Edim"],
    );
  });
  it("computes Roman numerals from theory (case, quality, accidentals, inversions)", () => {
    assert.deepEqual(
      diatonicChords(0, "major").map((d) => d.roman),
      ["I", "ii", "iii", "IV", "V", "vi", "vii°"],
    );
    assert.deepEqual(
      diatonicChords(0, "minor").map((d) => d.roman),
      ["i", "ii°", "III", "iv", "v", "VI", "VII"],
    );
    assert.equal(romanNumeral("Cmaj7", 0, "major"), "Imaj7");
    assert.equal(romanNumeral("G7", 0, "major"), "V7");
    assert.equal(romanNumeral("Bm7b5", 0, "major"), "viiø7");
    assert.equal(romanNumeral("Bb", 0, "major"), "bVII");
    assert.equal(romanNumeral("Ab", 0, "major"), "bVI");
    assert.equal(romanNumeral("G", 0, "minor"), "V");
    assert.equal(romanNumeral("C/E", 0, "major"), "I/E");
  });
  it("flags borrowed chords but accepts harmonic-minor V", () => {
    assert.equal(isDiatonic("Bb", 0, "major"), false);
    assert.equal(isDiatonic("G", 0, "minor"), true); // raised leading tone
    assert.equal(isDiatonic("Bdim", 0, "minor"), true);
    assert.deepEqual(analyzeProgression(["C", "Ab", "F", "G"], 0, "major").diatonic, [true, false, true, true]);
  });
});

describe("chord parsing & voicings", () => {
  it("parses symbols and simplifies extensions instead of dropping them", () => {
    assert.equal(parseChord("F#m7")!.symbol, "F#m7");
    assert.deepEqual(parseChord("Bbmaj7")!.pcs, [10, 2, 5, 9]);
    assert.equal(parseChord("Cmaj9")!.symbol, "Cmaj7");
    assert.equal(parseChord("Cmaj9")!.simplifiedFrom, "maj9");
    assert.equal(parseChord("G13")!.symbol, "G7");
    assert.equal(parseChord("A7b9")!.symbol, "A7");
    assert.equal(parseChord("Dm11")!.symbol, "Dm7");
    assert.equal(parseChord("E5")!.symbol, "E5");
    assert.equal(parseChord("C/C")!.symbol, "C");
    for (const bad of ["H", "Cxyz", "<script>", "", "C/H"]) assert.equal(parseChord(bad), null, bad);
  });
  it("produces a guitar shape for every diatonic chord in all 24 keys", () => {
    for (let t = 0; t < 12; t++)
      for (const mode of ["major", "minor"] as const)
        for (const sev of [false, true])
          for (const d of diatonicChords(t, mode, sev)) {
            const v = guitarVoicing(d.symbol);
            assert.ok(v, `no shape for ${d.symbol}`);
            // every sounding string must play a chord tone
            const pcs = parseChord(d.symbol)!.pcs;
            v!.frets.forEach((f, s) => {
              if (f >= 0) assert.ok(pcs.includes(pitchClass([40, 45, 50, 55, 59, 64][s] + f)), `${d.symbol} string ${s} fret ${f}`);
            });
          }
  });
  it("puts the slash-chord bass on the lowest string (C/E, G/B, D/F#, Am/G)", () => {
    assert.deepEqual(guitarVoicing("C/E")!.frets, [0, 3, 2, 0, 1, 0]);
    assert.deepEqual(guitarVoicing("G/B")!.frets, [-1, 2, 0, 0, 0, 3]);
    assert.deepEqual(guitarVoicing("D/F#")!.frets, [2, -1, 0, 2, 3, 2]);
    assert.deepEqual(guitarVoicing("Am/G")!.frets, [3, 0, 2, 2, 1, 0]);
  });
  it("piano voicings are the right notes in a comfortable register", () => {
    assert.deepEqual(pianoVoicing("C"), [60, 64, 67]);
    assert.deepEqual(pianoVoicing("G7"), [55, 59, 62, 65]);
    assert.equal(pianoVoicingNames("Bb"), "Bb3 D4 F4");
    assert.equal(pianoVoicing("C/E")[0] % 12, 4); // bass first
  });
  it("guitar voicings cover all 12 roots × all 19 qualities without 12th-fret open bugs or wrong 9ths", () => {
    const roots = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
    for (const r of roots) {
      for (const q of SUPPORTED_QUALITIES) {
        const sym = `${r}${q}`;
        const v = guitarVoicing(sym);
        assert.ok(v, `missing guitar voicing for ${sym}`);
        const pcs = parseChord(sym)!.pcs;
        v!.frets.forEach((f, s) => {
          if (f >= 0) assert.ok(pcs.includes(pitchClass([40, 45, 50, 55, 59, 64][s] + f)), `${sym} str ${s} fret ${f}`);
        });
      }
    }
    // E and A extended chords stay in low/open position instead of jumping to fret 12
    assert.ok(guitarVoicing("A6")!.baseFret <= 4);
    assert.ok(guitarVoicing("E6")!.baseFret <= 4);
    assert.ok(guitarVoicing("A9")!.baseFret <= 4);
    // Movable dominant 9th voicings actually contain the 9th (not 13th)
    for (const sym of ["A9", "C9", "D9", "E9", "G9"]) {
      const parsed = parseChord(sym)!;
      const ninth = (parsed.root + 2) % 12;
      const played = guitarVoicing(sym)!.frets.flatMap((f, s) => (f < 0 ? [] : [pitchClass([40, 45, 50, 55, 59, 64][s] + f)]));
      assert.ok(played.includes(ninth), `${sym} missing 9th (pc ${ninth}); got ${played}`);
    }
  });
  it("voiceLeadPianoProgression preserves chord tones & slash bass while reducing hand movement", () => {
    const seq = ["C", "F", "G", "C"];
    const led = voiceLeadPianoProgression(seq);
    const raw = seq.map(pianoVoicing);
    assert.equal(led.length, seq.length);
    seq.forEach((sym, i) => {
      const want = new Set(parseChord(sym)!.pcs);
      const got = new Set(led[i].map(pitchClass));
      assert.deepEqual(got, want, `${sym} pitch classes`);
    });
    const motion = (vs: number[][]) =>
      vs.slice(1).reduce((s, v, i) => s + v.reduce((a, m, k) => a + Math.abs(m - vs[i][Math.min(k, vs[i].length - 1)]), 0), 0);
    assert.ok(motion(led) < motion(raw), `voice-led motion ${motion(led)} should beat root-position ${motion(raw)}`);
    // Slash chord bass stays lowest
    const slash = voiceLeadPianoProgression(["C", "C/E", "F", "G/B"]);
    assert.equal(pitchClass(slash[1][0]), 4); // E bass
    assert.equal(pitchClass(slash[3][0]), 11); // B bass
  });
  it("key estimation down-weights low-confidence glitch notes", () => {
    const clean = mel("C4 D4 E4 F4 G4 E4 C4");
    const noisy = [...clean, { midi: 66, name: "F#4", start: 3.0, duration: 0.35, cents: 15, confidence: 0.35 }];
    assert.equal(estimateKey(noisy)!.best.name, "C major");
  });
});

describe("harmonisation", () => {
  const notes = mel("C4 D4 E4 G4 E4 D4 C4 E4 F4 A4 G4 F4 E4 D4 C4");
  it("returns three distinct, valid, beginner-friendly progressions with Roman numerals", () => {
    const progs = suggestProgressions(notes, 0, "major");
    assert.equal(progs.length, 3);
    assert.equal(new Set(progs.map((p) => p.chords.join())).size, 3);
    for (const p of progs) {
      assert.ok(p.chords.every((c) => parseChord(c) && guitarVoicing(c) && pianoVoicing(c).length >= 3), p.name);
      assert.equal(p.romans!.length, p.chords.length);
      assert.ok(p.name && p.mood && p.explanation);
    }
    assert.ok(progs.some((p) => p.difficulty === "beginner"));
  });
  it("Melody Match: diatonic, starts and ends on the tonic, fits the melody, avoids static repeats", () => {
    const { chords, romans } = melodyMatchedProgression(notes, 0, "major");
    assert.ok(chords.every((c) => isDiatonic(c, 0, "major")));
    assert.equal(romans[0], "I");
    assert.equal(romans[romans.length - 1], "I");
    // Each 2-note segment of this stepwise melody holds notes no single triad can both cover,
    // so 5/8 = 0.625 is the maximum achievable fit — the DP must reach it.
    assert.ok(progressionFit(notes, chords) >= 0.625 - 1e-9, `fit ${progressionFit(notes, chords)}`);
    for (let i = 1; i < chords.length; i++) assert.notEqual(chords[i], chords[i - 1]);
  });
  it("uses the harmonic-minor V for a cadence in minor keys", () => {
    const { romans } = melodyMatchedProgression(mel("A3 C4 E4 G#4 B4 E4 G#3 A3"), 9, "minor");
    assert.ok(romans.includes("V"), romans.join(" "));
  });
});

describe("offline fallbacks", () => {
  it("continuation: 4–8 in-key notes with a rhythm, ending on the tonic, even when the melody's range lacks a tonic", () => {
    for (const [list, tonic] of [
      ["C4 D4 E4 G4 E4 D4 C4", 0],
      ["E4 E4 E4", 0], // range D4–G4 has no C: previously produced "undefinedNaN"
      ["A3 C4 E4 D4", 9],
    ] as const) {
      const r = localContinuation(mel(list), tonic, tonic === 9 ? "minor" : "major");
      assert.ok(r.continuation.length >= 4 && r.continuation.length <= 8, r.continuation.join(" "));
      assert.equal(r.rhythm_beats.length, r.continuation.length);
      const midis = r.continuation.map((n) => nameToMidi(n));
      assert.ok(midis.every((m) => m !== null && scaleOf(tonic, tonic === 9 ? "minor" : "major").includes(pitchClass(m))), r.continuation.join(" "));
      assert.equal(pitchClass(midis[midis.length - 1]!), tonic);
    }
  });
  it("practice plan has a BPM, steps, total time and the hardest leaps", () => {
    const p = localPractice(mel("C4 G4 C5 E4 C4"), "C major", 100, "beginner");
    assert.equal(p.recommended_bpm, 60);
    assert.ok(p.steps.length >= 4 && p.total_minutes === p.steps.reduce((s, x) => s + x.minutes, 0));
    assert.equal(p.focus_transitions[0].from, "C5"); // C5 → E4 is the biggest leap
  });
  it("offline tutor answers the question that was asked", () => {
    const notes = mel("C4 D4 E4 G4 E4 D4 C4");
    assert.match(localExplain("Why does G work as a chord here?", notes, 0, "major").title, /G fits/);
    assert.match(localExplain("Why does G major work with these notes?", notes, 0, "major").title, /G fits/);
    assert.match(localExplain("What is the difference between a major and minor chord?", notes, 0, "major").title, /Major vs minor/);
    assert.match(localExplain("What is the relationship between C major and A minor?", notes, 0, "major").title, /C major and A minor/);
    assert.match(localExplain("Why is this melody likely in C major?", notes, 0, "major").title, /Your melody in C major/);
  });
  it("offline interpretation describes contour and direction", () => {
    const r = localInterpret(mel("C4 E4 G4 C5 G4 E4 C4"), 0, "major");
    assert.match(r.structure, /arch/);
    assert.equal(r.direction.length, 3);
  });
});
