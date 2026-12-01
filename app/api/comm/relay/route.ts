import { NextRequest, NextResponse } from "next/server";
import { inSendingHours, RELAY_DEFAULTS, sanitizeRelaySettings } from "@/lib/comm/relay-settings";
import { createAdminClient } from "@/lib/supabase/admin";
import { SupabaseStore } from "@/lib/comm/supabase-store";
import { applyStatus, emptyReport, prepareBatch, recordOutcome } from "@/lib/comm/outbox";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isOptOut, RELAY_CAPS, relayText, toSendResult, type RelayOutcome } from "@/lib/comm/relay";
import { findRelay } from "@/lib/comm/relay-store";
import { chunkOf, confirmSending, jobFiles, markPickedUp, PICKUP_LEASE_MS, RELAY_PROTO, requeueUnconfirmed } from "@/lib/comm/relay-queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * WhatsApp relay API (free path). The IMDS WA Relay bot (tools/wa-relay) runs on the owner's PC, linked to a normal
 * WhatsApp number by QR, and calls this with `Authorization: Bearer $COMM_WA_RELAY_TOKEN`:
 *   claim     → jobs that passed every check right now (opt-out, approval, quiet hours, files), already
 *               recorded as handed off; long lease so slow, human-like pacing never re-sends
 *   result    → sent / not_on_whatsapp / failed_before_send / unknown (fenced on the claim token)
 *   status    → delivered / read receipts from WhatsApp
 *   optout    → a recipient replied STOP: suppressed for WhatsApp from now on
 *   heartbeat → shown on Follow-up & Campaigns ("Relay connected · last seen")
 *   qr        → the pairing QR, shown on Follow-up & Campaigns to admins (expires after a minute)
 * GET ?file=index.mjs|package.json|package-lock.json → the bot itself, for the one-click installer.
 */
const FILES = new Set(["index.mjs", "package.json", "package-lock.json"]);
let versionCache: { index: string; pkg: string } | null = null;
async function botVersion() {
  if (versionCache) return versionCache;
  const { createHash } = await import("node:crypto"), base = join(process.cwd(), "tools", "wa-relay");
  const sha = async (f: string) => createHash("sha256").update(await readFile(join(base, f))).digest("hex").slice(0, 16);
  versionCache = { index: await sha("index.mjs"), pkg: await sha("package.json") };
  return versionCache;
}
export async function GET(request: NextRequest) {
  const db = createAdminClient();
  if (!db) return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY is not set." }, { status: 503 });
  if (!(await findRelay(db, request.headers.get("authorization")))) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const f = request.nextUrl.searchParams.get("file") || "";
  if (!FILES.has(f)) return NextResponse.json({ error: "Unknown file." }, { status: 404 });
  const body = await readFile(join(process.cwd(), "tools", "wa-relay", f));
  return new NextResponse(body, { headers: { "Content-Type": f.endsWith(".mjs") ? "text/javascript; charset=utf-8" : "application/json", "Cache-Control": "no-store" } });
}
const opts = { now: () => new Date(), leaseMs: 45 * 60_000, maxAttempts: 3, backoffMs: (n: number) => Math.min(3600_000, 5 * 60_000 * 2 ** (n - 1)), channel: "whatsapp" as const };

