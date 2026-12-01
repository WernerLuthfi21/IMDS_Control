import { PICKED_UP } from "@/lib/comm/relay-queue";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Store } from "./store";
import type { Attempt, Campaign, Consent, Contact, FileRef, Job, JobStatus, Run, Suppression, TemplateRevision } from "./types";

/** SERVER-ONLY store over the comm_* tables (supabase/migrations/20261129010000_communication_foundation.sql), used
 *  by the worker with the service-role client. Claims go through comm_claim_jobs(); every later write is fenced on
 *  claim_token. */
type Row = Record<string, unknown>;
const S = (v: unknown) => (v == null ? undefined : String(v));
const LIVE = ["accepted", "sent", "delivered", "read", "handed_off", "unknown"];

const toJob = (r: Row): Job => ({ id: String(r.id), runId: String(r.run_id), campaignId: String(r.campaign_id), contactId: String(r.contact_id), channel: r.channel as Job["channel"], idempotencyKey: String(r.idempotency_key),
  revisionId: String(r.revision_id), approvalHash: String(r.approval_hash), status: r.status as JobStatus, reason: S(r.reason), claimToken: r.claim_token == null ? undefined : Number(r.claim_token),
  leaseUntil: S(r.lease_until), attempts: Number(r.attempts || 0), providerMessageId: S(r.provider_message_id), updatedAt: String(r.updated_at), history: (r.history as Job["history"]) || [] });
const fromPatch = (p: Partial<Job>) => {
  const o: Row = {};
  if ("status" in p) o.status = p.status; if ("reason" in p) o.reason = p.reason ?? null; if ("leaseUntil" in p) o.lease_until = p.leaseUntil ?? null;
  if ("claimToken" in p) o.claim_token = p.claimToken ?? null; if ("attempts" in p) o.attempts = p.attempts; if ("providerMessageId" in p) o.provider_message_id = p.providerMessageId ?? null;
  return o;
};

