"use client";

import type { Melody } from "../music/types";
import type { AiRequest, AiResponse, AiResultMap, AiTask } from "./types";

export function melodyPayload(m: Melody) {
  return {
    detected_notes: m.notes.map((n) => n.name),
    durations: m.notes.map((n) => Math.round(n.duration * 100) / 100),
    estimated_key: m.key?.best.name ?? "C major",
    confidence: m.key?.confirmed ? 1 : (m.key?.confidence ?? 0.3),
    key_confirmed: !!m.key?.confirmed,
    alternative_keys: m.key?.alternatives.map((a) => a.name) ?? [],
    tempo: m.tempo,
  };
}

export async function callAi<T extends AiTask>(
  task: T,
  melody: Melody,
  extra: Partial<Pick<AiRequest, "question" | "level" | "chords">> = {},
): Promise<AiResponse<AiResultMap[T]>> {
  try {
    const res = await fetch("/api/gemini", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ task, ...melodyPayload(melody), ...extra }),
    });
    const json = (await res.json()) as AiResponse<AiResultMap[T]>;
    if (!res.ok && !json.error) json.error = `Request failed (${res.status})`;
    return json;
  } catch {
    return { ok: false, unavailable: true, error: "Network error — couldn't reach the KeyMuse server." };
  }
}
