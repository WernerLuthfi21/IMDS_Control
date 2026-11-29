import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { SupabaseStore } from "@/lib/comm/supabase-store";
import { applyStatus, emptyReport, prepareBatch, recordOutcome } from "@/lib/comm/outbox";
import { isOptOut, RELAY_CAPS, relayAuthorized, relayText, toSendResult, type RelayOutcome } from "@/lib/comm/relay";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * WhatsApp relay API (free path). The IMDS WA Relay bot (tools/wa-relay) runs on the owner's PC, linked to a normal
 * WhatsApp number by QR, and calls this with `Authorization: Bearer $COMM_WA_RELAY_TOKEN`:
 *   claim     → jobs that passed every check right now (consent, opt-out, approval, quiet hours, files), already
 *               recorded as handed off; long lease so slow, human-like pacing never re-sends
 *   result    → sent / not_on_whatsapp / failed_before_send / unknown (fenced on the claim token)
 *   status    → delivered / read receipts from WhatsApp
 *   optout    → a recipient replied STOP: suppressed for WhatsApp from now on
 *   heartbeat → shown on the Campaigns page ("Relay connected · last seen")
 */
const opts = { now: () => new Date(), leaseMs: 45 * 60_000, maxAttempts: 3, backoffMs: (n: number) => Math.min(3600_000, 5 * 60_000 * 2 ** (n - 1)), channel: "whatsapp" as const };

export async function POST(request: NextRequest) {
  if (!relayAuthorized(request.headers.get("authorization"), process.env.COMM_WA_RELAY_TOKEN)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (process.env.COMM_EMERGENCY_STOP === "1") return NextResponse.json({ items: [], stopped: true });
  const db = createAdminClient();
  if (!db) return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY is not set." }, { status: 503 });
  const store = new SupabaseStore(db), b = (await request.json().catch(() => ({}))) as Record<string, unknown>, rep = emptyReport();
  try {
    switch (b.action) {
      case "claim": {
        const limit = Math.max(1, Math.min(5, Number(b.limit) || 1));
        const ready = await prepareBatch(store, RELAY_CAPS, { ...opts, batch: limit, fileBytes: (f) => store.fileBytes(f) }, rep);
        return NextResponse.json({ items: ready.map((p) => ({ jobId: p.job.id, token: p.token, attempt: p.job.attempts, to: p.to, campaign: p.campaign.name,
          text: relayText(p.request.rendered.body, p.request.rendered.footer, true),
          files: p.files.map((f) => ({ name: f.name, mime: f.mime, base64: f.bytes ? Buffer.from(f.bytes).toString("base64") : null })) })), report: rep }, { headers: { "Cache-Control": "no-store" } });
      }
      case "result": {
        const { data: j } = await db.from("comm_jobs").select("id,attempts").eq("id", String(b.jobId)).maybeSingle();
        if (!j) return NextResponse.json({ error: "Unknown job." }, { status: 404 });
        const res = toSendResult(String(b.outcome) as RelayOutcome, b.messageId ? String(b.messageId) : undefined, String(b.detail || "").slice(0, 300));
        await recordOutcome(store, { job: { id: j.id, attempts: Number(j.attempts) } as never, token: Number(b.token) }, res, opts, rep);
        return NextResponse.json({ ok: rep.fenced === 0, report: rep });
      }
      case "status": {
        const status = String(b.status);
        if (!["delivered", "read"].includes(status) || !b.messageId) return NextResponse.json({ error: "Bad status." }, { status: 400 });
        const id = "relay:" + String(b.messageId);
        return NextResponse.json({ result: await applyStatus(store, { messageId: id, status: status as "delivered" | "read", at: new Date().toISOString(), key: id + ":" + status }, new Date()) });
      }
      case "optout": {
        const phone = String(b.phone || "").replace(/\D/g, "");
        if (!phone || !isOptOut(String(b.text || ""))) return NextResponse.json({ error: "Not an opt-out." }, { status: 400 });
        const { data: people } = await db.from("comm_contacts").select("id").eq("phone", phone);
        for (const p of people || []) await db.from("comm_suppressions").insert({ contact_id: p.id, channel: "whatsapp", reason: "Replied STOP on WhatsApp" });
        if (!people?.length) await db.from("comm_suppressions").insert({ address: phone, channel: "whatsapp", reason: "Replied STOP on WhatsApp" });
        await db.from("audit_events").insert({ actor_id: null, action: "COMM_WA_OPT_OUT", entity_type: "comm", entity_id: null, metadata: { contacts: (people || []).length } });
        return NextResponse.json({ suppressed: Math.max(1, (people || []).length) });
      }
      case "heartbeat": {
        await db.from("audit_events").insert({ actor_id: null, action: "COMM_RELAY_HEARTBEAT", entity_type: "comm", entity_id: null,
          metadata: { connected: Boolean(b.connected), number: String(b.number || "").replace(/\d(?=\d{3})/g, "•"), sentToday: Number(b.sentToday) || 0, dailyCap: Number(b.dailyCap) || 0, version: String(b.version || "") } });
        return NextResponse.json({ ok: true });
      }
      default: return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 }); }
}
