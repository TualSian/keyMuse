"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { playChordNotes, playChordSequence, playMelody, stopAllPlayback } from "@/lib/audio/engine";
import { analyzeProgression, diatonicChords, fretString, guitarFingering, guitarVoicing, guitarVoicingMidi, parseChord, pianoVoicing, pianoVoicingNames, voiceLeadPianoProgression } from "@/lib/music/chords";
import type { Arrangement, Melody, ProgressionSelection } from "@/lib/music/types";
import { selectionFor, useApp } from "../AppProvider";
import { IconGuitar, IconPencil, IconPiano, IconPlay, IconStop, IconVoice } from "../icons";
import { GuitarDiagram, PianoKeys } from "../music/ChordDiagrams";
import { VocalHarmonizer } from "./VocalHarmonizer";

const OPTIONS: { value: Arrangement; label: string; hint: string; Icon: typeof IconVoice }[] = [
  { value: "vocal", label: "Vocal", hint: "your voice + harmonies", Icon: IconVoice },
  { value: "piano", label: "Piano", hint: "voicings", Icon: IconPiano },
  { value: "guitar", label: "Guitar", hint: "chord shapes", Icon: IconGuitar },
];

export function ArrangementSelector() {
  const { arrangement, setArrangement } = useApp();
  return (
    <div role="radiogroup" aria-label="Arrangement instrument" className="inline-flex rounded-xl border border-contrast/10 bg-contrast/[0.04] p-1" data-testid="arrangement-selector">
      {OPTIONS.map(({ value, label, hint, Icon }) => (
        <button
          key={value}
          role="radio"
          aria-checked={arrangement === value}
          onClick={() => setArrangement(value)}
          title={hint}
          className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${arrangement === value ? "bg-muse-500/30 text-fg" : "text-slate-400 hover:text-slate-200"}`}
        >
          <Icon size={15} />
          {label}
        </button>
      ))}
    </div>
  );
}

/** Shared play/stop control state for the chord-based arrangements. */
function usePlayer() {
  const [playing, setPlaying] = useState<string | null>(null);
  const playingRef = useRef<string | null>(null);
  playingRef.current = playing;
  useEffect(
    () => () => {
      if (playingRef.current) stopAllPlayback();
    },
    [],
  );
  return { playing, setPlaying };
}

function PianoArrangement({ melody, chords, romans }: { melody: Melody; chords: string[]; romans: string[] }) {
  const { playing, setPlaying } = usePlayer();
  const [active, setActive] = useState(-1);
  const voicings = useMemo(() => voiceLeadPianoProgression(chords), [chords]);
  const done = () => (setPlaying(null), setActive(-1));
  const playProgression = () => {
    if (playing) return stopAllPlayback();
    setPlaying("chords");
    playChordSequence(voicings, { onStep: setActive, onEnd: done });
  };
  const playWithMelody = () => {
    if (playing) return stopAllPlayback();
    const seq = melody.notes.map((n) => ({ midi: n.midi, duration: Math.max(0.12, Math.min(1.5, n.duration)) }));
    const total = seq.reduce((s, n) => s + n.duration + 0.02, 0);
    const per = total / chords.length;
    setPlaying("melody");
    playMelody(seq, {
      chords: voicings.map((midis, i) => ({ midis, at: i * per, duration: per * 0.95 })),
      onStep: (i) => setActive(Math.min(chords.length - 1, Math.floor(seq.slice(0, i).reduce((s, n) => s + n.duration + 0.02, 0) / per))),
      onEnd: done,
    });
  };
  return (
    <div className="flex flex-col gap-4" data-testid="piano-arrangement">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {chords.map((c, i) => {
          const midis = voicings[i] ?? pianoVoicing(c);
          const names = pianoVoicingNames(c, midis);
          return (
            <button
              key={i}
              onClick={() => playChordNotes(midis)}
              className={`flex flex-col items-center gap-2 rounded-xl border p-3 text-center transition ${active === i ? "border-glow-400/70 bg-glow-500/10" : "border-contrast/10 bg-ink-900/50 hover:border-muse-400/50"}`}
              aria-label={`Play ${c} (${romans[i]}): ${names}`}
            >
              <span className="font-display text-lg font-bold text-fg">
                {c} <span className="font-mono text-xs font-normal text-slate-400">{romans[i]}</span>
              </span>
              <PianoKeys chord={c} midis={midis} width={150} />
              <span className="font-mono text-[11px] text-slate-400">{names}</span>
            </button>
          );
        })}
      </div>
      <p className="text-xs text-slate-500">Voicings use smooth voice leading (inversions keep shared notes stationary so your hand moves less between chords).</p>
      <div className="flex flex-wrap gap-2">
        <button onClick={playProgression} className="btn-ghost" disabled={playing === "melody"}>
          {playing === "chords" ? <IconStop size={16} /> : <IconPlay size={16} />} {playing === "chords" ? "Stop" : "Play progression"}
        </button>
        <button onClick={playWithMelody} className="btn-ghost" disabled={playing === "chords"}>
          {playing === "melody" ? <IconStop size={16} /> : <IconPlay size={16} />} {playing === "melody" ? "Stop" : "Play with melody"}
        </button>
      </div>
    </div>
  );
}

function GuitarArrangement({ chords, romans }: { chords: string[]; romans: string[] }) {
  const { playing, setPlaying } = usePlayer();
  const [active, setActive] = useState(-1);
  const shapes = chords.map((c) => guitarVoicing(c));
  const strum = (frets: number[]) => playChordNotes(guitarVoicingMidi(frets), 1.6, 0.035);
  const playAll = () => {
    if (playing) return stopAllPlayback();
    setPlaying("strum");
    playChordSequence(
      shapes.map((v, i) => (v ? guitarVoicingMidi(v.frets) : pianoVoicing(chords[i]))),
      { secondsPerChord: 1.3, onStep: setActive, onEnd: () => (setPlaying(null), setActive(-1)) },
    );
  };
  return (
    <div className="flex flex-col gap-4" data-testid="guitar-arrangement">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {chords.map((c, i) => {
          const v = shapes[i];
          const fing = v ? guitarFingering(v.frets) : null;
          return (
            <button
              key={i}
              onClick={() => v && strum(v.frets)}
              className={`flex flex-col items-center gap-1 rounded-xl border p-3 text-center transition ${active === i ? "border-glow-400/70 bg-glow-500/10" : "border-contrast/10 bg-ink-900/50 hover:border-muse-400/50"}`}
              aria-label={`Strum ${c} (${romans[i]})${v ? `: frets ${fretString(v.frets)}` : ""}`}
            >
              <span className="font-display text-lg font-bold text-fg">
                {c} <span className="font-mono text-xs font-normal text-slate-400">{romans[i]}</span>
              </span>
              <GuitarDiagram chord={c} size={112} fingers />
              {v && (
                <span className="font-mono text-[11px] text-slate-400">
                  {fretString(v.frets)} · fingers {fing!.fingers.map((f) => f ?? "–").join(" ")}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-slate-500">Numbers on the dots are suggested fingers (1 = index … 4 = pinky); a bar means one finger presses several strings.</p>
      <div>
        <button onClick={playAll} className="btn-ghost">
          {playing ? <IconStop size={16} /> : <IconPlay size={16} />} {playing ? "Stop" : "Strum progression"}
        </button>
      </div>
    </div>
  );
}

/**
 * The selected progression (persisted on the melody) rendered as Vocal, Piano or Guitar.
 * Switching instruments never re-analyses the melody or loses the selection.
 */
export function ArrangementPanel({ melody, fallback }: { melody: Melody; fallback?: Omit<ProgressionSelection, "key"> }) {
  const { arrangement, selectProgression } = useApp();
  const [editingSlot, setEditingSlot] = useState<number | null>(null);
  const [customChord, setCustomChord] = useState("");
  const [chordError, setChordError] = useState<string | null>(null);
  const sel = selectionFor(melody, fallback);

  useEffect(() => {
    setEditingSlot(null);
    setCustomChord("");
    setChordError(null);
  }, [melody.id, melody.key?.best.name]);

  if (!sel || !melody.key) return null;
  const k = melody.key.best;
  const { romans, diatonic } = analyzeProgression(sel.chords, k.tonic, k.mode);
  const dia = diatonicChords(k.tonic, k.mode);
  const current = OPTIONS.find((o) => o.value === arrangement)!;

  const replaceChord = (slot: number, rawSymbol: string) => {
    const parsed = parseChord(rawSymbol);
    if (!parsed) {
      setChordError(`"${rawSymbol}" isn't a recognised chord symbol (try e.g. ${dia[0].symbol}, ${dia[4].symbol}7, ${dia[5].symbol}).`);
      return;
    }
    const next = sel.chords.map((c, idx) => (idx === slot ? parsed.symbol : c));
    selectProgression({
      name: sel.name.endsWith("(custom)") ? sel.name : `${sel.name} (custom)`,
      chords: next,
      source: "theory",
    });
    playChordNotes(pianoVoicing(parsed.symbol));
    setEditingSlot(null);
    setCustomChord("");
    setChordError(null);
  };

  return (
    <section id="arrangement" className="card card-pad flex scroll-mt-28 flex-col gap-4 border-muse-400/20" aria-labelledby="arrangement-title" data-testid="arrangement-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="label text-muse-300">Arrangement · {current.label}</span>
          <h3 id="arrangement-title" className="font-display text-lg font-semibold text-fg">
            {sel.name}
            <span className={`ml-2 chip py-0.5 align-middle text-[10px] ${sel.source === "gemini" ? "border-glow-400/25 text-glow-300" : ""}`}>{sel.source === "gemini" ? "Gemini" : "Theory engine"}</span>
          </h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-sm">
            {sel.chords.map((c, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  setEditingSlot((prev) => (prev === i ? null : i));
                  setCustomChord(c);
                  setChordError(null);
                }}
                aria-expanded={editingSlot === i}
                title={`Click to change chord ${i + 1} (${c})`}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono transition ${
                  editingSlot === i
                    ? "border-muse-400 bg-muse-500/20 text-fg"
                    : diatonic[i]
                      ? "border-transparent bg-contrast/[0.06] text-slate-200 hover:border-muse-400/40"
                      : "border-amber-400/25 bg-amber-400/10 text-amber-300 hover:border-amber-300/60"
                }`}
              >
                {c} <span className="text-slate-500">{romans[i]}</span>
                <IconPencil size={11} className="ml-0.5 opacity-55" />
              </button>
            ))}
          </div>
          {!melody.selection && <p className="mt-1 text-xs text-slate-500">Showing the first suggestion — press “Use this progression” on any card or click any chord above to customise it.</p>}
        </div>
        <ArrangementSelector />
      </div>

      {editingSlot !== null && (
        <div className="flex flex-col gap-2.5 rounded-xl border border-muse-400/30 bg-ink-900/70 p-3" data-testid="chord-editor">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fg">
              Replace chord {editingSlot + 1} ({sel.chords[editingSlot]})
            </span>
            <button type="button" onClick={() => setEditingSlot(null)} className="text-xs text-slate-400 hover:text-fg">
              Cancel
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {dia.map((d) => (
              <button
                key={d.symbol}
                type="button"
                onClick={() => replaceChord(editingSlot, d.symbol)}
                className={`chip py-1 font-mono transition hover:border-muse-400/60 hover:text-fg ${sel.chords[editingSlot] === d.symbol ? "border-muse-400 bg-muse-500/20 text-fg" : ""}`}
              >
                {d.symbol} <span className="text-slate-500">{d.roman}</span>
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              replaceChord(editingSlot, customChord);
            }}
            className="flex gap-2"
          >
            <input
              value={customChord}
              onChange={(e) => {
                setCustomChord(e.target.value);
                setChordError(null);
              }}
              maxLength={14}
              placeholder="Or type any chord (e.g. G7, Fmaj7, C/E)…"
              className="input py-1.5 text-xs"
              aria-label={`Custom chord for slot ${editingSlot + 1}`}
            />
            <button type="submit" className="btn-primary py-1.5 text-xs">
              Apply
            </button>
          </form>
          {chordError && <p className="text-xs text-rose-300" role="alert">{chordError}</p>}
        </div>
      )}

      {arrangement === "vocal" && <VocalHarmonizer melody={melody} selection={sel} />}
      {arrangement === "piano" && <PianoArrangement melody={melody} chords={sel.chords} romans={romans} />}
      {arrangement === "guitar" && <GuitarArrangement chords={sel.chords} romans={romans} />}
    </section>
  );
}
