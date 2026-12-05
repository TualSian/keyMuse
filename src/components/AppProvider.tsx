"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { GeminiStatus } from "@/lib/ai/types";
import { clearRecordings, deleteRecording, loadRecording, saveRecording, type StoredRecording } from "@/lib/storage/recordings";
import type { Arrangement, Melody, ProgressionSelection } from "@/lib/music/types";

const RECENT_KEY = "keymuse.recent.v1";
const CURRENT_KEY = "keymuse.current.v1";
const PREFS_KEY = "keymuse.prefs.v1";
const MAX_RECENT = 8;
const MAX_HISTORY = 30;

// Raw audio: in memory for this session, plus IndexedDB (binary) so it survives reloads. Never uploaded.
const recordings = new Map<string, StoredRecording>();

/** Cache key for AI results: tied to the melody AND its key, so changing the key never shows stale answers. */
export function aiCacheKey(m: Melody, task: string, suffix = ""): string {
  return `${m.id}:${m.key?.best.name ?? "?"}:${task}${suffix}`;
}

interface AppState {
  melody: Melody | null;
  recent: Melody[];
  setMelody: (m: Melody, recording?: StoredRecording) => void;
  updateMelody: (patch: Partial<Melody>) => void;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  renameMelody: (id: string, title: string) => void;
  loadMelody: (id: string) => void;
  deleteMelody: (id: string) => void;
  clearCurrent: () => void;
  clearAll: () => void;
  getRecording: (id: string) => StoredRecording | undefined;
  selectProgression: (sel: Omit<ProgressionSelection, "key">) => void;
  arrangement: Arrangement;
  setArrangement: (a: Arrangement) => void;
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

/** The original recording for a melody: from memory, else IndexedDB (after a reload). */
export function useRecording(id: string | undefined): { recording: StoredRecording | undefined; loading: boolean } {
  const [state, setState] = useState<{ id?: string; recording?: StoredRecording; loading: boolean }>({ loading: false });
  useEffect(() => {
    if (!id) return setState({ loading: false });
    const mem = recordings.get(id);
    if (mem) return setState({ id, recording: mem, loading: false });
    let alive = true;
    setState({ id, loading: true });
    loadRecording(id).then((r) => {
      if (!alive) return;
      if (r) recordings.set(id, r);
      setState({ id, recording: r, loading: false });
    });
    return () => {
      alive = false;
    };
  }, [id]);
  return state.id === id ? { recording: state.recording, loading: state.loading } : { recording: id ? recordings.get(id) : undefined, loading: !!id && !recordings.has(id) };
}

/** The progression to arrange: the user's choice if it belongs to the current key, else the first suggestion. */
export function selectionFor(melody: Melody, fallback?: { name: string; chords: string[]; source: "theory" | "gemini" }): ProgressionSelection | null {
  const key = melody.key?.best.name ?? "";
  if (melody.selection && melody.selection.key === key) return melody.selection;
  return fallback ? { ...fallback, key } : null;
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
  const [arrangement, setArrangementState] = useState<Arrangement>("guitar");
  const [ready, setReady] = useState(false);
  const [historyState, setHistoryState] = useState<{ canUndo: boolean; canRedo: boolean }>({ canUndo: false, canRedo: false });
  const melodyRef = useRef<Melody | null>(null);
  const recentRef = useRef<Melody[]>([]);
  const pastRef = useRef<Melody[]>([]);
  const futureRef = useRef<Melody[]>([]);

  const syncHistoryFlags = useCallback(() => {
    setHistoryState({ canUndo: pastRef.current.length > 0, canRedo: futureRef.current.length > 0 });
  }, []);

  const clearHistory = useCallback(() => {
    pastRef.current = [];
    futureRef.current = [];
    setHistoryState({ canUndo: false, canRedo: false });
  }, []);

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
    const prefs = readLS<{ arrangement?: Arrangement }>(PREFS_KEY, {});
    melodyRef.current = cur;
    recentRef.current = list;
    setRecent(list);
    setMelodyState(cur);
    if (prefs.arrangement === "vocal" || prefs.arrangement === "piano" || prefs.arrangement === "guitar") setArrangementState(prefs.arrangement);
    setReady(true);
    refreshGeminiStatus();
  }, [refreshGeminiStatus]);

  const setMelody = useCallback<AppState["setMelody"]>(
    (m, recording) => {
      clearHistory();
      if (recording) {
        recordings.set(m.id, recording);
        void saveRecording(m.id, recording);
      }
      const all = [m, ...recentRef.current.filter((p) => p.id !== m.id)];
      for (const old of all.slice(MAX_RECENT)) {
        recordings.delete(old.id);
        void deleteRecording(old.id);
      }
      commit(m, all.slice(0, MAX_RECENT));
    },
    [commit, clearHistory],
  );

  const updateMelody = useCallback<AppState["updateMelody"]>(
    (patch) => {
      const cur = melodyRef.current;
      if (!cur) return;
      pastRef.current = [...pastRef.current.slice(-(MAX_HISTORY - 1)), cur];
      futureRef.current = [];
      syncHistoryFlags();
      const next = { ...cur, ...patch };
      commit(
        next,
        recentRef.current.map((p) => (p.id === next.id ? next : p)),
      );
    },
    [commit, syncHistoryFlags],
  );

  const undo = useCallback(() => {
    const cur = melodyRef.current;
    const prev = pastRef.current.pop();
    if (!cur || !prev || prev.id !== cur.id) {
      if (prev) pastRef.current.push(prev);
      return;
    }
    futureRef.current.push(cur);
    syncHistoryFlags();
    commit(
      prev,
      recentRef.current.map((p) => (p.id === prev.id ? prev : p)),
    );
  }, [commit, syncHistoryFlags]);

  const redo = useCallback(() => {
    const cur = melodyRef.current;
    const next = futureRef.current.pop();
    if (!cur || !next || next.id !== cur.id) {
      if (next) futureRef.current.push(next);
      return;
    }
    pastRef.current.push(cur);
    syncHistoryFlags();
    commit(
      next,
      recentRef.current.map((p) => (p.id === next.id ? next : p)),
    );
  }, [commit, syncHistoryFlags]);

  const renameMelody = useCallback(
    (id: string, title: string) => {
      const t = title.trim().slice(0, 60);
      if (!t) return;
      const list = recentRef.current.map((p) => (p.id === id ? { ...p, title: t } : p));
      const cur = melodyRef.current?.id === id ? { ...melodyRef.current, title: t } : melodyRef.current;
      commit(cur, list);
    },
    [commit],
  );

  const loadMelody = useCallback(
    (id: string) => {
      const m = recentRef.current.find((r) => r.id === id);
      if (m) {
        clearHistory();
        commit(m, recentRef.current);
      }
    },
    [commit, clearHistory],
  );

  const deleteMelody = useCallback(
    (id: string) => {
      if (melodyRef.current?.id === id) clearHistory();
      recordings.delete(id);
      void deleteRecording(id);
      commit(
        melodyRef.current?.id === id ? null : melodyRef.current,
        recentRef.current.filter((p) => p.id !== id),
      );
    },
    [commit, clearHistory],
  );

  const clearCurrent = useCallback(() => {
    clearHistory();
    commit(null, recentRef.current);
  }, [commit, clearHistory]);

  const clearAll = useCallback(() => {
    clearHistory();
    recordings.clear();
    void clearRecordings();
    setAiCacheState({});
    commit(null, []);
  }, [commit, clearHistory]);

  const selectProgression = useCallback<AppState["selectProgression"]>(
    (sel) => {
      const cur = melodyRef.current;
      if (!cur) return;
      updateMelody({ selection: { ...sel, key: cur.key?.best.name ?? "" } });
    },
    [updateMelody],
  );

  const setArrangement = useCallback((a: Arrangement) => {
    setArrangementState(a);
    writeLS(PREFS_KEY, { arrangement: a });
  }, []);

  const setAiCache = useCallback((key: string, value: unknown) => setAiCacheState((c) => ({ ...c, [key]: value })), []);
  const getRecording = useCallback((id: string) => recordings.get(id), []);

  const value = useMemo<AppState>(
    () => ({
      melody,
      recent,
      setMelody,
      updateMelody,
      canUndo: historyState.canUndo,
      canRedo: historyState.canRedo,
      undo,
      redo,
      renameMelody,
      loadMelody,
      deleteMelody,
      clearCurrent,
      clearAll,
      getRecording,
      selectProgression,
      arrangement,
      setArrangement,
      aiCache,
      setAiCache,
      geminiStatus,
      refreshGeminiStatus: () => refreshGeminiStatus(true),
      ready,
    }),
    [melody, recent, setMelody, updateMelody, historyState, undo, redo, renameMelody, loadMelody, deleteMelody, clearCurrent, clearAll, getRecording, selectProgression, arrangement, setArrangement, aiCache, setAiCache, geminiStatus, refreshGeminiStatus, ready],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
