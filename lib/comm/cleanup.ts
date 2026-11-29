import type { SupabaseClient } from "@supabase/supabase-js";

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
  return (data || []).length;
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
