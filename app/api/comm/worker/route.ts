import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { SupabaseStore } from "@/lib/comm/supabase-store";
import { dueSlots } from "@/lib/comm/schedule";
import { planRun, workOnce } from "@/lib/comm/outbox";
import { emailProvider, waModeFor, whatsappProvider, workerEnabled } from "@/lib/comm/runtime";
import { syncImdsContacts } from "@/lib/comm/imds-sync";
import { syncJudgementContacts } from "@/lib/comm/judgement-sync";
import type { Campaign } from "@/lib/comm/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Communication worker (cron, `Authorization: Bearer $CRON_SECRET`). Off unless COMM_WORKER_ENABLED=1.
 * 1) plans due slots of active campaigns (missed slots are recorded, not sent late); 2) expires crashed hand-offs to
 * UNKNOWN; 3) claims and dispatches jobs through the configured official provider. Without a provider it plans and
 * reconciles only. Emergency stop: COMM_EMERGENCY_STOP=1.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 503 });
  if (request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const db = createAdminClient();
  if (!db) return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY is not set." }, { status: 503 });
  // On when COMM_WORKER_ENABLED=1, or as soon as a WA Relay is paired from Follow-up & Campaigns.
  const mode = await waModeFor(db);
  const mail = emailProvider();
  if (!workerEnabled() && mode !== "relay" && !mail) return NextResponse.json({ off: true, note: "No WhatsApp relay paired, no e-mail flow and COMM_WORKER_ENABLED is not 1; nothing ran." });
  const store = new SupabaseStore(db), now = new Date(), planned: unknown[] = [];
  const { data: active, error } = await db.from("comm_campaigns").select("id,purpose,audience").eq("status", "active").limit(200);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  // IMDS campaigns send each supplier its current outstanding parts: refresh the IMDS contacts first.
  let imds: unknown = null, judgement: unknown = null;
  const src = (c: { purpose: unknown; audience: unknown }) => (c.audience as { source?: string } | null)?.source || (String(c.purpose).startsWith("imds") ? "imds" : "");
  if ((active || []).some((c) => src(c) === "imds")) { try { const r = await syncImdsContacts(db); imds = { suppliers: r.suppliers, withNumber: r.withNumber }; } catch (e) { imds = { error: e instanceof Error ? e.message : String(e) }; } }
  if ((active || []).some((c) => src(c) === "judgement")) { try { judgement = { suppliers: (await syncJudgementContacts(db)).length }; } catch (e) { judgement = { error: e instanceof Error ? e.message : String(e) }; } }
  for (const row of active || []) {
    const c = (await store.campaign(String(row.id))) as Campaign;
    const { data: last } = await db.from("comm_runs").select("slot").eq("campaign_id", c.id).order("slot", { ascending: false }).limit(1);
    const from = last?.[0]?.slot ? new Date(Date.parse(String(last[0].slot)) + 1000) : new Date(now.getTime() - 24 * 3600_000);
    const anchor = c.schedule.kind === "relative" ? c.values?.[c.schedule.to] : undefined;
    const { due, missed } = dueSlots(c.schedule, from, now, c.limits, 90, anchor);
    for (const slot of missed) { const r = await store.createRun(c.id, slot, now.toISOString()); if (r) await db.from("comm_runs").update({ outcome: "missed: not sent late" }).eq("id", r.id); }
    for (const slot of due) { try { planned.push({ campaign: c.id, slot, ...(await planRun(store, c.id, slot, now, c.values || {})) }); } catch (e) { planned.push({ campaign: c.id, slot, error: e instanceof Error ? e.message : String(e) }); } }
  }
  // Relay mode: the bot on the owner's PC claims and sends through /api/comm/relay; the worker only plans.
  const provider = mode === "cloud" ? whatsappProvider() : null;
  const report = provider
    ? await workOnce(store, provider, { channel: "whatsapp", now: () => new Date(), leaseMs: 120_000, batch: 50, maxAttempts: 3, backoffMs: (n) => Math.min(3600_000, 60_000 * 2 ** n), fileBytes: (f) => store.fileBytes(f), emergencyStop: async () => process.env.COMM_EMERGENCY_STOP === "1" })
    : { note: mode === "relay" ? "Relay mode: the WA Relay bot sends the queued jobs." : "No WhatsApp sender configured: jobs stay queued.", expiredToUnknown: await store.expireHandedOff(now.toISOString()) };
  // E-mail campaigns go to the Power Automate flow (HTTP 202 = handed off, not delivered).
  const email = mail ? await workOnce(store, mail, { channel: "email", now: () => new Date(), leaseMs: 120_000, batch: 40, maxAttempts: 3, backoffMs: (n) => Math.min(3600_000, 60_000 * 2 ** n), fileBytes: (f) => store.fileBytes(f), emergencyStop: async () => process.env.COMM_EMERGENCY_STOP === "1" }) : null;
  // Retention: finished sends older than 30 days (and their log) are removed so the tables stay small.
  let purged = 0; try { purged = await (await import("@/lib/comm/cleanup")).purgeFinished(db, 30); } catch { /* next run */ }
  return NextResponse.json({ imds, judgement, planned, report, email, purged }, { headers: { "Cache-Control": "no-store" } });
}
