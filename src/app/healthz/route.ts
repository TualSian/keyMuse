import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Liveness probe for Cloud Run / load balancers. Never touches Gemini or secrets. */
export function GET() {
  return NextResponse.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
}
