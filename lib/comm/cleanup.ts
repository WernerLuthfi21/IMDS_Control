import type { SupabaseClient } from "@supabase/supabase-js";
import { NEVER_CONFIRMED, PICKED_UP, SENDING } from "@/lib/comm/relay-queue";

/** Deletes sends and their log for good (jobs, attempts, runs, the campaign, its one-off message template).
 *  Service role only (RLS keeps these tables read-only for people). Returns how many campaigns were removed. */
export async function deleteCampaigns(db: SupabaseClient, ids: string[]): Promise<number> {
  let n = 0;
  for (const id of ids.slice(0, 500)) {
    const { data: c } = await db.from("comm_campaigns").select("id,template_id,revision_id").eq("id", id).maybeSingle();
    if (!c) continue;
    for (;;) {
      const { data: jobs } = await db.from("comm_jobs").select("id").eq("campaign_id", id).limit(500);
      if (!jobs?.length) break;
      const jids = jobs.map((j) => j.id);
      await db.from("comm_attempts").delete().in("job_id", jids);
      const { error } = await db.from("comm_jobs").delete().in("id", jids);
      if (error) throw new Error(error.message);
    }
    await db.from("comm_runs").delete().eq("campaign_id", id);
    const { error } = await db.from("comm_campaigns").delete().eq("id", id);
    if (error) throw new Error(error.message);
    // The message of a quick send belongs to that send only; keep it when another campaign still uses it.
    const { count } = await db.from("comm_campaigns").select("id", { count: "exact", head: true }).eq("template_id", c.template_id);
    if (!count) { await db.from("comm_template_revisions").delete().eq("template_id", c.template_id); await db.from("comm_templates").delete().eq("id", c.template_id); }
    n++;
  }
  return n;
}

/** Stops a send now: no new runs, and every message still waiting is cancelled (nothing more leaves). */
export async function cancelCampaign(db: SupabaseClient, id: string) {
  const now = new Date().toISOString();
  await db.from("comm_campaigns").update({ status: "stopped", updated_at: now }).eq("id", id);
  const { data } = await db.from("comm_jobs").update({ status: "cancelled", reason: "Cancelled by a person before it was sent.", updated_at: now }).eq("campaign_id", id).in("status", ["queued", "claimed"]).select("id");
  // Picked up by the WhatsApp sender but not confirmed as sending: the bot asks before it presses send, so this stops it.
  const { data: picked } = await db.from("comm_jobs").update({ status: "cancelled", reason: "Cancelled by a person before it was sent.", updated_at: now }).eq("campaign_id", id).eq("status", "handed_off").eq("reason", PICKED_UP).select("id");
  // Handed off before bot 2.4 (claim answer lost: no attempt ever recorded, nothing reported for minutes): it never
  // reached the phone. Cancel it so the send can be stopped / deleted; "Send again" can queue it later.
  const old = new Date(Date.now() - 3 * 60_000).toISOString();
  const { data: stuck } = await db.from("comm_jobs").select("id,reason").eq("campaign_id", id).eq("status", "handed_off").lt("updated_at", old).limit(500);
  let n = 0;
  for (const j of stuck || []) {
    if (j.reason === SENDING) continue;
    const { count } = await db.from("comm_attempts").select("id", { count: "exact", head: true }).eq("job_id", j.id);
    if (count) continue;
    const { data: u } = await db.from("comm_jobs").update({ status: "cancelled", reason: NEVER_CONFIRMED, updated_at: now }).eq("id", j.id).eq("status", "handed_off").select("id");
    n += u?.length || 0;
  }
  return (data || []).length + (picked || []).length + n;
}

/** Jobs of these sends that are leaving right now (the sender confirmed it is sending): they cannot be deleted yet. */
export async function sendingNow(db: SupabaseClient, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { data } = await db.from("comm_jobs").select("campaign_id,reason,lease_until,updated_at").in("campaign_id", ids).eq("status", "handed_off").gt("lease_until", new Date().toISOString());
  const recent = Date.now() - 3 * 60_000;
  return new Set((data || []).filter((r) => r.reason === SENDING || (r.reason !== PICKED_UP && Date.parse(String(r.updated_at)) > recent)).map((r) => String(r.campaign_id)));
}

/**
 * "Send again" for WhatsApp messages the sender never confirmed (the claim answer was lost before bot 2.4): no attempt
 * was ever recorded for them, so nothing left the phone. They go back to the queue once.
 */
export async function resendUnconfirmed(db: SupabaseClient, id: string): Promise<number> {
  const now = new Date().toISOString();
  const { data: jobs } = await db.from("comm_jobs").select("id,history,attempts,status,reason").eq("campaign_id", id).eq("channel", "whatsapp").in("status", ["unknown", "cancelled"]).limit(1000);
  let n = 0;
  for (const j of jobs || []) {
    if (j.status === "cancelled" && j.reason !== NEVER_CONFIRMED) continue; // cancelled by a person on purpose
    const { count } = await db.from("comm_attempts").select("id", { count: "exact", head: true }).eq("job_id", j.id);
    if (count) continue; // the sender reported something: it may have gone out, never resend blindly
    const { data } = await db.from("comm_jobs").update({ status: "queued", claim_token: null, lease_until: null, attempts: Math.max(0, Number(j.attempts) - 1), reason: "Sent again by a person: the sender never confirmed the first try.", updated_at: now,
      history: [...((j.history as unknown[]) || []), { at: now, status: "queued", basis: "send again: no attempt was ever recorded" }] }).eq("id", j.id).eq("status", j.status).select("id");
    n += data?.length || 0;
  }
  if (n) await db.from("comm_campaigns").update({ status: "completed", updated_at: now }).eq("id", id).eq("status", "stopped");
  return n;
}

/** Retention: finished sends (completed / stopped, nothing waiting) older than `days` are removed. */
export async function purgeFinished(db: SupabaseClient, days = 30) {
  const before = new Date(Date.now() - days * 86400_000).toISOString();
  const { data } = await db.from("comm_campaigns").select("id").in("status", ["completed", "stopped"]).lt("updated_at", before).limit(200);
  const ids: string[] = [];
  for (const c of data || []) { const { count } = await db.from("comm_jobs").select("id", { count: "exact", head: true }).eq("campaign_id", c.id).in("status", ["queued", "claimed", "handed_off"]); if (!count) ids.push(String(c.id)); }
  // Old per-heartbeat audit rows (no longer written) are not useful history.
  try { await db.from("audit_events").delete().eq("action", "COMM_RELAY_HEARTBEAT").lt("created_at", new Date(Date.now() - 86400_000).toISOString()); } catch { /* audit may be append-only */ }
  return deleteCampaigns(db, ids);
}
