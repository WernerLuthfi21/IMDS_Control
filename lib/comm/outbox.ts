import { createHash, randomUUID } from "node:crypto";
import { changedSinceApproval } from "./approval";
import { eligible } from "./eligibility";
import { missingVariables, render, valuesFor, type Problem } from "./render";
import { inQuietHours } from "./schedule";
import { nextStatus, type StatusEvent } from "./webhook";
import type { Store } from "./store";
import type { Provider } from "./providers/types";
import type { Campaign, FileRef, Job, TemplateRevision } from "./types";

/** Stable per campaign, slot, contact, channel and approved version: a second trigger for the same slot cannot
 *  create a second job (unique key), and a new approval gets new keys. */
export const idempotencyKey = (c: Campaign, slot: string, contactId: string) =>
  createHash("sha256").update([c.id, slot, contactId, c.channel, c.purpose, c.approval?.hash || ""].join("|")).digest("hex").slice(0, 40);

export type PlanResult = { runId: string | null; queued: number; skipped: { contactId: string; code: string; reason: string }[]; problems: Problem[]; duplicateRun: boolean };

/** Files that would go to this contact: shared ones plus their own personal file. Another contact's file is refused. */
export function filesFor(c: Campaign, contactId: string): { files: FileRef[]; error?: string } {
  const personal = c.personalFiles[contactId];
  if (personal && personal.ownerContactId && personal.ownerContactId !== contactId) return { files: [], error: "The personal file belongs to another recipient." };
  return { files: [...c.sharedFiles, ...(personal ? [personal] : [])] };
}

/** "Send right away" (Blast now with that option) and tests ignore the sender's working hours. */
export const isUrgent = (c: Pick<Campaign, "name" | "values">) => c.values?.__urgent === "1" || c.name.startsWith("Test · ");
export const isTest = (c: Pick<Campaign, "name">) => c.name.startsWith("Test · ");

/** Builds the jobs of one slot. Runs eligibility now; the worker runs it again right before dispatch. */
export async function planRun(store: Store, campaignId: string, slot: string, now: Date, campaignValues: Record<string, string> = {}): Promise<PlanResult> {
  const c = await store.campaign(campaignId);
  if (!c || c.status !== "active") throw new Error("The campaign is not active.");
  const rev = await store.revision(c.revisionId);
  if (!rev) throw new Error("The approved template revision is missing.");
  const changed = changedSinceApproval(c, rev);
  if (changed.length) throw new Error("Changed since approval: " + changed.join(", ") + ". Approve again before sending.");
  const run = await store.createRun(c.id, slot, now.toISOString());
  if (!run) return { runId: null, queued: 0, skipped: [], problems: [], duplicateRun: true };
  const people = c.audience.source ? await store.contactsBySource(c.audience.source) : await store.contacts(c.audience.contactIds);
  const ids = people.map((p) => p.id), consents = await store.consents(ids), sups = await store.suppressions();
  const jobs: Job[] = [], skipped: PlanResult["skipped"] = [], problems: Problem[] = [];
  const dayAgo = new Date(now.getTime() - 86400_000).toISOString();
  let campaignToday = await store.campaignCountSince(c.id, dayAgo);
  for (const p of people) {
    const vals = valuesFor(p, campaignValues), miss = missingVariables(rev.variables, vals, p.id);
    if (miss.length) { problems.push(...miss); skipped.push({ contactId: p.id, code: "MISSING_VARIABLE", reason: "No value for " + miss.map((m) => "{" + m.field + "}").join(", ") + " — type it in “Fill in the fields” or choose “Send with the field left blank”." }); continue; }
    const f = filesFor(c, p.id);
    if (f.error) { skipped.push({ contactId: p.id, code: "FILE_OWNER", reason: f.error }); continue; }
    const check = eligible({ contact: p, channel: c.channel, purpose: c.purpose, consents, suppressions: sups, limits: c.limits, usage: { contactSentAt: await store.sentAt(p.id, new Date(now.getTime() - Math.max(c.limits.cooldownHours, 24) * 3600_000).toISOString()), campaignToday, spentUsd: campaignToday * c.limits.unitCostUsd }, at: now });
    if (!check.ok) { skipped.push({ contactId: p.id, code: check.code, reason: check.reason }); continue; }
    if (jobs.length >= c.limits.maxBatch) { skipped.push({ contactId: p.id, code: "MAX_BATCH", reason: "Over the batch size; the next run picks it up." }); continue; }
    campaignToday++;
    const at = now.toISOString();
    jobs.push({ id: randomUUID(), runId: run.id, campaignId: c.id, contactId: p.id, channel: c.channel, idempotencyKey: idempotencyKey(c, slot, p.id), revisionId: rev.id, approvalHash: c.approval!.hash,
      status: "queued", attempts: 0, updatedAt: at, history: [{ at, status: "queued", basis: "queued for slot " + slot }] });
  }
  const queued = await store.enqueue(jobs);
  return { runId: run.id, queued, skipped, problems, duplicateRun: false };
}

