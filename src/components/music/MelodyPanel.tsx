"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { getAudioContext, playMelody, playSamples, playTone, stopAllPlayback } from "@/lib/audio/engine";
import { estimateKey, keyPrefersFlats, scaleDegreeLabel, scaleOf } from "@/lib/music/key";
import { midiToName } from "@/lib/music/notes";
import type { DetectedNote, Melody } from "@/lib/music/types";
import { useApp, useRecording } from "../AppProvider";
import { IconDownload, IconMic, IconPlay, IconStop, IconTrash } from "../icons";
import { PianoRoll, type RollNote } from "./PianoRoll";

function confidenceBadge(score: number) {
  const pct = Math.round(score * 100);
  if (score >= 0.85) return { label: `Pitch clarity ${pct}%`, tone: "border-emerald-400/30 text-emerald-300" };
  if (score >= 0.7) return { label: `Pitch clarity ${pct}%`, tone: "border-amber-400/30 text-amber-300" };
  return { label: `Low clarity ${pct}%`, tone: "border-rose-400/30 text-rose-300" };
}

export function MelodyPanel({
  melody,
  extra,
  title = "Detected melody",
  editable = false,
}: {
  melody: Melody;
  extra?: RollNote[];
  title?: string;
  editable?: boolean;
}) {
  const { updateMelody, canUndo, canRedo, undo, redo } = useApp();
  const [active, setActive] = useState(-1);
  const [selected, setSelected] = useState(-1);
  const [mode, setMode] = useState<"none" | "notes" | "recording">("none");
  const { recording } = useRecording(melody.id); // memory, or IndexedDB after a reload
  const key = melody.key?.best;
  const flats = key ? keyPrefersFlats(key.tonic, key.mode) : false;
  const scale = useMemo(() => (key ? scaleOf(key.tonic, key.mode) : undefined), [key]);

  const roll: RollNote[] = useMemo(
    () => [...melody.notes.map((n) => ({ ...n, kind: "original" as const })), ...(extra ?? [])],
    [melody.notes, extra],
  );

  // Compute overall pitch clarity from stored value or note confidences.
  const clarity = useMemo(() => {
    if (typeof melody.analysisConfidence === "number" && melody.analysisConfidence > 0) return melody.analysisConfidence;
    if (!melody.notes.length) return null;
    const sum = melody.notes.reduce((s, n) => s + (n.confidence ?? 0.9), 0);
    return Math.round((sum / melody.notes.length) * 100) / 100;
  }, [melody.analysisConfidence, melody.notes]);

  // Reset selection & stop playback when switching melodies.
  useEffect(() => {
    setSelected(-1);
    return () => stopAllPlayback();
  }, [melody.id]);

  // Keep selected index valid after undo/redo or deletion.
  useEffect(() => {
    if (selected >= melody.notes.length) setSelected(-1);
  }, [selected, melody.notes.length]);

  // Keyboard shortcuts for Undo / Redo when editing is enabled.
  useEffect(() => {
    if (!editable) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editable, undo, redo]);

  const reset = () => {
    setMode("none");
    setActive(-1);
  };

  const playNotes = () => {
    if (mode !== "none") return stopAllPlayback();
    setMode("notes");
    playMelody(
      roll.map((n) => ({ midi: n.midi, duration: n.duration })),
      { onStep: setActive, onEnd: reset },
    );
  };

  const playRec = () => {
    if (mode !== "none") return stopAllPlayback();
    if (!recording) return;
    setMode("recording");
    playSamples(recording.samples, recording.sampleRate, reset);
  };

  const auditionNote = useCallback((midi: number) => {
    try {
      const ac = getAudioContext();
      playTone(midi, ac.currentTime + 0.01, 0.45, 0.65);
    } catch {
      /* ignore */
    }
  }, []);

  const handleSelectRollNote = useCallback(
    (index: number) => {
      const note = melody.notes[index];
      if (!note) return;
      auditionNote(note.midi);
      if (editable) setSelected((prev) => (prev === index ? -1 : index));
    },
    [melody.notes, auditionNote, editable],
  );

  const commitNotes = (nextNotes: DetectedNote[]) => {
    if (!nextNotes.length) return;
    const patch: Partial<Melody> = { notes: nextNotes };
    // Re-estimate the key automatically unless the user explicitly confirmed one.
    if (!melody.key?.confirmed) {
      const est = estimateKey(nextNotes);
      if (est) {
        patch.key = est;
        if (!melody.title || melody.title.startsWith("Idea in ")) patch.title = `Idea in ${est.best.name}`;
      }
    }
    updateMelody(patch);
  };

  const transposeSelected = (delta: number) => {
    if (selected < 0 || selected >= melody.notes.length) return;
    const target = melody.notes[selected];
    const nextMidi = Math.max(36, Math.min(96, target.midi + delta));
    if (nextMidi === target.midi) return;
    const nextNotes = melody.notes.map((n, i) => (i === selected ? { ...n, midi: nextMidi, name: midiToName(nextMidi, flats), cents: 0 } : n));
    commitNotes(nextNotes);
    auditionNote(nextMidi);
  };

  const deleteSelected = () => {
    if (selected < 0 || melody.notes.length <= 2) return;
    const nextNotes = melody.notes.filter((_, i) => i !== selected);
    setSelected(-1);
    commitNotes(nextNotes);
  };

  const exportProject = () => {
    const payload = {
      format: "keymuse.project.v1",
      exportedAt: new Date().toISOString(),
      melody,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = (melody.title ?? "melody").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 40) || "melody";
    a.href = url;
    a.download = `keymuse-${slug}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const badge = clarity !== null ? confidenceBadge(clarity) : null;
  const selNote = selected >= 0 && selected < melody.notes.length ? melody.notes[selected] : null;

  return (
    <div className="card card-pad flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="label">{title}</span>
            {badge && (
              <span className={`chip py-0.5 text-[10px] ${badge.tone}`} title="Average YIN pitch-detection clarity across your detected notes">
                {badge.label}
              </span>
            )}
          </div>
          <div className="mt-1 text-sm text-slate-400">
            {melody.notes.length} notes
            {melody.tempo ? ` · ~${melody.tempo} BPM` : ""}
            {Math.abs(melody.tuningOffsetCents) >= 5 && ` · you hummed ${Math.abs(melody.tuningOffsetCents)}¢ ${melody.tuningOffsetCents > 0 ? "sharp" : "flat"} (auto-corrected)`}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {editable && (canUndo || canRedo) && (
            <div className="inline-flex gap-1" role="group" aria-label="Edit history">
              <button onClick={undo} disabled={!canUndo} className="btn-ghost px-2.5 py-2 text-xs" title="Undo (Ctrl+Z)" aria-label="Undo edit">
                Undo
              </button>
              <button onClick={redo} disabled={!canRedo} className="btn-ghost px-2.5 py-2 text-xs" title="Redo (Ctrl+Shift+Z)" aria-label="Redo edit">
                Redo
              </button>
            </div>
          )}
          <button onClick={playNotes} className="btn-ghost" disabled={mode === "recording"} aria-pressed={mode === "notes"}>
            {mode === "notes" ? <IconStop size={16} /> : <IconPlay size={16} />}
            {mode === "notes" ? "Stop" : extra?.length ? "Play all notes" : "Play notes"}
          </button>
          {recording && (
            <button onClick={playRec} className="btn-ghost" disabled={mode === "notes"} aria-pressed={mode === "recording"}>
              {mode === "recording" ? <IconStop size={16} /> : <IconMic size={16} />}
              {mode === "recording" ? "Stop" : "Replay recording"}
            </button>
          )}
          <button onClick={exportProject} className="btn-ghost px-3 py-2 text-xs" title="Save melody project as JSON" aria-label="Save project JSON">
            <IconDownload size={14} /> JSON
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-contrast/[0.06] bg-ink-950/60">
        <PianoRoll
          notes={roll}
          activeIndex={active}
          selectedIndex={editable ? selected : -1}
          onSelectNote={handleSelectRollNote}
          scalePcs={scale}
          height={Math.min(260, Math.max(160, roll.length * 10))}
        />
      </div>

      {editable && selNote && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-muse-400/30 bg-muse-500/[0.07] px-3 py-2 text-xs" data-testid="note-editor">
          <span className="font-mono font-semibold text-fg">
            Note #{selected + 1}: {selNote.name}
          </span>
          <span className="text-slate-400">({Math.round((selNote.confidence ?? 0.9) * 100)}% clarity)</span>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <button onClick={() => transposeSelected(-1)} className="chip py-1 hover:border-muse-400/60 hover:text-fg" aria-label="Lower note by one semitone">
              −1 st
            </button>
            <button onClick={() => transposeSelected(1)} className="chip py-1 hover:border-muse-400/60 hover:text-fg" aria-label="Raise note by one semitone">
              +1 st
            </button>
            <button onClick={() => auditionNote(selNote.midi)} className="chip py-1 hover:border-muse-400/60 hover:text-fg">
              Hear
            </button>
            <button
              onClick={deleteSelected}
              disabled={melody.notes.length <= 2}
              className="chip border-rose-400/30 py-1 text-rose-300 hover:bg-rose-500/15 disabled:opacity-40"
              aria-label="Delete selected note"
            >
              <IconTrash size={12} /> Remove
            </button>
          </div>
        </div>
      )}

      <ol className="flex flex-wrap gap-1.5" aria-label="Detected notes">
        {roll.map((n, i) => (
          <li
            key={i}
            className={`flex flex-col items-center rounded-lg px-2.5 py-1 transition ${
              i === active
                ? "scale-110 bg-contrast text-ink-950"
                : editable && i === selected
                  ? "ring-2 ring-muse-400 bg-muse-500/25 text-fg"
                  : n.kind === "suggested"
                    ? "border border-dashed border-glow-400/50 bg-glow-500/10 text-glow-200"
                    : "bg-muse-500/15 text-muse-100"
            }`}
          >
            <span className="font-mono text-sm font-semibold">{n.name}</span>
            {key && (
              <span className={`font-mono text-[10px] leading-none ${i === active ? "text-ink-950/70" : "text-slate-400"}`} title="Scale degree in the key">
                {scaleDegreeLabel(n.midi, key.tonic, key.mode)}
              </span>
            )}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">
        {key && <span>Small numbers = scale degree in {key.name} (1 = home note)</span>}
        {editable && <span>Click any note on the piano roll to hear or adjust its pitch.</span>}
        {extra?.length ? (
          <>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-muse-400" /> Your melody
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-glow-300 bg-glow-500/40" /> Suggested continuation
            </span>
          </>
        ) : null}
      </div>
    </div>
  );
}