export class SupabaseStore implements Store {
  constructor(private db: SupabaseClient) {}
  private async one(table: string, col: string, v: unknown) { const { data, error } = await this.db.from(table).select("*").eq(col, v).maybeSingle(); if (error) throw new Error(error.message); return data as Row | null; }
  async campaign(id: string): Promise<Campaign | null> {
    const r = await this.one("comm_campaigns", "id", id); if (!r) return null;
    return { id: String(r.id), name: String(r.name), purpose: String(r.purpose), channel: r.channel as Campaign["channel"], language: String(r.language), sender: String(r.sender), templateId: String(r.template_id), revisionId: String(r.revision_id),
      audience: r.audience as Campaign["audience"], sharedFiles: r.shared_files as FileRef[], personalFiles: r.personal_files as Record<string, FileRef>, schedule: r.schedule as Campaign["schedule"], limits: r.limits as Campaign["limits"],
      values: (r.values as Record<string, string>) || {}, status: r.status as Campaign["status"], approval: (r.approval as Campaign["approval"]) || undefined, createdBy: String(r.created_by || "") };
  }
  async revision(id: string): Promise<TemplateRevision | null> {
    const r = await this.one("comm_template_revisions", "id", id); if (!r) return null;
    return { id: String(r.id), templateId: String(r.template_id), rev: Number(r.rev), language: String(r.language), category: (r.category as TemplateRevision["category"]) || undefined, content: r.content as TemplateRevision["content"], variables: r.variables as TemplateRevision["variables"],
      status: r.status as TemplateRevision["status"], createdBy: String(r.created_by), createdAt: String(r.created_at), approvedBy: S(r.approved_by), approvedAt: S(r.approved_at), provider: (r.provider as TemplateRevision["provider"]) || undefined };
  }
  async contacts(ids: string[]): Promise<Contact[]> {
    if (!ids.length) return [];
    const { data, error } = await this.db.from("comm_contacts").select("*").in("id", ids); if (error) throw new Error(error.message);
    return (data || []).map((r: Row) => ({ id: String(r.id), name: String(r.name), email: S(r.email), phone: S(r.phone), attributes: (r.attributes as Record<string, string>) || {}, tz: S(r.tz) }));
  }
  async contactsBySource(source: string): Promise<Contact[]> {
    const { data, error } = await this.db.from("comm_contacts").select("*").eq("source", source).limit(3000); if (error) throw new Error(error.message);
    return (data || []).map((r: Row) => ({ id: String(r.id), name: String(r.name), email: S(r.email), phone: S(r.phone), attributes: (r.attributes as Record<string, string>) || {}, tz: S(r.tz) }));
  }
  async consents(ids: string[]): Promise<Consent[]> {
    if (!ids.length) return [];
    const { data, error } = await this.db.from("comm_consents").select("*").in("contact_id", ids); if (error) throw new Error(error.message);
    return (data || []).map((r: Row) => ({ contactId: String(r.contact_id), channel: r.channel as Consent["channel"], purpose: String(r.purpose), grantedAt: String(r.granted_at), source: String(r.source), evidence: String(r.evidence), revokedAt: S(r.revoked_at) }));
  }
  async suppressions(): Promise<Suppression[]> {
    const { data, error } = await this.db.from("comm_suppressions").select("*").limit(10000); if (error) throw new Error(error.message);
    return (data || []).map((r: Row) => ({ contactId: S(r.contact_id), address: S(r.address), channel: (r.channel as Suppression["channel"]) || undefined, reason: String(r.reason), at: String(r.at) }));
  }
  async file(id: string, version: number) {
    const { data, error } = await this.db.from("comm_files").select("*").eq("id", id).eq("version", version).maybeSingle(); if (error) throw new Error(error.message);
    if (!data) return null; const r = data as Row;
    return { id: String(r.id), version: Number(r.version), name: String(r.name), mime: String(r.mime), size: Number(r.size), sha256: String(r.sha256), ownerContactId: S(r.owner_contact_id), sourceVersion: S(r.source_version), available: Boolean(r.available) };
  }
  async sentAt(contactId: string, since: string) {
    const { data } = await this.db.from("comm_jobs").select("updated_at").eq("contact_id", contactId).in("status", LIVE).gte("updated_at", since).limit(500);
    return (data || []).map((r: Row) => String(r.updated_at));
  }
  async campaignCountSince(cid: string, since: string) {
    const { count } = await this.db.from("comm_jobs").select("id", { count: "exact", head: true }).eq("campaign_id", cid).in("status", LIVE).gte("updated_at", since);
    return count || 0;
  }
  async createRun(campaignId: string, slot: string, now: string): Promise<Run | null> {
    const { data, error } = await this.db.from("comm_runs").insert({ campaign_id: campaignId, slot, created_at: now }).select("id,created_at").single();
    if (error) { if (/duplicate|unique/i.test(error.message)) return null; throw new Error(error.message); }
    return { id: String((data as Row).id), campaignId, slot, createdAt: now };
  }
  async enqueue(jobs: Job[]) {
    if (!jobs.length) return 0;
    const rows = jobs.map((j) => ({ id: j.id, run_id: j.runId, campaign_id: j.campaignId, contact_id: j.contactId, channel: j.channel, idempotency_key: j.idempotencyKey, revision_id: j.revisionId, approval_hash: j.approvalHash, status: j.status, attempts: 0, history: j.history, updated_at: j.updatedAt }));
    const { data, error } = await this.db.from("comm_jobs").upsert(rows, { onConflict: "idempotency_key", ignoreDuplicates: true }).select("id");
    if (error) throw new Error(error.message);
    return (data || []).length;
  }
  async claim(limit: number, leaseMs: number, now: string, channel?: "email" | "whatsapp") {
    const { data, error } = await this.db.rpc("comm_claim_jobs", { p_limit: limit, p_lease_ms: leaseMs, p_now: now, p_channel: channel ?? null }); if (error) throw new Error(error.message);
    return ((data as Row[]) || []).map(toJob);
  }
  async update(id: string, token: number, patch: Partial<Job>, basis: string, now: string) {
    const cur = await this.one("comm_jobs", "id", id); if (!cur || Number(cur.claim_token) !== token) return false;
    const history = [...((cur.history as Job["history"]) || []), ...(patch.status ? [{ at: now, status: patch.status, basis }] : [])];
    const { data, error } = await this.db.from("comm_jobs").update({ ...fromPatch(patch), history, updated_at: now }).eq("id", id).eq("claim_token", token).select("id");
    if (error) throw new Error(error.message);
    return Boolean(data?.length);
  }
  async attempt(a: Attempt) { const { error } = await this.db.from("comm_attempts").insert({ job_id: a.jobId, n: a.n, claim_token: a.claimToken, started_at: a.startedAt, outcome: a.outcome, detail: a.detail?.slice(0, 500) ?? null }); if (error) throw new Error(error.message); }
  async expireHandedOff(now: string) {
    const { data } = await this.db.from("comm_jobs").select("id,history,reason").eq("status", "handed_off").lte("lease_until", now).limit(200);
    let n = 0;
    for (const r of (data || []) as Row[]) {
      if (r.reason === PICKED_UP) continue; // never left the relay: requeued by the relay route instead

      const { data: u } = await this.db.from("comm_jobs").update({ status: "unknown", reason: "Worker stopped after hand-off; check the provider before resending.", updated_at: now, history: [...((r.history as Job["history"]) || []), { at: now, status: "unknown", basis: "lease expired after hand-off" }] }).eq("id", r.id).eq("status", "handed_off").select("id");
      n += u?.length || 0;
    }
    return n;
  }
  /** Stored bytes of a file version (bytea comes back as "\\x<hex>" through PostgREST). */
  async fileBytes(f: FileRef): Promise<Uint8Array | null> {
    const { data } = await this.db.from("comm_files").select("content").eq("id", f.id).eq("version", f.version).maybeSingle();
    const raw = (data as Row | null)?.content;
    if (typeof raw !== "string" || !raw.startsWith("\\x")) return null;
    return new Uint8Array(Buffer.from(raw.slice(2), "hex"));
  }
  async byProviderId(m: string) { const r = await this.one("comm_jobs", "provider_message_id", m); return r ? toJob(r) : null; }
  async byKey(k: string) { const r = await this.one("comm_jobs", "idempotency_key", k); return r ? toJob(r) : null; }
  async setProviderId(id: string, m: string) { await this.db.from("comm_jobs").update({ provider_message_id: m }).eq("id", id).is("provider_message_id", null); }
  async seenEvent(key: string) {
    const { error } = await this.db.from("comm_events").insert({ key });
    if (error) { if (/duplicate|unique/i.test(error.message)) return false; throw new Error(error.message); }
    return true;
  }
  async setStatus(id: string, status: JobStatus, basis: string, now: string) {
    const cur = await this.one("comm_jobs", "id", id); if (!cur) return;
    await this.db.from("comm_jobs").update({ status, updated_at: now, history: [...((cur.history as Job["history"]) || []), { at: now, status, basis }] }).eq("id", id);
  }
}
