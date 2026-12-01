// WA Relay protocol 2: a claimed message is only "picked up" until the bot confirms, right before pressing send, that
// it is sending it. So:
//  - a claim whose answer never reached the bot (timeout, PC asleep) goes back to the queue after a few minutes
//    instead of being stuck as "handed off" (and then "unknown") forever;
//  - Cancel in the web app also stops messages that were picked up but not yet sent (the bot asks first);
//  - files are not packed into the claim answer (Vercel answers are limited to ~4.5 MB): the bot downloads them in
//    chunks before it confirms. A failed download is "failed before send" and is retried.
// No schema change: the state lives in the job's status + reason (the reason is also what people see).
import type { SupabaseClient } from "@supabase/supabase-js";

export const RELAY_PROTO = 2;
export const PICKED_UP = "Picked up by the WhatsApp sender; not sent yet.";
export const NEVER_CONFIRMED = "Not sent: the WhatsApp sender never confirmed it. Use Send again to queue it.";
export const SENDING = "The WhatsApp sender is sending it now.";
export const PICKUP_LEASE_MS = 5 * 60_000; // time to download files and confirm before it goes back to the queue
export const SENDING_LEASE_MS = 45 * 60_000;
export const CHUNK_BYTES = 2_500_000; // ~3.3 MB as base64: stays under the response limit

type Row = Record<string, unknown>;
const hist = (r: Row, at: string, status: string, basis: string) => [...((r.history as unknown[]) || []), { at, status, basis }];

/** Marks freshly claimed jobs as "picked up" (fenced on their claim token) with the short lease. */
export async function markPickedUp(db: SupabaseClient, items: { id: string; token: number }[], now: Date) {
  const until = new Date(now.getTime() + PICKUP_LEASE_MS).toISOString();
  for (const it of items) await db.from("comm_jobs").update({ reason: PICKED_UP, lease_until: until, updated_at: now.toISOString() }).eq("id", it.id).eq("claim_token", it.token).eq("status", "handed_off");
}

/** Picked up but never confirmed (the bot did not get the answer, or stopped): back to the queue, attempt not counted. */
export async function requeueUnconfirmed(db: SupabaseClient, now: Date): Promise<number> {
  const at = now.toISOString();
  const { data } = await db.from("comm_jobs").select("id,attempts,history").eq("status", "handed_off").eq("reason", PICKED_UP).lte("lease_until", at).limit(100);
  let n = 0;
  for (const r of (data || []) as Row[]) {
    const { data: u } = await db.from("comm_jobs").update({ status: "queued", claim_token: null, lease_until: null, attempts: Math.max(0, Number(r.attempts) - 1), updated_at: at,
      reason: "Back in the queue: the sender did not confirm it (nothing was sent).", history: hist(r, at, "queued", "picked up but never confirmed — requeued") })
      .eq("id", String(r.id)).eq("status", "handed_off").eq("reason", PICKED_UP).select("id");
    n += u?.length || 0;
  }
  return n;
}

/** The bot is about to press send. false = cancelled / taken back meanwhile: the bot must not send. */
export async function confirmSending(db: SupabaseClient, jobId: string, token: number, now: Date): Promise<boolean> {
  const { data: r } = await db.from("comm_jobs").select("id,history").eq("id", jobId).eq("claim_token", token).eq("status", "handed_off").eq("reason", PICKED_UP).maybeSingle();
  if (!r) return false;
  const at = now.toISOString();
  const { data } = await db.from("comm_jobs").update({ reason: SENDING, lease_until: new Date(now.getTime() + SENDING_LEASE_MS).toISOString(), updated_at: at, history: hist(r as Row, at, "handed_off", "the sender confirmed it is sending") })
    .eq("id", jobId).eq("claim_token", token).eq("status", "handed_off").eq("reason", PICKED_UP).select("id");
  return Boolean(data?.length);
}

/** The files of a job's campaign the bot may download (shared files + this recipient's personal file). */
export async function jobFiles(db: SupabaseClient, jobId: string, token: number): Promise<{ id: string; version: number; name: string; mime: string; size: number }[] | null> {
  const { data: j } = await db.from("comm_jobs").select("campaign_id,contact_id,status,claim_token").eq("id", jobId).maybeSingle();
  if (!j || Number(j.claim_token) !== token || j.status !== "handed_off") return null;
  const { data: c } = await db.from("comm_campaigns").select("shared_files,personal_files").eq("id", String(j.campaign_id)).maybeSingle();
  if (!c) return null;
  const personal = ((c.personal_files || {}) as Record<string, Row>)[String(j.contact_id)];
  return [...(((c.shared_files || []) as Row[])), ...(personal ? [personal] : [])].map((f) => ({ id: String(f.id), version: Number(f.version), name: String(f.name), mime: String(f.mime), size: Number(f.size) || 0 }));
}

/** One chunk of a file, as base64. */
export function chunkOf(bytes: Uint8Array, offset: number) {
  const start = Math.max(0, Math.floor(offset) || 0), end = Math.min(bytes.length, start + CHUNK_BYTES);
  return { size: bytes.length, offset: start, base64: Buffer.from(bytes.subarray(start, end)).toString("base64"), next: end < bytes.length ? end : null };
}
