import type { Attempt, Campaign, Consent, Contact, FileRef, Job, JobStatus, Run, Suppression, TemplateRevision } from "./types";

/** Persistence the worker needs. SupabaseStore (lib/comm/supabase-store.ts) maps these to SQL with unique constraints
 *  and the comm_claim_jobs() function (FOR UPDATE SKIP LOCKED + fencing token); MemoryStore mirrors those semantics
 *  for tests. */
export interface Store {
  campaign(id: string): Promise<Campaign | null>;
  revision(id: string): Promise<TemplateRevision | null>;
  contacts(ids: string[]): Promise<Contact[]>;
  /** Everyone of a live audience (comm_contacts.source), read before each run. */
  contactsBySource(source: string): Promise<Contact[]>;
  consents(contactIds: string[]): Promise<Consent[]>;
  suppressions(): Promise<Suppression[]>;
  file(id: string, version: number): Promise<(FileRef & { available: boolean }) | null>;
  sentAt(contactId: string, sinceIso: string): Promise<string[]>;
  campaignCountSince(campaignId: string, sinceIso: string): Promise<number>;
  /** null when this campaign + slot already has a run (unique). */
  createRun(campaignId: string, slot: string, now: string): Promise<Run | null>;
  /** Inserts jobs; an existing idempotency key is left alone (unique). Returns the number inserted. */
  enqueue(jobs: Job[]): Promise<number>;
  /** Atomically claims queued jobs (and claimed jobs whose lease expired before hand-off) with a new fencing token. */
  claim(limit: number, leaseMs: number, now: string, channel?: "email" | "whatsapp"): Promise<Job[]>;
  /** Every write after claim is fenced: it only applies while the job still carries this token. */
  update(jobId: string, token: number, patch: Partial<Job>, basis: string, now: string): Promise<boolean>;
  attempt(a: Attempt): Promise<void>;
  /** Handed-off jobs whose lease expired (crash after hand-off) become UNKNOWN for reconciliation, never re-sent. */
  expireHandedOff(now: string): Promise<number>;
  byProviderId(messageId: string): Promise<Job | null>;
  /** The job sent with this idempotency key (WhatsApp echoes it as biz_opaque_callback_data): reconciles UNKNOWN jobs. */
  byKey(key: string): Promise<Job | null>;
  setProviderId(jobId: string, messageId: string): Promise<void>;
  /** Records a webhook event once (unique event key); false = duplicate. */
  seenEvent(key: string): Promise<boolean>;
  setStatus(jobId: string, status: JobStatus, basis: string, now: string): Promise<void>;
}

export class MemoryStore implements Store {
  campaigns = new Map<string, Campaign>(); revisions = new Map<string, TemplateRevision>(); people = new Map<string, Contact>();
  consentList: Consent[] = []; suppressionList: Suppression[] = []; files = new Map<string, FileRef & { available: boolean }>();
  runs: Run[] = []; jobs = new Map<string, Job>(); attempts: Attempt[] = []; events = new Set<string>(); private token = 0;
  async campaign(id: string) { return this.campaigns.get(id) ?? null; }
  async revision(id: string) { return this.revisions.get(id) ?? null; }
  async contacts(ids: string[]) { return ids.map((i) => this.people.get(i)).filter(Boolean) as Contact[]; }
  sources = new Map<string, string>();
  async contactsBySource(source: string) { return [...this.people.values()].filter((p) => this.sources.get(p.id) === source); }
  async consents(ids: string[]) { return this.consentList.filter((c) => ids.includes(c.contactId)); }
  async suppressions() { return this.suppressionList; }
  async file(id: string, version: number) { return this.files.get(id + "@" + version) ?? null; }
  async sentAt(contactId: string, since: string) { return [...this.jobs.values()].filter((j) => j.contactId === contactId && ["accepted", "sent", "delivered", "read", "handed_off", "unknown"].includes(j.status) && j.updatedAt >= since).map((j) => j.updatedAt); }
  async campaignCountSince(cid: string, since: string) { return [...this.jobs.values()].filter((j) => j.campaignId === cid && ["accepted", "sent", "delivered", "read", "handed_off", "unknown"].includes(j.status) && j.updatedAt >= since).length; }
  async createRun(campaignId: string, slot: string, now: string) {
    if (this.runs.some((r) => r.campaignId === campaignId && r.slot === slot)) return null;
    const r = { id: "run-" + (this.runs.length + 1), campaignId, slot, createdAt: now }; this.runs.push(r); return r;
  }
  async enqueue(jobs: Job[]) { let n = 0; for (const j of jobs) if (![...this.jobs.values()].some((x) => x.idempotencyKey === j.idempotencyKey)) { this.jobs.set(j.id, structuredClone(j)); n++; } return n; }
  async claim(limit: number, leaseMs: number, now: string, channel?: "email" | "whatsapp") {
    const out: Job[] = [];
    for (const j of this.jobs.values()) {
      if (out.length >= limit) break;
      if (channel && j.channel !== channel) continue;
      const free = j.status === "queued" && (!j.leaseUntil || j.leaseUntil <= now);
      const stale = j.status === "claimed" && j.leaseUntil != null && j.leaseUntil <= now;
      if (!free && !stale) continue;
      j.status = "claimed"; j.claimToken = ++this.token; j.leaseUntil = new Date(Date.parse(now) + leaseMs).toISOString(); j.updatedAt = now;
      j.history.push({ at: now, status: "claimed", basis: "claimed by a worker (token " + j.claimToken + ")" });
      out.push(structuredClone(j));
    }
    return out;
  }
  async update(id: string, token: number, patch: Partial<Job>, basis: string, now: string) {
    const j = this.jobs.get(id); if (!j || j.claimToken !== token) return false;
    Object.assign(j, patch, { updatedAt: now }); if (patch.status) j.history.push({ at: now, status: patch.status, basis }); return true;
  }
  async attempt(a: Attempt) { this.attempts.push(a); }
  async expireHandedOff(now: string) { let n = 0; for (const j of this.jobs.values()) if (j.status === "handed_off" && j.leaseUntil && j.leaseUntil <= now) { j.status = "unknown"; j.reason = "Worker stopped after hand-off; check the provider before resending."; j.history.push({ at: now, status: "unknown", basis: "lease expired after hand-off" }); n++; } return n; }
  async byProviderId(m: string) { return [...this.jobs.values()].find((j) => j.providerMessageId === m) ?? null; }
  async byKey(k: string) { return [...this.jobs.values()].find((j) => j.idempotencyKey === k) ?? null; }
  async setProviderId(id: string, m: string) { const j = this.jobs.get(id); if (j) j.providerMessageId = m; }
  async seenEvent(key: string) { if (this.events.has(key)) return false; this.events.add(key); return true; }
  async setStatus(id: string, status: JobStatus, basis: string, now: string) { const j = this.jobs.get(id); if (j) { j.status = status; j.updatedAt = now; j.history.push({ at: now, status, basis }); } }
}
