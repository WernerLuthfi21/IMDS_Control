import { NextRequest, NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { canAccessImdsTracker } from "@/lib/security/imds-tracker";
import { DEFAULT_CONFIG, sanitizeConfig } from "@/lib/followup/center";
import { cleanModelPrefs, sanitizePdfSettings } from "@/lib/followup/pdf-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Tracker PDF settings shared by the team (models in the PDF / dashboard, labels, colours, progress rule), kept in
 * followup_config.pdfSettings. GET → the current settings. PUT {models, working} → saved for everyone (the rest of
 * the follow-up config is left exactly as it is; a concurrent save is retried).
 */
export async function GET() {
  const auth = await getAuthContext();
  if (!auth.userId) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!canAccessImdsTracker(auth.role)) return NextResponse.json({ error: "Internal workspace access required." }, { status: 403 });
  const db = await createClient(); if (!db) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data } = await db.from("imds_tracker_settings").select("value").eq("key", "followup_config").maybeSingle();
  return NextResponse.json({ settings: sanitizeConfig(data?.value ?? DEFAULT_CONFIG).pdfSettings }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PUT(request: NextRequest) {
  const auth = await getAuthContext();
  if (!auth.userId) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!["admin", "preparer", "reviewer"].includes(auth.role || "")) return NextResponse.json({ error: "Admin, preparer or reviewer role is required to change the PDF settings." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { models?: unknown; working?: unknown; opts?: unknown } | null;
  if (!body) return NextResponse.json({ error: "Settings are required." }, { status: 400 });
  const db = await createClient(); if (!db) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const settings = sanitizePdfSettings({ models: cleanModelPrefs(body.models), working: body.working === true, opts: body.opts, at: new Date().toISOString(), by: auth.email || auth.userId });
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data: row, error } = await db.from("imds_tracker_settings").select("value,version").eq("key", "followup_config").maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    // Keep everything else of the stored config untouched (raw value, not re-sanitised).
    const value = { ...((row?.value as Record<string, unknown>) || DEFAULT_CONFIG), pdfSettings: settings };
    if (!row) {
      const { error: e } = await db.from("imds_tracker_settings").insert({ key: "followup_config", value, version: 1, updated_by: auth.userId });
      if (!e) return NextResponse.json({ settings });
      if (!/duplicate|unique/i.test(e.message)) return NextResponse.json({ error: e.message }, { status: 500 });
      continue;
    }
    const { data: up, error: e } = await db.from("imds_tracker_settings").update({ value, version: Number(row.version) + 1, updated_by: auth.userId, updated_at: new Date().toISOString() })
      .eq("key", "followup_config").eq("version", row.version).select("version");
    if (e) return NextResponse.json({ error: e.message }, { status: 500 });
    if (up?.length) return NextResponse.json({ settings });
  }
  return NextResponse.json({ error: "Someone else saved settings at the same moment. Try again." }, { status: 409 });
}