export type WorkerOptions = { channel?: "email" | "whatsapp";
  /** Outside the sender's hours: only "send right away" campaigns (and tests) go; the rest wait. */ urgentOnly?: boolean;
  /** The sender's daily limit is reached: only tests go; everything else waits for tomorrow. */ testsOnly?: boolean; now: () => Date; leaseMs: number; batch: number; maxAttempts: number; backoffMs: (n: number) => number; campaignValues?: (c: Campaign) => Record<string, string>; fileBytes?: (f: FileRef) => Promise<Uint8Array | null>; emergencyStop?: () => Promise<boolean> };
export type WorkerReport = { claimed: number; accepted: number; skipped: number; failed: number; unknown: number; retried: number; fenced: number; deferred: number };

const TERMINAL = new Set(["accepted", "sent", "delivered", "read", "failed", "skipped", "unknown", "cancelled"]);

/** One worker pass: claim → re-check everything → fence → send → record. Safe to run in parallel. */
export type Prepared = { job: Job; token: number; campaign: Campaign; revision: TemplateRevision; to: string; files: (FileRef & { bytes?: Uint8Array })[]; request: Parameters<Provider["send"]>[0] };

/** Claim → re-check everything right before dispatch → record the hand-off (fenced). Returns the messages that may
 *  leave now. Used by the in-process worker and by the WhatsApp relay (a bot on the owner's PC claims through the API). */
export async function prepareBatch(store: Store, caps: ReturnType<Provider["capabilities"]>, o: WorkerOptions, rep: WorkerReport): Promise<Prepared[]> {
  const iso = () => o.now().toISOString(), out: Prepared[] = [];
  rep.unknown += await store.expireHandedOff(iso());
  if (o.emergencyStop && await o.emergencyStop()) return out;
  const jobs = await store.claim(o.batch, o.leaseMs, iso(), o.channel);
  rep.claimed += jobs.length;
  for (const j of jobs) {
    const token = j.claimToken!;
    const finish = async (patch: Partial<Job>, basis: string) => { const ok = await store.update(j.id, token, patch, basis, iso()); if (!ok) rep.fenced++; return ok; };
    const c = await store.campaign(j.campaignId), rev = c ? await store.revision(j.revisionId) : null;
    if (!c || !rev || c.status === "stopped") { await finish({ status: "cancelled", reason: "Campaign stopped or removed." }, "re-check before dispatch"); continue; }
    if (c.status === "draft" || c.status === "approved") { await finish({ status: "cancelled", reason: "The campaign went back to draft or is not scheduled; nothing was sent." }, "re-check before dispatch"); rep.skipped++; continue; }
    if (c.status === "paused") { await finish({ status: "queued", leaseUntil: undefined, claimToken: undefined, reason: "Campaign paused." }, "paused — released"); rep.deferred++; continue; }
    if (c.approval?.hash !== j.approvalHash || changedSinceApproval(c, rev as TemplateRevision).length || c.revisionId !== j.revisionId) {
      await finish({ status: "cancelled", reason: "The campaign changed after this job was approved; nothing was sent. Approve the new version to queue it." }, "approval no longer matches"); rep.skipped++; continue;
    }
    const [p] = await store.contacts([j.contactId]);
    if (!p) { await finish({ status: "skipped", reason: "Contact no longer exists." }, "re-check before dispatch"); rep.skipped++; continue; }
    if (o.testsOnly && !isTest(c)) { await finish({ status: "queued", leaseUntil: new Date(o.now().getTime() + 30 * 60_000).toISOString(), claimToken: undefined, reason: "Today's limit of the WhatsApp sender is reached; it continues tomorrow." }, "deferred: daily limit"); rep.deferred++; continue; }
    if (o.urgentOnly && !isUrgent(c)) { await finish({ status: "queued", leaseUntil: new Date(o.now().getTime() + 10 * 60_000).toISOString(), claimToken: undefined, reason: "Outside the sending hours of the WhatsApp sender." }, "deferred: outside sending hours"); rep.deferred++; continue; }
    if (inQuietHours(o.now(), c.limits)) { await finish({ status: "queued", leaseUntil: new Date(o.now().getTime() + 15 * 60_000).toISOString(), claimToken: undefined, reason: "Quiet hours." }, "deferred: quiet hours"); rep.deferred++; continue; }
    const check = eligible({ contact: p, channel: c.channel, purpose: c.purpose, consents: await store.consents([p.id]), suppressions: await store.suppressions(), limits: { ...c.limits, cooldownHours: 0, dailyCap: Infinity, perContactPerDay: Infinity, costCapUsd: Infinity }, usage: { contactSentAt: [], campaignToday: 0, spentUsd: 0 }, at: o.now() });
    if (!check.ok) { await finish({ status: "skipped", reason: check.reason }, "re-check before dispatch: " + check.code); rep.skipped++; continue; }
    const f = filesFor(c, p.id); const files: (FileRef & { bytes?: Uint8Array })[] = [];
    let fileError = f.error || "";
    for (const ref of f.files) {
      const cur = await store.file(ref.id, ref.version);
      if (!cur || !cur.available || cur.sha256 !== ref.sha256) { fileError = `File “${ref.name}” v${ref.version} is no longer available or changed.`; break; }
      if (cur.ownerContactId && cur.ownerContactId !== p.id) { fileError = `File “${ref.name}” belongs to another recipient.`; break; }
      files.push({ ...cur, bytes: o.fileBytes ? (await o.fileBytes(cur)) ?? undefined : undefined });
    }
    if (fileError) { await finish({ status: "skipped", reason: fileError }, "file check before dispatch"); rep.skipped++; continue; }
    if (files.length > caps.maxFiles || files.some((x) => x.size > caps.maxBytes || !caps.mimes.includes(x.mime))) { await finish({ status: "failed", reason: "Files do not fit the channel: " + caps.note }, "channel limits"); rep.failed++; continue; }
    // Hand-off is recorded (fenced) BEFORE the request leaves: a crash after this point can never cause a blind resend.
    if (!(await finish({ status: "handed_off", attempts: j.attempts + 1 }, "request about to leave"))) continue;
    const vals = valuesFor(p, o.campaignValues ? o.campaignValues(c) : {}), to = (c.channel === "email" ? p.email : p.phone)!;
    out.push({ job: { ...j, attempts: j.attempts + 1 }, token, campaign: c, revision: rev, to, files,
      request: { idempotencyKey: j.idempotencyKey, purpose: c.purpose, channel: c.channel, to, sender: c.sender, content: rev.content, rendered: render(rev.content, vals), language: rev.language, providerTemplate: rev.provider?.name, files } });
  }
  return out;
}

