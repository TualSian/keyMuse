"use client";

// The shared metronome lives in its own context so beat ticks only re-render metronome consumers
// (nav chip, metronome panel, practice coach) instead of the whole app.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { getAudioContext } from "@/lib/audio/engine";
import { Metronome } from "@/lib/audio/metronome";

interface MetronomeState {
  bpm: number;
  beatsPerBar: 3 | 4;
  volume: number;
  accentFirst: boolean;
  running: boolean;
  beat: number;
  setBpm: (b: number) => void;
  setBeatsPerBar: (b: 3 | 4) => void;
  setVolume: (v: number) => void;
  setAccentFirst: (a: boolean) => void;
  start: () => void;
  stop: () => void;
  toggle: () => void;
}

const MetroCtx = createContext<MetronomeState | null>(null);

export function useMetronome() {
  const c = useContext(MetroCtx);
  if (!c) throw new Error("useMetronome must be used inside <MetronomeProvider>");
  return c;
}

export function MetronomeProvider({ children }: { children: React.ReactNode }) {
  const metroRef = useRef<Metronome | null>(null);
  const [bpm, setBpmState] = useState(90);
  const [beatsPerBar, setBeatsState] = useState<3 | 4>(4);
  const [volume, setVolumeState] = useState(0.85);
  const [accentFirst, setAccentState] = useState(true);
  const [running, setRunning] = useState(false);
  const [beat, setBeat] = useState(-1);

  // The Metronome instance is the source of truth for timing; React state mirrors it for display.
  const getMetro = useCallback(() => {
    if (!metroRef.current) {
      const m = new Metronome({
        getClock: getAudioContext,
        raf: (cb) => requestAnimationFrame(cb),
        caf: (id) => cancelAnimationFrame(id),
      });
      m.onBeat = (b) => setBeat(b);
      metroRef.current = m;
    }
    return metroRef.current;
  }, []);

  useEffect(() => () => metroRef.current?.dispose(), []);

  const value = useMemo<MetronomeState>(() => {
    const start = () => {
      try {
        getMetro().start();
        setRunning(true);
      } catch {
        setRunning(false);
      }
    };
    const stop = () => {
      metroRef.current?.stop();
      setRunning(false);
    };
    return {
      bpm,
      beatsPerBar,
      volume,
      accentFirst,
      running,
      beat,
      setBpm: (b) => {
        const m = getMetro();
        m.bpm = b;
        setBpmState(m.bpm);
      },
      setBeatsPerBar: (n) => {
        getMetro().beatsPerBar = n;
        setBeatsState(n);
      },
      setVolume: (v) => {
        const m = getMetro();
        m.volume = v;
        setVolumeState(m.volume);
      },
      setAccentFirst: (a) => {
        const m = getMetro();
        m.accentFirst = a;
        setAccentState(a);
      },
      start,
      stop,
      toggle: () => (metroRef.current?.running ? stop() : start()),
    };
  }, [bpm, beatsPerBar, volume, accentFirst, running, beat, getMetro]);

  return <MetroCtx.Provider value={value}>{children}</MetroCtx.Provider>;
}
