import { NextRequest, NextResponse } from "next/server";
import { geminiStatus } from "@/lib/ai/gemini";
import { handleAiRequest } from "@/lib/ai/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60; // seconds — allow for model thinking on serverless hosts

/** GET /api/gemini — configuration + verified model status (never exposes the key). */
export async function GET(req: NextRequest) {
  const status = await geminiStatus({ force: req.nextUrl.searchParams.get("refresh") === "1" });
  return NextResponse.json(status, { headers: { "Cache-Control": "no-store" } });
}

/** POST /api/gemini — validated AI task (chords | continue | explain | practice | interpret). */
export async function POST(req: NextRequest) {
  const len = Number(req.headers.get("content-length"));
  const { status, body } = await handleAiRequest(() => req.text(), {
    ip: req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local",
    origin: req.headers.get("origin"),
    host: req.headers.get("x-forwarded-host") ?? req.headers.get("host"),
    contentLength: Number.isFinite(len) ? len : null,
  });
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
