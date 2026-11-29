import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { SupabaseStore } from "@/lib/comm/supabase-store";
import { applyStatus } from "@/lib/comm/outbox";
import { statusEvents, verifySignature } from "@/lib/comm/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Meta webhook: GET = subscription handshake (COMM_WA_VERIFY_TOKEN); POST = signed status receipts
 *  (X-Hub-Signature-256 over the raw body with COMM_WA_APP_SECRET). Unsigned or wrongly signed bodies are refused. */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams, token = process.env.COMM_WA_VERIFY_TOKEN?.trim();
  if (!token || q.get("hub.mode") !== "subscribe" || q.get("hub.verify_token") !== token) return new NextResponse("Forbidden", { status: 403 });
  return new NextResponse(q.get("hub.challenge") || "", { status: 200, headers: { "Content-Type": "text/plain" } });
}

export async function POST(request: NextRequest) {
  const secret = process.env.COMM_WA_APP_SECRET?.trim();
  if (!secret) return NextResponse.json({ error: "Webhook is not configured." }, { status: 503 });
  const raw = await request.text();
  if (!verifySignature(raw, request.headers.get("x-hub-signature-256"), secret)) return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  const db = createAdminClient();
  if (!db) return NextResponse.json({ error: "Service role is not configured." }, { status: 503 });
  let body: unknown; try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
  const store = new SupabaseStore(db), out: Record<string, number> = {};
  for (const ev of statusEvents(body)) { const r = await applyStatus(store, ev, new Date()); out[r] = (out[r] || 0) + 1; }
  return NextResponse.json({ ok: true, ...out });
}
