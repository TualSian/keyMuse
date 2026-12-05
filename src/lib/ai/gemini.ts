import "server-only";

// Server-side client for the official Gemini REST API (models.generateContent + models.get).
// Configuration comes only from server environment variables; the key never reaches the browser.
//
// Verified against Google's docs (Dec 2026):
//  - POST {base}/v1beta/models/{model}:generateContent, header x-goog-api-key
//  - generationConfig.responseMimeType "application/json" + responseJsonSchema (JSON Schema)
//  - generationConfig.thinkingConfig.thinkingLevel (Gemini 3+; Gemini 4 accepts LOW/MEDIUM/HIGH/XHIGH)
//  - thinking tokens count against maxOutputTokens; temperature/topP/topK are deprecated → not sent
//  - GET {base}/v1beta/models/{model} returns displayName + supportedGenerationMethods

import type { GeminiStatus } from "./types";

export class GeminiUnavailableError extends Error {}
export class GeminiError extends Error {}

const THINKING_LEVELS = ["minimal", "low", "medium", "high", "xhigh"];

export interface GeminiConfig {
  apiKey?: string;
  model: string;
  thinkingLevel: string | null; // null → don't send thinkingConfig (model default)
  maxOutputTokens: number;
  baseUrl: string;
  configured: boolean;
  missing: string[];
}

export function geminiConfig(env: Record<string, string | undefined> = process.env): GeminiConfig {
  const apiKey = env.GEMINI_API_KEY?.trim() || undefined;
  // No hidden default model: the operator chooses it explicitly, so nothing is silently substituted.
  const model = (env.GEMINI_MODEL ?? "").trim().replace(/[^a-zA-Z0-9.\-_]/g, "");
  const tl = (env.GEMINI_THINKING_LEVEL ?? "low").trim().toLowerCase();
  const thinkingLevel = ["", "off", "none", "default"].includes(tl) ? null : THINKING_LEVELS.includes(tl) ? tl.toUpperCase() : "LOW";
  const base = (env.GEMINI_API_BASE_URL ?? "").trim();
  const baseUrl = (/^https?:\/\/[^\s]+$/i.test(base) ? base : "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
  const missing = [...(apiKey ? [] : ["GEMINI_API_KEY"]), ...(model ? [] : ["GEMINI_MODEL"])];
  return { apiKey, model, thinkingLevel, maxOutputTokens: 16384, baseUrl, configured: missing.length === 0, missing };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function errorDetail(res: Response): Promise<string> {
  try {
    const j = await res.json();
    return String(j?.error?.message ?? "");
  } catch {
    return "";
  }
}

export interface GenerateOptions {
  system: string;
  prompt: string;
  schema: object;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
}

export interface GenerateResult {
  data: unknown;
  model: string;
  modelVersion?: string;
}

export async function generateJson(opts: GenerateOptions): Promise<GenerateResult> {
  const cfg = geminiConfig(opts.env);
  const doFetch = opts.fetchImpl ?? fetch;
  if (!cfg.configured) throw new GeminiUnavailableError(`Gemini is not configured: set ${cfg.missing.join(" and ")} (in .env.local locally, or as Cloud Run environment variables / secrets).`);
  const url = `${cfg.baseUrl}/v1beta/models/${cfg.model}:generateContent`;

  let useSchema = true;
  let useThinking = cfg.thinkingLevel !== null;
  let transientRetries = 1;

  for (let attempt = 0; attempt < 5; attempt++) {
    const body = {
      systemInstruction: { parts: [{ text: opts.system }] },
      contents: [{ role: "user", parts: [{ text: opts.prompt }] }],
      generationConfig: {
        responseMimeType: "application/json",
        ...(useSchema ? { responseJsonSchema: opts.schema } : {}),
        maxOutputTokens: cfg.maxOutputTokens,
        ...(useThinking ? { thinkingConfig: { thinkingLevel: cfg.thinkingLevel } } : {}),
      },
    };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 45000);
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.apiKey as string },
        body: JSON.stringify(body),
        signal: controller.signal,
        cache: "no-store",
      });
    } catch (e) {
      if ((e as Error).name === "AbortError") throw new GeminiError("Gemini took too long to respond. Try again, or set GEMINI_THINKING_LEVEL=low.");
      if (transientRetries-- > 0) {
        await sleep(600);
        continue;
      }
      throw new GeminiUnavailableError("Could not reach the Gemini API (network error).");
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      const detail = await errorDetail(res);
      if (res.status === 400) {
        // Some models reject optional fields; drop the offending one and retry rather than failing.
        if (useThinking && /thinking/i.test(detail)) {
          useThinking = false;
          continue;
        }
        if (useSchema && /schema/i.test(detail)) {
          useSchema = false; // JSON mime type + server-side validation still apply
          continue;
        }
        if (/api[ _-]?key/i.test(detail)) throw new GeminiUnavailableError("Gemini rejected the API key. Check GEMINI_API_KEY.");
        throw new GeminiError(`Gemini rejected the request${detail ? `: ${detail.slice(0, 200)}` : "."}`);
      }
      if (res.status === 401 || res.status === 403) throw new GeminiUnavailableError("Gemini rejected the API key (or it lacks access to this model). Check GEMINI_API_KEY.");
      if (res.status === 404) throw new GeminiUnavailableError(`Gemini model "${cfg.model}" was not found. Check GEMINI_MODEL (e.g. gemini-4-hydrogen).`);
      if (res.status === 429) {
        const retryAfter = res.headers.get("retry-after");
        const waitHint = retryAfter && /^\d+$/.test(retryAfter.trim()) ? ` (retry in ~${retryAfter.trim()}s)` : "";
        throw new GeminiError(`Gemini rate limit or quota reached${waitHint} — please wait a moment and try again.`);
      }
      if (res.status >= 500 && transientRetries-- > 0) {
        await sleep(800);
        continue;
      }
      throw new GeminiError(`Gemini is temporarily unavailable (HTTP ${res.status})${detail ? `: ${detail.slice(0, 160)}` : ""}.`);
    }

    let json: Record<string, unknown>;
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      throw new GeminiError("Gemini returned a response that was not JSON.");
    }
    const modelVersion = typeof json.modelVersion === "string" ? json.modelVersion : undefined;
    const block = (json.promptFeedback as { blockReason?: string } | undefined)?.blockReason;
    if (block) throw new GeminiError(`Gemini blocked the request (${block}).`);
    const cand = (json.candidates as { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[] | undefined)?.[0];
    if (!cand) throw new GeminiError("Gemini returned no answer.");
    const text = (cand.content?.parts ?? [])
      .filter((p) => !p.thought)
      .map((p) => p.text ?? "")
      .join("")
      .trim();
    if (!text) throw new GeminiError(`Gemini returned an empty response (${cand.finishReason ?? "unknown reason"}).`);
    const parsed = parseJsonLoose(text);
    if (parsed === undefined) {
      if (cand.finishReason === "MAX_TOKENS") throw new GeminiError("Gemini's answer was cut off by the output-token limit. Try again, or lower GEMINI_THINKING_LEVEL.");
      throw new GeminiError("Gemini returned malformed JSON.");
    }
    return { data: parsed, model: cfg.model, modelVersion };
  }
  throw new GeminiError("Gemini request failed after retries.");
}

