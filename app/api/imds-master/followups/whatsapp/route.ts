import { NextRequest, NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { canAccessImdsTracker } from "@/lib/security/imds-tracker";
import { WA_STATUSES, lastWaBySupplier, sanitizeWaLog } from "@/lib/followup/whatsapp-log";

export const dynamic = "force-dynamic";

/**
 * WhatsApp blast log for the Tracker. Nothing here sends a WhatsApp message: the browser opens WhatsApp with the text
 * filled in and a person presses Send. GET = last WhatsApp action per supplier (60 days); POST = record one action.
 */
async function ctx() {
  const auth = await getAuthContext();
  if (!auth.configured) return { error: NextResponse.json({ error: "Supabase is not configured." }, { status: 503 }) };
  if (!auth.userId) return { error: NextResponse.json({ error: "Authentication required." }, { status: 401 }) };
  if (!canAccessImdsTracker(auth.role)) return { error: NextResponse.json({ error: "Internal workspace access required." }, { status: 403 }) };
  const supabase = await createClient();
  if (!supabase) return { error: NextResponse.json({ error: "Supabase is not configured." }, { status: 503 }) };
  return { auth, supabase };
}

export async function GET() {
  const c = await ctx(); if ("error" in c) return c.error;
  const since = new Date(Date.now() - 60 * 86400000).toISOString();
  const { data, error } = await c.supabase.from("imds_tracker_followup_logs").select("supplier_name,status,sent_at,created_at")
    .in("status", [...WA_STATUSES]).gte("created_at", since).order("created_at", { ascending: false }).limit(5000);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ last: lastWaBySupplier(data || []) }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest) {
  const c = await ctx(); if ("error" in c) return c.error;
  const row = sanitizeWaLog(await request.json().catch(() => null));
  if (typeof row === "string") return NextResponse.json({ error: row }, { status: 422 });
  const now = new Date().toISOString();
  const { error } = await c.supabase.from("imds_tracker_followup_logs").insert({ ...row, cc_emails: [], sent_by: c.auth.userId, sent_at: row.status === "WA_SENT" ? now : null });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, at: now }, { headers: { "Cache-Control": "no-store" } });
}
