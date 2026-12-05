"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { GeminiStatus } from "@/lib/ai/types";
import type { Melody } from "@/lib/music/types";

const RECENT_KEY = "keymuse.recent.v1";
const CURRENT_KEY = "keymuse.current.v1";
const MAX_RECENT = 8;

// Raw audio for replay lives in memory only (too large for localStorage, and never uploaded).
const recordings = new Map<string, { samples: Float32Array; sampleRate: number }>();

/** Cache key for AI results: tied to the melody AND its key, so changing the key never shows stale answers. */
export function aiCacheKey(m: Melody, task: string, suffix = ""): string {
  return `${m.id}:${m.key?.best.name ?? "?"}:${task}${suffix}`;
}

interface AppState {
  melody: Melody | null;
  recent: Melody[];
  setMelody: (m: Melody, recording?: { samples: Float32Array; sampleRate: number }) => void;
  updateMelody: (patch: Partial<Melody>) => void;
  loadMelody: (id: string) => void;
  deleteMelody: (id: string) => void;
  getRecording: (id: string) => { samples: Float32Array; sampleRate: number } | undefined;
  aiCache: Record<string, unknown>;
  setAiCache: (key: string, value: unknown) => void;
  geminiStatus: GeminiStatus | null;
  refreshGeminiStatus: () => void;
  ready: boolean;
}

const Ctx = createContext<AppState | null>(null);

export function useApp() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp must be used inside <AppProvider>");
  return c;
}

function readLS<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLS(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or disabled — ignore */
  }
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [melody, setMelodyState] = useState<Melody | null>(null);
  const [recent, setRecent] = useState<Melody[]>([]);
  const [aiCache, setAiCacheState] = useState<Record<string, unknown>>({});
  const [geminiStatus, setGeminiStatus] = useState<GeminiStatus | null>(null);
  const [ready, setReady] = useState(false);
  const melodyRef = useRef<Melody | null>(null);
  const recentRef = useRef<Melody[]>([]);

  // single place that updates state + storage (keeps state updaters free of side effects)
  const commit = useCallback((m: Melody | null, list: Melody[]) => {
    melodyRef.current = m;
    recentRef.current = list;
    setMelodyState(m);
    setRecent(list);
    writeLS(CURRENT_KEY, m);
    writeLS(RECENT_KEY, list);
  }, []);

  const refreshGeminiStatus = useCallback((force = false) => {
    fetch(`/api/gemini${force ? "?refresh=1" : ""}`)
      .then((r) => r.json())
      .then((j: GeminiStatus) => setGeminiStatus(j))
      .catch(() => setGeminiStatus({ configured: false, status: "unreachable", model: "", message: "Couldn't reach the KeyMuse server." }));
  }, []);

  useEffect(() => {
    const list = readLS<Melody[]>(RECENT_KEY, []);
    const cur = readLS<Melody | null>(CURRENT_KEY, null);
    melodyRef.current = cur;
    recentRef.current = list;
    setRecent(list);
    setMelodyState(cur);
    setReady(true);
    refreshGeminiStatus();
  }, [refreshGeminiStatus]);

  const setMelody = useCallback<AppState["setMelody"]>(
    (m, recording) => {
      if (recording) recordings.set(m.id, recording);
      commit(m, [m, ...recentRef.current.filter((p) => p.id !== m.id)].slice(0, MAX_RECENT));
    },
    [commit],
  );

  const updateMelody = useCallback<AppState["updateMelody"]>(
    (patch) => {
      const cur = melodyRef.current;
      if (!cur) return;
      const next = { ...cur, ...patch };
      commit(
        next,
        recentRef.current.map((p) => (p.id === next.id ? next : p)),
      );
    },
    [commit],
  );

  const loadMelody = useCallback(
    (id: string) => {
      const m = recentRef.current.find((r) => r.id === id);
      if (m) commit(m, recentRef.current);
    },
    [commit],
  );

  const deleteMelody = useCallback(
    (id: string) => {
      recordings.delete(id);
      commit(
        melodyRef.current?.id === id ? null : melodyRef.current,
        recentRef.current.filter((p) => p.id !== id),
      );
    },
    [commit],
  );

  const setAiCache = useCallback((key: string, value: unknown) => setAiCacheState((c) => ({ ...c, [key]: value })), []);
  const getRecording = useCallback((id: string) => recordings.get(id), []);

  const value = useMemo<AppState>(
    () => ({
      melody,
      recent,
      setMelody,
      updateMelody,
      loadMelody,
      deleteMelody,
      getRecording,
      aiCache,
      setAiCache,
      geminiStatus,
      refreshGeminiStatus: () => refreshGeminiStatus(true),
      ready,
    }),
    [melody, recent, setMelody, updateMelody, loadMelody, deleteMelody, getRecording, aiCache, setAiCache, geminiStatus, refreshGeminiStatus, ready],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