export async function POST(request: NextRequest) {
  const db = createAdminClient();
  if (!db) return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY is not set." }, { status: 503 });
  const relay = await findRelay(db, request.headers.get("authorization"));
  if (!relay) return NextResponse.json({ error: "Unauthorized: this relay was removed or the token is wrong." }, { status: 401 });
  if (process.env.COMM_EMERGENCY_STOP === "1") return NextResponse.json({ items: [], stopped: true });
  const store = new SupabaseStore(db), b = (await request.json().catch(() => ({}))) as Record<string, unknown>, rep = emptyReport();
  try {
    switch (b.action) {
      case "claim": {
        // Protocol 2 (bot 2.4+): one message at a time, files downloaded separately, confirmed right before sending.
        const proto = Number(b.proto) >= RELAY_PROTO ? RELAY_PROTO : 1, now = new Date();
        await requeueUnconfirmed(db, now);
        const settings = relay.id ? sanitizeRelaySettings((await db.from("comm_relays").select("settings").eq("id", relay.id).maybeSingle()).data?.settings) : null;
        // Outside the sender's hours only "send right away" campaigns and tests go; over the daily limit only tests.
        const outside = settings ? !inSendingHours(settings, now) : false;
        const urgentOnly = proto === 1 ? Boolean(b.capReached) || outside : outside, testsOnly = proto === 2 && Boolean(b.capReached);
        const ready = await prepareBatch(store, RELAY_CAPS, { ...opts, leaseMs: proto === 2 ? PICKUP_LEASE_MS : opts.leaseMs, urgentOnly, testsOnly, batch: 1, fileBytes: proto === 2 ? undefined : (f) => store.fileBytes(f) }, rep);
        if (proto === 2) await markPickedUp(db, ready.map((p) => ({ id: p.job.id, token: p.token })), now);
        return NextResponse.json({ proto, items: ready.map((p) => ({ jobId: p.job.id, token: p.token, attempt: p.job.attempts, to: p.to, campaign: p.campaign.name,
          text: relayText(p.request.rendered.body, p.request.rendered.footer, false),
          files: p.files.map((f) => (proto === 2 ? { name: f.name, mime: f.mime, size: f.size } : { name: f.name, mime: f.mime, base64: f.bytes ? Buffer.from(f.bytes).toString("base64") : null })) })), report: rep, urgentOnly, testsOnly }, { headers: { "Cache-Control": "no-store" } });
      }
      case "sending": {
        // The bot is about to press send: false = cancelled or taken back meanwhile, so it must not send.
        return NextResponse.json({ ok: await confirmSending(db, String(b.jobId), Number(b.token), new Date()) });
      }
      case "file": {
        const files = await jobFiles(db, String(b.jobId), Number(b.token));
        const f = files?.[Number(b.index)];
        if (!f) return NextResponse.json({ error: "This message is no longer waiting, or the file is gone." }, { status: 404 });
        const bytes = await store.fileBytes(f as never);
        if (!bytes) return NextResponse.json({ error: `File “${f.name}” could not be read.` }, { status: 404 });
        return NextResponse.json(chunkOf(bytes, Number(b.offset) || 0), { headers: { "Cache-Control": "no-store" } });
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
      case "qr": {
        if (!relay.id) return NextResponse.json({ ok: true });
        await db.from("comm_relays").update({ qr: String(b.qr || "").slice(0, 2000) || null, qr_at: new Date().toISOString(), connected: false, last_seen_at: new Date().toISOString() }).eq("id", relay.id);
        await db.from("comm_relays").update({ state: "qr" }).eq("id", relay.id); // ignored before migration 20261130030000
        return NextResponse.json({ ok: true });
      }
      case "heartbeat": {
        const row: Record<string, unknown> = { last_seen_at: new Date().toISOString(), connected: Boolean(b.connected), number_masked: String(b.number || "").replace(/\d(?=\d{3})/g, "•") || null,
          sent_today: Number(b.sentToday) || 0, daily_cap: Number(b.dailyCap) || 0, version: String(b.version || "") };
        if (b.connected) row.qr = null;
        if (relay.id) {
          const { error } = await db.from("comm_relays").update({ ...row, state: String(b.state || (b.connected ? "connected" : "starting")).slice(0, 20), host: String(b.host || "").slice(0, 60) || null, platform: String(b.platform || "").slice(0, 60) || null }).eq("id", relay.id);
          if (error) await db.from("comm_relays").update(row).eq("id", relay.id); // before migration 20261130030000
        }
        // No audit row per heartbeat (every 5 minutes): the relay row keeps the latest state.
        let settings = RELAY_DEFAULTS, command: string | null = null;
        if (relay.id) {
          const { data: cmd } = await db.from("comm_relays").select("command").eq("id", relay.id).maybeSingle();
          if (cmd?.command) { command = String(cmd.command); await db.from("comm_relays").update({ command: null }).eq("id", relay.id); }
          const { data: row } = await db.from("comm_relays").select("settings,replaces").eq("id", relay.id).maybeSingle();
          settings = sanitizeRelaySettings(row?.settings);
          // An update installed: the relay it replaces is removed now that the new one reports in.
          if (row?.replaces && b.connected) { await db.from("comm_relays").update({ revoked_at: new Date().toISOString(), connected: false }).eq("id", row.replaces).is("revoked_at", null); await db.from("comm_relays").update({ replaces: null }).eq("id", relay.id); }
        }
        // The bot updates itself when the server has a newer index.mjs (same package.json = no reinstall needed).
        return NextResponse.json({ ok: true, settings, latest: await botVersion(), command });
      }
      default: return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 }); }
}
