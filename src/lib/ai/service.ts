import "server-only";

// Business logic behind POST /api/gemini, independent of Next.js so it can be unit-tested.

import { generateJson, GeminiUnavailableError, type GenerateOptions, type GenerateResult } from "./gemini";
import { buildPrompt, RESPONSE_SCHEMAS, SYSTEM_INSTRUCTION } from "./prompts";
import type { AiResponse } from "./types";
import { validateChords, validateContinue, validateExplain, validateInterpret, validatePractice, validateRequest, ValidationError } from "./validate";

export const MAX_BODY_BYTES = 20_000;
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 30;

// Tiny in-memory rate limiter (per IP, per server instance) to protect the API key.
const hits = new Map<string, number[]>();
export function rateLimited(ip: string, now = Date.now()): boolean {
  const list = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > MAX_PER_WINDOW;
}
export function _resetRateLimit() {
  hits.clear();
}

export interface RequestContext {
  ip: string;
  origin?: string | null;
  host?: string | null;
  contentLength?: number | null;
}

export interface ServiceResult {
  status: number;
  body: AiResponse<unknown>;
}

type Generate = (o: GenerateOptions) => Promise<GenerateResult>;

const fail = (status: number, error: string, extra: Partial<AiResponse<never>> = {}): ServiceResult => ({ status, body: { ok: false, error, ...extra } });

/** Reject cross-site browser calls: if an Origin header is present it must match our host. */
export function originAllowed(origin?: string | null, host?: string | null): boolean {
  if (!origin || !host) return true; // same-origin fetches and server tools may omit Origin
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function handleAiRequest(readBody: () => Promise<string>, ctx: RequestContext, generate: Generate = generateJson): Promise<ServiceResult> {
  if (!originAllowed(ctx.origin, ctx.host)) return fail(403, "Cross-origin requests are not allowed.");
  if (ctx.contentLength && ctx.contentLength > MAX_BODY_BYTES) return fail(413, "Request too large.");
  if (rateLimited(ctx.ip)) return fail(429, "Too many requests — please slow down.");

  const raw = await readBody();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return fail(413, "Request too large.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fail(400, "Invalid JSON.");
  }
  let input;
  try {
    input = validateRequest(parsed);
  } catch (e) {
    return fail(400, (e as Error).message);
  }

  try {
    const result = await generate({ system: SYSTEM_INSTRUCTION, prompt: buildPrompt(input), schema: RESPONSE_SCHEMAS[input.task] });
    let data: unknown;
    switch (input.task) {
      case "chords":
        data = validateChords(result.data, input);
        break;
      case "continue":
        data = validateContinue(result.data, input);
        break;
      case "explain":
        data = validateExplain(result.data);
        break;
      case "practice":
        data = validatePractice(result.data, input);
        break;
      case "interpret":
        data = validateInterpret(result.data);
        break;
    }
    return { status: 200, body: { ok: true, data, model: result.model, model_version: result.modelVersion } };
  } catch (e) {
    if (e instanceof GeminiUnavailableError) return fail(503, e.message, { unavailable: true });
    const msg = e instanceof ValidationError ? `Gemini's answer didn't pass validation (${e.message}).` : (e as Error).message || "Unknown error";
    console.error("[gemini]", input.task, msg);
    return fail(502, msg);
  }
}