/** Records what happened to one prepared message (fenced on its claim token). */
export async function recordOutcome(store: Store, pr: Pick<Prepared, "job" | "token">, res: Awaited<ReturnType<Provider["send"]>>, o: Pick<WorkerOptions, "now" | "maxAttempts" | "backoffMs">, rep: WorkerReport) {
  const iso = () => o.now().toISOString(), j = pr.job, token = pr.token;
  const finish = async (patch: Partial<Job>, basis: string) => { const ok = await store.update(j.id, token, patch, basis, iso()); if (!ok) rep.fenced++; return ok; };
  await store.attempt({ jobId: j.id, n: j.attempts, claimToken: token, startedAt: iso(), outcome: res.kind === "accepted" ? "accepted" : res.kind === "rejected" ? "rejected" : res.kind, detail: "detail" in res ? res.detail : res.basis });
  if (res.kind === "accepted") { if (await finish({ status: "accepted", providerMessageId: res.messageId, reason: undefined }, res.basis)) rep.accepted++; }
  else if (res.kind === "timeout_after_send") { if (await finish({ status: "unknown", reason: "Outcome unknown: " + res.detail + ". Reconcile with the provider before any resend." }, "ambiguous result")) rep.unknown++; }
  else if ((res.kind === "error_before_send" || (res.kind === "rejected" && res.retryable)) && j.attempts < o.maxAttempts) {
    if (await finish({ status: "queued", claimToken: undefined, leaseUntil: new Date(o.now().getTime() + o.backoffMs(j.attempts)).toISOString(), reason: res.detail }, "retry later (" + res.kind + ")")) rep.retried++;
  } else if (await finish({ status: "failed", reason: res.kind === "rejected" ? `${res.code}: ${res.detail}` : res.detail }, "provider " + res.kind)) rep.failed++;
}

export const emptyReport = (): WorkerReport => ({ claimed: 0, accepted: 0, skipped: 0, failed: 0, unknown: 0, retried: 0, fenced: 0, deferred: 0 });

/** One worker pass: claim → re-check everything → fence → send → record. Safe to run in parallel. */
export async function workOnce(store: Store, provider: Provider, o: WorkerOptions): Promise<WorkerReport> {
  const rep = emptyReport();
  for (const pr of await prepareBatch(store, provider.capabilities(), o, rep)) await recordOutcome(store, pr, await provider.send(pr.request), o, rep);
  return rep;
}

/** Webhook status → job (dedup by message id + status, forward-only). */
export async function applyStatus(store: Store, ev: StatusEvent, now: Date): Promise<"duplicate" | "unknown-message" | "applied" | "kept"> {
  if (!(await store.seenEvent(ev.key))) return "duplicate";
  let j = await store.byProviderId(ev.messageId);
  if (!j && ev.callback) { j = await store.byKey(ev.callback); if (j) await store.setProviderId(j.id, ev.messageId); }
  if (!j) return "unknown-message";
  const n = nextStatus(j.status, ev.status);
  if (n.status === j.status) { if (n.note) await store.setStatus(j.id, j.status, n.note, now.toISOString()); return "kept"; }
  await store.setStatus(j.id, n.status, `provider webhook ${ev.status} at ${ev.at}${ev.error ? " (" + ev.error + ")" : ""}`, now.toISOString());
  return "applied";
}
export const isTerminal = (s: string) => TERMINAL.has(s);