/** JSON.parse that tolerates code fences or leading prose around a single object. */
export function parseJsonLoose(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    const m = /\{[\s\S]*\}/.exec(text);
    if (m) {
      try {
        return JSON.parse(m[0]);
      } catch {
        /* fall through */
      }
    }
    return undefined;
  }
}

// ---------- Status / model verification (cached) ----------

let statusCache: { at: number; sig: string; status: GeminiStatus } | null = null;

/** Verify the configured model exists and supports generateContent (models.get). Cached. */
export async function geminiStatus(opts: { force?: boolean; fetchImpl?: typeof fetch; env?: Record<string, string | undefined> } = {}): Promise<GeminiStatus> {
  const cfg = geminiConfig(opts.env);
  const thinkingLevel = cfg.thinkingLevel ?? "model default";
  if (!cfg.configured) {
    return { configured: false, status: "not_configured", model: cfg.model, message: `Set ${cfg.missing.join(" and ")} to enable Gemini (.env.local locally; env vars / Secret Manager on Cloud Run).`, thinkingLevel };
  }
  const sig = `${cfg.baseUrl}|${cfg.model}|${cfg.apiKey?.length}|${cfg.apiKey?.slice(-4)}`;
  const ttl = statusCache?.status.status === "ok" ? 10 * 60_000 : 60_000;
  if (!opts.force && statusCache && statusCache.sig === sig && Date.now() - statusCache.at < ttl) return statusCache.status;

  const doFetch = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let status: GeminiStatus;
  try {
    const res = await doFetch(`${cfg.baseUrl}/v1beta/models/${cfg.model}`, {
      headers: { "x-goog-api-key": cfg.apiKey as string },
      signal: controller.signal,
      cache: "no-store",
    });
    if (res.ok) {
      const j = (await res.json().catch(() => ({}))) as { displayName?: string; supportedGenerationMethods?: string[] };
      const methods = Array.isArray(j.supportedGenerationMethods) ? j.supportedGenerationMethods : null;
      status =
        methods && !methods.includes("generateContent")
          ? { configured: true, status: "model_not_found", model: cfg.model, displayName: j.displayName, message: `"${cfg.model}" exists but does not support generateContent. Choose another GEMINI_MODEL.`, thinkingLevel }
          : { configured: true, status: "ok", model: cfg.model, displayName: j.displayName, message: `Connected to ${j.displayName ?? cfg.model}.`, thinkingLevel };
    } else {
      const detail = await errorDetail(res);
      if (res.status === 404) status = { configured: true, status: "model_not_found", model: cfg.model, message: `Gemini model "${cfg.model}" was not found. Check GEMINI_MODEL (e.g. gemini-4-hydrogen).`, thinkingLevel };
      else if (res.status === 401 || res.status === 403 || (res.status === 400 && /api[ _-]?key/i.test(detail)))
        status = { configured: true, status: "key_rejected", model: cfg.model, message: "Gemini rejected the API key. Check GEMINI_API_KEY.", thinkingLevel };
      else status = { configured: true, status: "unverified", model: cfg.model, message: `Couldn't verify the model (HTTP ${res.status}); AI requests will still be attempted.`, thinkingLevel };
    }
  } catch {
    status = { configured: true, status: "unreachable", model: cfg.model, message: "Couldn't reach the Gemini API from the server. Local features keep working.", thinkingLevel };
  } finally {
    clearTimeout(timer);
  }
  statusCache = { at: Date.now(), sig, status };
  return status;
}

/** Test helper: reset the status cache. */
export function _resetGeminiStatusCache() {
  statusCache = null;
}
