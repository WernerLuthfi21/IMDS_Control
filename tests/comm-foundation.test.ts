import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { approve, changedSinceApproval } from "@/lib/comm/approval";
import { estimateCost } from "@/lib/comm/eligibility";
import { imdsAudience } from "@/lib/comm/imds";
import { applyStatus, planRun, workOnce, type WorkerOptions } from "@/lib/comm/outbox";
import { MockProvider } from "@/lib/comm/providers/mock";
import { buildTemplatePayload, WhatsAppCloudProvider } from "@/lib/comm/providers/whatsapp-cloud";
import { missingVariables, render, undefinedPlaceholders, waPlaceholderProblems } from "@/lib/comm/render";
import { dueSlots, inQuietHours, slotsBetween } from "@/lib/comm/schedule";
import { MemoryStore } from "@/lib/comm/store";
import type { Campaign, Contact, FileRef, Limits, TemplateRevision } from "@/lib/comm/types";
import { statusEvents, verifySignature } from "@/lib/comm/webhook";

// SYNTHETIC data only: invented people, example.invalid addresses, +62 800 test numbers.
const T0 = new Date("2026-12-01T01:00:00Z"); // 08:00 WIB
const limits = (o: Partial<Limits> = {}): Limits => ({ tz: "Asia/Jakarta", quiet: { from: "21:00", to: "07:00" }, skipDates: [], dailyCap: 1000, perContactPerDay: 3, cooldownHours: 0, maxBatch: 100, costCapUsd: 50, unitCostUsd: 0.03, ...o });
const agendaV1: FileRef = { id: "agenda", version: 1, name: "Agenda.pdf", mime: "application/pdf", size: 2000, sha256: "a1" };
const agendaV2: FileRef = { ...agendaV1, version: 2, sha256: "a2" };
const people: Contact[] = [
  { id: "p1", name: "Rina", email: "rina@example.invalid", phone: "628000000001", attributes: { session: "Chemical safety 101" } },
  { id: "p2", name: "Budi", email: "budi@example.invalid", phone: "628000000002", attributes: { session: "Chemical safety 101" } },
  { id: "p3", name: "Sari", email: "sari@example.invalid", phone: "628000000003", attributes: {} }, // session missing
];
const emailRev = (o: Partial<TemplateRevision> = {}): TemplateRevision => ({ id: "rev-1", templateId: "tpl-training", rev: 1, language: "en", status: "approved", createdBy: "author@x", createdAt: T0.toISOString(),
  content: { channel: "email", subject: "Reminder: {session} tomorrow", body: "Hello {name},\nSee you at {session}, {venue}. The agenda is attached.", format: "text" },
  variables: [{ key: "session", label: "Session", required: true, sample: "Safety 101" }, { key: "venue", label: "Venue", required: true, sample: "Room A" }], ...o });

function setup(o: { channel?: "email" | "whatsapp"; rev?: Partial<TemplateRevision>; lim?: Partial<Limits>; files?: FileRef[] } = {}) {
  const s = new MemoryStore();
  people.forEach((p) => s.people.set(p.id, p));
  for (const p of people) for (const ch of ["email", "whatsapp"] as const) s.consentList.push({ contactId: p.id, channel: ch, purpose: "training-invitation", grantedAt: "2026-11-01T00:00:00Z", source: "registration form", evidence: "form #" + p.id });
  [agendaV1, agendaV2].forEach((f) => s.files.set(f.id + "@" + f.version, { ...f, available: true }));
  const rev = emailRev(o.channel === "whatsapp" ? { content: { channel: "whatsapp", body: "Hello {{1}}, reminder: {{2}} tomorrow at {{3}}.", params: ["name", "session", "venue"], header: { type: "DOCUMENT", fileRef: "shared" } }, provider: { name: "training_reminder_v1", status: "approved" }, ...o.rev } : o.rev);
  s.revisions.set(rev.id, rev);
  const c: Campaign = { id: "cmp-training", name: "Safety training", purpose: "training-invitation", channel: o.channel || "email", language: "en", sender: "Training team", templateId: rev.templateId, revisionId: rev.id,
    audience: { contactIds: ["p1", "p2", "p3"] }, sharedFiles: o.files || [agendaV1], personalFiles: {}, schedule: { kind: "relative", to: "training_start", offsetHours: -24 }, limits: limits(o.lim), status: "draft", createdBy: "author@x" };
  s.campaigns.set(c.id, c);
  return { s, c, rev };
}
const activate = (c: Campaign, rev: TemplateRevision, by = "approver@x") => { c.approval = approve(c, rev, by, T0.toISOString()); c.status = "active"; };
const opts = (o: Partial<WorkerOptions> = {}): WorkerOptions => ({ now: () => T0, leaseMs: 60_000, batch: 50, maxAttempts: 3, backoffMs: () => 60_000, campaignValues: () => ({ venue: "Room A" }), ...o });
const values = { venue: "Room A" };

describe("non-IMDS use case: training invitation with agenda PDF and H-1 reminder", () => {
  it("needs no IMDS data, binds the agenda version changed before approval, and sends through the mock provider", async () => {
    const { s, c, rev } = setup();
    c.sharedFiles = [agendaV2]; // agenda changed before approval
    activate(c, rev);
    const slot = slotsBetween(c.schedule, T0, new Date("2026-12-31T00:00:00Z"), c.limits, "2026-12-03T02:00:00Z");
    expect(slot).toEqual(["2026-12-02T02:00:00.000Z"]); // H-1 = 09:00 WIB the day before
    const plan = await planRun(s, c.id, slot[0], T0, values);
    expect(plan.queued).toBe(2);
    expect(plan.problems).toEqual([{ contactId: "p3", field: "session", message: "“Session” is empty for this recipient." }]);
    const mock = new MockProvider(undefined, "email");
    const r = await workOnce(s, mock, opts());
    expect(r.accepted).toBe(2);
    expect(mock.requests.map((q) => q.files.map((f) => f.version))).toEqual([[2], [2]]);
    expect(mock.requests[0].rendered).toMatchObject({ subject: "Reminder: Chemical safety 101 tomorrow" });
    expect(JSON.stringify(mock.requests)).not.toMatch(/part|model|IMDS|supplier/i);
  });
});

describe("modification after approval", () => {
  it("a file, text or language change after approval blocks queuing and cancels queued jobs with zero requests", async () => {
    const { s, c, rev } = setup();
    activate(c, rev);
    await planRun(s, c.id, "2026-12-02T02:00:00.000Z", T0, values);
    c.sharedFiles = [agendaV2];
    expect(changedSinceApproval(c, rev)).toEqual(["files"]);
    const mock = new MockProvider();
    const r = await workOnce(s, mock, opts());
    expect(r.skipped).toBe(2);
    expect(mock.requests).toHaveLength(0);
    expect([...s.jobs.values()].every((j) => j.status === "cancelled" && /changed after this job was approved/.test(j.reason || ""))).toBe(true);
    await expect(planRun(s, c.id, "2026-12-03T02:00:00.000Z", T0, values)).rejects.toThrow("Changed since approval: files");
    const rev2 = { ...rev, id: "rev-2", rev: 2, language: "id", status: "draft" as const };
    s.revisions.set(rev2.id, rev2); c.revisionId = rev2.id;
    expect(() => approve(c, rev2, "approver@x", T0.toISOString())).toThrow("must be approved first");
  });
  it("the sender approves (owner decision 2026-11-29); the official WhatsApp API still needs the provider's approval of that revision", () => {
    const { c, rev } = setup({ channel: "whatsapp", rev: { provider: { name: "training_reminder_v2", status: "pending" } } });
    expect(() => approve(c, rev, "author@x", T0.toISOString())).toThrow(/pending at the provider/);
    rev.provider = { name: "training_reminder_v2", status: "rejected", reason: "Variable at the start" };
    expect(() => approve(c, rev, "approver@x", T0.toISOString())).toThrow("rejected at the provider: Variable at the start");
    rev.provider = { name: "training_reminder_v2", status: "approved" };
    expect(approve(c, rev, "author@x", T0.toISOString()).by).toBe("author@x");
    rev.provider = { name: "training_reminder_v2", status: "pending" };
    expect(approve(c, rev, "author@x", T0.toISOString(), { providerCheck: false }).by).toBe("author@x"); // free text through the relay
  });
});

describe("consent", () => {
  it("revoked after queuing but before the worker → SKIPPED with the reason and zero provider requests", async () => {
    const { s, c, rev } = setup({ channel: "whatsapp" });
    activate(c, rev);
    expect((await planRun(s, c.id, "2026-12-02T02:00:00.000Z", T0, values)).queued).toBe(2);
    s.consentList.filter((x) => x.contactId === "p1" && x.channel === "whatsapp").forEach((x) => { x.revokedAt = "2026-12-01T00:30:00Z"; });
    const mock = new MockProvider();
    await workOnce(s, mock, opts());
    expect(mock.requests.map((r) => r.to)).toEqual(["628000000002"]);
    const p1 = [...s.jobs.values()].find((j) => j.contactId === "p1")!;
    expect(p1).toMatchObject({ status: "skipped", reason: "Rina withdrew consent for whatsapp (training-invitation)." });
  });
  it("no recorded consent is needed (owner decision 2026-11-29); a withdrawal for this channel and purpose still blocks, one for another purpose does not", async () => {
    const { s, c, rev } = setup({ channel: "whatsapp" });
    s.consentList = [{ contactId: "p2", channel: "whatsapp", purpose: "imds-followup", grantedAt: "2026-11-01T00:00:00Z", source: "x", evidence: "x", revokedAt: "2026-11-02T00:00:00Z" },
      { contactId: "p1", channel: "whatsapp", purpose: c.purpose, grantedAt: "2026-11-01T00:00:00Z", source: "x", evidence: "x", revokedAt: "2026-11-02T00:00:00Z" }];
    activate(c, rev);
    const plan = await planRun(s, c.id, "2026-12-02T02:00:00.000Z", T0, values);
    expect(plan.skipped.find((x) => x.contactId === "p1")?.code).toBe("OPTED_OUT");
    expect(plan.skipped.some((x) => x.contactId === "p2")).toBe(false);
    expect(plan.skipped.some((x) => x.code === "NO_CONSENT" as string)).toBe(false);
  });
});

describe("recovery and concurrency", () => {
  it("two workers on the same jobs send each message once", async () => {
    const { s, c, rev } = setup();
    activate(c, rev);
    await planRun(s, c.id, "2026-12-02T02:00:00.000Z", T0, values);
    const mock = new MockProvider(undefined, "email");
    await Promise.all([workOnce(s, mock, opts()), workOnce(s, mock, opts())]);
    expect(mock.requests).toHaveLength(2);
    expect(new Set(mock.requests.map((r) => r.idempotencyKey)).size).toBe(2);
  });
  it("a double trigger for the same slot does not create a second run or jobs", async () => {
    const { s, c, rev } = setup();
    activate(c, rev);
    const a = await planRun(s, c.id, "2026-12-02T02:00:00.000Z", T0, values), b = await planRun(s, c.id, "2026-12-02T02:00:00.000Z", T0, values);
    expect([a.queued, b.duplicateRun, s.jobs.size]).toEqual([2, true, 2]);
  });
  it("timeout after the provider accepted → UNKNOWN, no blind retry; a later webhook (callback = idempotency key) reconciles it", async () => {
    const { s, c, rev } = setup({ channel: "whatsapp" });
    activate(c, rev);
    await planRun(s, c.id, "2026-12-02T02:00:00.000Z", T0, values);
    const mock = new MockProvider((_, i) => (i === 0 ? "timeout_after_accept" : "accept"));
    const r1 = await workOnce(s, mock, opts());
    expect([r1.unknown, r1.accepted]).toEqual([1, 1]);
    await workOnce(s, mock, opts({ now: () => new Date(T0.getTime() + 3600_000) }));
    expect(mock.requests).toHaveLength(2); // nothing re-sent
    const unknown = [...s.jobs.values()].find((j) => j.status === "unknown")!;
    const [id] = [...mock.accepted.entries()].find(([, req]) => req.idempotencyKey === unknown.idempotencyKey)!;
    expect(await applyStatus(s, { messageId: id, status: "sent", at: T0.toISOString(), key: id + ":sent", callback: unknown.idempotencyKey }, T0)).toBe("applied");
    expect(s.jobs.get(unknown.id)!.status).toBe("sent");
  });
  it("duplicate and out-of-order webhooks: read before delivered, late sent, duplicate read", async () => {
    const { s, c, rev } = setup({ channel: "whatsapp" });
    activate(c, rev);
    await planRun(s, c.id, "2026-12-02T02:00:00.000Z", T0, values);
    await workOnce(s, new MockProvider(), opts());
    const j = [...s.jobs.values()][0], m = j.providerMessageId!;
    const ev = (status: "sent" | "delivered" | "read" | "failed") => ({ messageId: m, status, at: T0.toISOString(), key: m + ":" + status });
    expect(await applyStatus(s, ev("read"), T0)).toBe("applied");
    expect(await applyStatus(s, ev("read"), T0)).toBe("duplicate");
    expect(await applyStatus(s, ev("sent"), T0)).toBe("kept");
    expect(await applyStatus(s, ev("delivered"), T0)).toBe("kept");
    expect(await applyStatus(s, ev("failed"), T0)).toBe("kept");
    expect(s.jobs.get(j.id)!.status).toBe("read");
    expect(s.jobs.get(j.id)!.history.map((h) => h.status)).toEqual(["queued", "claimed", "handed_off", "accepted", "read", "read"]);
  });
  it("crash after claim: the lease expires, another worker reclaims, the old token is fenced", async () => {
    const { s, c, rev } = setup();
    activate(c, rev);
    await planRun(s, c.id, "2026-12-02T02:00:00.000Z", T0, values);
    const [stale] = await s.claim(1, 60_000, T0.toISOString()); // worker A claims then dies
    const later = new Date(T0.getTime() + 120_000), mock = new MockProvider(undefined, "email");
    await workOnce(s, mock, opts({ now: () => later }));
    expect(mock.requests).toHaveLength(2);
    expect(await s.update(stale.id, stale.claimToken!, { status: "failed" }, "zombie", later.toISOString())).toBe(false);
  });
  it("crash after hand-off: never re-sent, becomes UNKNOWN for an operator", async () => {
    const { s, c, rev } = setup();
    activate(c, rev);
    await planRun(s, c.id, "2026-12-02T02:00:00.000Z", T0, values);
    const [j] = await s.claim(1, 60_000, T0.toISOString());
    await s.update(j.id, j.claimToken!, { status: "handed_off" }, "request about to leave", T0.toISOString());
    const mock = new MockProvider(undefined, "email");
    const r = await workOnce(s, mock, opts({ now: () => new Date(T0.getTime() + 120_000) }));
    expect(r.unknown).toBe(1);
    expect(mock.requests.map((q) => q.to)).not.toContain(people.find((p) => p.id === j.contactId)!.email);
  });
  it("error before the request left is retried with backoff; a definitive rejection is not", async () => {
    const { s, c, rev } = setup();
    activate(c, rev);
    await planRun(s, c.id, "2026-12-02T02:00:00.000Z", T0, values);
    const mock = new MockProvider((r) => (r.to.startsWith("rina") ? "reject" : "accept"), "email");
    let calls = 0; const flaky = { id: "flaky", capabilities: () => mock.capabilities(), send: async (r: Parameters<MockProvider["send"]>[0]) => (calls++ === 0 ? { kind: "error_before_send" as const, detail: "ECONNREFUSED" } : mock.send(r)) };
    const r1 = await workOnce(s, flaky, opts());
    expect(r1.retried).toBe(1);
    await workOnce(s, flaky, opts({ now: () => new Date(T0.getTime() + 120_000) }));
    expect([...s.jobs.values()].map((j) => j.status).sort()).toEqual(["accepted", "failed"]);
  });
  it("missed slots are reported, not sent late; quiet hours defer", () => {
    const l = limits();
    const r = dueSlots({ kind: "recurring", rrule: { freq: "daily", hour: 8, minute: 0 } }, new Date("2026-11-29T00:00:00Z"), new Date("2026-12-01T01:10:00Z"), l, 30);
    expect(r.due).toEqual(["2026-12-01T01:00:00.000Z"]);
    expect(r.missed).toEqual(["2026-11-29T01:00:00.000Z", "2026-11-30T01:00:00.000Z"]);
    expect(inQuietHours(new Date("2026-12-01T15:00:00Z"), l)).toBe(true); // 22:00 WIB
    expect(inQuietHours(T0, l)).toBe(false);
    expect(estimateCost(400, 4, l)).toEqual({ usd: 48, withinCap: true });
  });
});

describe("IMDS integration: look-alike suppliers keep their own parts and files", () => {
  it("PT Alpha never gets PT Alpha Jaya's parts or file; duplicate parts keep every master id", async () => {
    const file = (n: string): FileRef => ({ id: "pdf-" + n, version: 1, name: n + ".pdf", mime: "application/pdf", size: 900, sha256: "h-" + n });
    const aud = imdsAudience([
      { company: "PT Alpha", vendorCode: "9001", partNo: "A-1", partName: "Bracket", model: "737D", status: "missing", masterIds: ["m1", "m2"] },
      { company: "PT Alpha Jaya", vendorCode: "9002", partNo: "J-1", partName: "Clamp", model: "737D", status: "missing", masterIds: ["m3"] },
    ], [{ company: "PT Alpha", vendorCode: "9001", name: "Rina", phone: "628000000001" }, { company: "PT Alpha Jaya", vendorCode: "9002", name: "Budi", phone: "628000000002" }], (c) => file(c.replace(/\s/g, "_")));
    expect(aud.scope).toEqual({ "imds:9001": ["m1", "m2"], "imds:9002": ["m3"] });
    const s = new MemoryStore();
    aud.contacts.forEach((p) => { s.people.set(p.id, p); s.consentList.push({ contactId: p.id, channel: "whatsapp", purpose: "imds-followup", grantedAt: "2026-11-01T00:00:00Z", source: "directory", evidence: "x" }); });
    Object.values(aud.personalFiles).forEach((f) => s.files.set(f.id + "@1", { ...f, available: true }));
    const rev: TemplateRevision = { ...emailRev(), content: { channel: "whatsapp", body: "{{1}}: {{2}} part(s) of {{3}}.", params: ["name", "count", "supplier"], header: { type: "DOCUMENT", fileRef: "personal" } }, variables: [], provider: { name: "imds_followup_v1", status: "approved" } };
    s.revisions.set(rev.id, rev);
    const c: Campaign = { id: "imds", name: "IMDS weekly", purpose: "imds-followup", channel: "whatsapp", language: "id", sender: "TMMIN ME", templateId: "t", revisionId: rev.id, audience: { contactIds: aud.contacts.map((x) => x.id) }, sharedFiles: [], personalFiles: aud.personalFiles, schedule: { kind: "once", at: T0.toISOString() }, limits: limits(), status: "draft", createdBy: "author@x" };
    s.campaigns.set(c.id, c); activate(c, rev);
    await planRun(s, c.id, T0.toISOString(), T0);
    const mock = new MockProvider();
    await workOnce(s, mock, opts());
    expect(mock.requests.map((r) => [r.to, r.files.map((f) => f.name), r.rendered.body])).toEqual([
      ["628000000001", ["PT_Alpha.pdf"], "Rina: 1 part(s) of PT Alpha."],
      ["628000000002", ["PT_Alpha_Jaya.pdf"], "Budi: 1 part(s) of PT Alpha Jaya."],
    ]);
  });
  it("a personal file swapped to another recipient is refused at dispatch", async () => {
    const { s, c, rev } = setup();
    c.personalFiles = { p1: { ...agendaV1, ownerContactId: "p2" } };
    activate(c, rev);
    const plan = await planRun(s, c.id, "2026-12-02T02:00:00.000Z", T0, values);
    expect(plan.skipped.find((x) => x.contactId === "p1")?.code).toBe("FILE_OWNER");
  });
});

describe("templates, rendering and the WhatsApp Cloud adapter (contract, stubbed fetch)", () => {
  it("validates placeholders and renders exactly what is sent", () => {
    const rev = emailRev();
    expect(undefinedPlaceholders({ ...rev.content, body: "Hi {nmae}" } as never, rev.variables)).toEqual(["nmae"]);
    expect(waPlaceholderProblems({ channel: "whatsapp", body: "Hi {{1}} {{3}}", params: ["name", "x"] })).toEqual(["The body uses 3 parameter(s) but 2 are mapped.", "{{2}} is missing; WhatsApp needs them in order."]);
    expect(render({ channel: "whatsapp", body: "Hi {{1}}, {{2}}", params: ["name", "session"] }, { name: "Rina", session: "S1" })).toEqual({ body: "Hi Rina, S1", params: ["Rina", "S1"], footer: undefined });
    expect(missingVariables(rev.variables, { session: " " }, "p9").map((p) => p.field)).toEqual(["session", "venue"]);
  });
  it("builds the template payload and classifies outcomes", async () => {
    const req = { idempotencyKey: "k1", channel: "whatsapp" as const, to: "628000000001", sender: "x", language: "en", providerTemplate: "training_reminder_v1",
      content: { channel: "whatsapp" as const, body: "Hi {{1}}", params: ["name"], header: { type: "DOCUMENT" as const } }, rendered: { body: "Hi Rina", params: ["Rina"] }, files: [agendaV1] };
    expect(buildTemplatePayload(req, "MEDIA1")).toEqual({ messaging_product: "whatsapp", recipient_type: "individual", to: "628000000001", type: "template", biz_opaque_callback_data: "k1",
      template: { name: "training_reminder_v1", language: { code: "en" }, components: [{ type: "header", parameters: [{ type: "document", document: { id: "MEDIA1", filename: "Agenda.pdf" } }] }, { type: "body", parameters: [{ type: "text", text: "Rina" }] }] } });
    const urls: string[] = [];
    const mk = (status: number, body: unknown, throwErr?: Error) => new WhatsAppCloudProvider({ version: "v23.0", phoneNumberId: "PNID", token: "t", timeoutMs: 1000, mediaId: async () => "MEDIA1",
      fetchImpl: (async (u: string) => { urls.push(u); if (throwErr) throw throwErr; return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch });
    expect(await mk(200, { messages: [{ id: "wamid.1" }] }).send(req)).toEqual({ kind: "accepted", messageId: "wamid.1", basis: "Cloud API v23.0 HTTP 200" });
    expect(urls[0]).toBe("https://graph.facebook.com/v23.0/PNID/messages");
    expect((await mk(500, {}).send(req)).kind).toBe("timeout_after_send");
    expect(await mk(429, { error: { code: 130429, message: "Rate limit" } }).send(req)).toMatchObject({ kind: "rejected", retryable: true });
    expect(await mk(400, { error: { code: 132001, message: "Template does not exist" } }).send(req)).toMatchObject({ kind: "rejected", retryable: false, code: "132001" });
    expect((await mk(0, {}, Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } })).send(req)).kind).toBe("error_before_send");
    expect((await mk(0, {}, new DOMException("aborted", "AbortError")).send(req)).kind).toBe("timeout_after_send");
    expect(await mk(200, {}).send({ ...req, files: [agendaV1, agendaV2] })).toMatchObject({ kind: "rejected", code: "MEDIA_COUNT" });
  });
  it("verifies the webhook signature on the raw body and parses status receipts", () => {
    const raw = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: "wamid.1", status: "read", timestamp: "1764550800", biz_opaque_callback_data: "k1" }, { id: "wamid.2", status: "failed", timestamp: "1764550800", errors: [{ code: 131049, title: "Not delivered" }] }] } }] }] });
    const sig = "sha256=" + createHmac("sha256", "app-secret").update(raw).digest("hex");
    expect(verifySignature(raw, sig, "app-secret")).toBe(true);
    expect(verifySignature(raw + " ", sig, "app-secret")).toBe(false);
    expect(verifySignature(raw, "sha256=00", "app-secret")).toBe(false);
    expect(verifySignature(raw, sig, "")).toBe(false);
    expect(statusEvents(JSON.parse(raw)).map((e) => [e.key, e.callback ?? null, e.error ?? null])).toEqual([["wamid.1:read", "k1", null], ["wamid.2:failed", null, "131049 Not delivered"]]);
  });
});

describe("IMDS → WhatsApp auto blast pieces (SYNTHETIC)", () => {
  it("imports one contact per supplier with outstanding parts, number from the Directory, part list on one line", async () => {
    const { imdsContacts } = await import("@/lib/comm/imds-sync");
    const parts = [
      { id: "1", company_name: "PT Alpha", vendor_code: "9001", part_no: "A-1", part_name: "x", project: "737D", imds_status: "NOT SUBMITTED YET", submission_plan: "2026-12-10", main_pic_email: "a@example.invalid" },
      { id: "2", company_name: "PT Alpha", vendor_code: "9001", part_no: "A-2", part_name: "x", project: "737D", imds_status: "REJECTED", submission_plan: "2026-12-05", main_pic_email: null },
      { id: "3", company_name: "PT Alpha", vendor_code: "9001", part_no: "A-3", part_name: "x", project: "737D", imds_status: "ACCEPTED", submission_plan: null, main_pic_email: null },
      { id: "4", company_name: "PT Alpha Jaya", vendor_code: "9002", part_no: "J-1", part_name: "x", project: "737D", imds_status: "", submission_plan: null, main_pic_email: null },
    ];
    const dir = { entries: { a: { name: "PT Alpha", code: "9001", f: { pic1_name: "Rina", pic1_phone: "0812-0000-1111" } }, j: { name: "PT Alpha Jaya", code: "9002", f: {} } } };
    const r = imdsContacts(parts, dir);
    expect(r.contacts.map((c) => [c.id, c.name, c.phone, c.attributes.count, c.attributes.partlist, c.attributes.deadline])).toEqual([
      ["imds:9001", "Rina", "6281200001111", "2", "A-2 (rejected); A-1", "2026-12-05"],
      ["imds:9002", "PT Alpha Jaya", null, "1", "J-1", "the agreed date"],
    ]);
    expect(r.noNumber).toEqual(["PT Alpha Jaya"]);
  });
  it("WhatsApp parameters never carry line breaks or long space runs", async () => {
    const { cleanParam } = await import("@/lib/comm/providers/whatsapp-cloud");
    expect(cleanParam("1. A-1\n2. A-2\tx      y")).toBe("1. A-1 · 2. A-2 · x   y");
    expect(cleanParam("")).toBe("-");
  });
  it("uploads the header document to the media endpoint and uses the returned id", async () => {
    const { mediaUploader } = await import("@/lib/comm/providers/whatsapp-cloud");
    let url = "", body: FormData | null = null;
    const up = mediaUploader({ version: "v23.0", phoneNumberId: "PN", token: "t", fetchImpl: (async (u: string, init: RequestInit) => { url = u; body = init.body as FormData; return new Response(JSON.stringify({ id: "MEDIA9" }), { status: 200 }); }) as unknown as typeof fetch });
    expect(await up({ ...agendaV1, bytes: new Uint8Array([37, 80, 68, 70]) })).toBe("MEDIA9");
    expect(url).toBe("https://graph.facebook.com/v23.0/PN/media");
    expect((body as unknown as FormData).get("messaging_product")).toBe("whatsapp");
    await expect(up({ ...agendaV1 })).rejects.toThrow("has no stored bytes");
  });
});

describe("WhatsApp relay (free path, SYNTHETIC)", () => {
  it("authorises only the exact long token and recognises STOP replies", async () => {
    const { relayAuthorized, isOptOut, relayText } = await import("@/lib/comm/relay");
    const tok = "x".repeat(32);
    expect(relayAuthorized("Bearer " + tok, tok)).toBe(true);
    expect(relayAuthorized("Bearer " + tok + "y", tok)).toBe(false);
    expect(relayAuthorized("Bearer short", "short")).toBe(false);
    expect(relayAuthorized(null, tok)).toBe(false);
    expect(["STOP", " berhenti ", "Unsubscribe!"].every(isOptOut)).toBe(true);
    expect(isOptOut("stop sending the PDF please")).toBe(false);
    expect(relayText("Halo", undefined, true)).toBe("Halo\n\nBalas STOP jika tidak ingin menerima pesan ini lagi.");
    expect(relayText("Halo", "TMMIN", false)).toBe("Halo\n\nTMMIN");
  });
  it("claim → send → result: consent re-checked, sent once, receipts move forward, failures map safely", async () => {
    const { RELAY_CAPS, toSendResult } = await import("@/lib/comm/relay");
    const { prepareBatch, recordOutcome, emptyReport } = await import("@/lib/comm/outbox");
    const { s, c, rev } = setup({ channel: "whatsapp" });
    activate(c, rev);
    await planRun(s, c.id, "2026-12-02T02:00:00.000Z", T0, values);
    s.consentList.filter((x) => x.contactId === "p2").forEach((x) => { x.revokedAt = "2026-12-01T00:00:00Z"; });
    const rep = emptyReport(), o = { ...opts(), channel: "whatsapp" as const, leaseMs: 45 * 60_000, batch: 5 };
    const ready = await prepareBatch(s, RELAY_CAPS, o, rep);
    expect(ready.map((r) => r.to)).toEqual(["628000000001"]);          // p2 revoked → skipped, p3 missing variable
    expect(await prepareBatch(s, RELAY_CAPS, o, emptyReport())).toEqual([]); // a second relay gets nothing
    await recordOutcome(s, ready[0], toSendResult("sent", "ABC", ""), o, rep);
    const j = s.jobs.get(ready[0].job.id)!;
    expect([j.status, j.providerMessageId]).toEqual(["accepted", "relay:ABC"]);
    expect(await applyStatus(s, { messageId: "relay:ABC", status: "read", at: T0.toISOString(), key: "relay:ABC:read" }, T0)).toBe("applied");
    expect(s.jobs.get(j.id)!.status).toBe("read");
    // Result with a stale token (another relay, crash) is fenced.
    rep.fenced = 0;
    await recordOutcome(s, { job: j, token: 999 }, toSendResult("sent", "X", ""), o, rep);
    expect(rep.fenced).toBe(1);
    expect(toSendResult("not_on_whatsapp", undefined, "")).toMatchObject({ kind: "rejected", retryable: false });
    expect(toSendResult("failed_before_send", undefined, "").kind).toBe("error_before_send");
    expect(toSendResult("unknown", undefined, "").kind).toBe("timeout_after_send");
    expect(toSendResult("sent", undefined, "").kind).toBe("timeout_after_send"); // "sent" without an id is not proof
  });
  it("relay mode approves WhatsApp free text without a provider template", () => {
    const { c, rev } = setup({ channel: "whatsapp", rev: { provider: undefined } });
    expect(() => approve(c, rev, "approver@x", T0.toISOString())).toThrow(/not submitted at the provider/);
    expect(approve(c, rev, "approver@x", T0.toISOString(), { providerCheck: false }).hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("one-click relay setup (SYNTHETIC)", () => {
  it("creates a long random token and stores only its hash", async () => {
    const { newRelayToken, hashToken } = await import("@/lib/comm/relay-store");
    const a = newRelayToken(), b = newRelayToken();
    expect(a).not.toBe(b); expect(a.length).toBeGreaterThanOrEqual(40);
    expect(hashToken(a)).toMatch(/^[0-9a-f]{64}$/); expect(hashToken(a)).not.toContain(a);
  });
  it("builds a Windows installer that runs its own PowerShell part and a macOS/Linux script", async () => {
    const { windowsInstaller, unixInstaller, NODE_VERSION } = await import("@/lib/comm/relay-installer");
    const w = windowsInstaller("https://app.example.invalid", "tok'en-123456789012345678901234");
    expect(w.startsWith("@echo off\r\n")).toBe(true);
    expect(w).toContain("#PS'+'START"); expect(w.split("#PSSTART").length).toBe(2);
    expect(w).toContain("$Token = 'tok''en-123456789012345678901234'"); // quotes escaped for PowerShell
    expect(w).toContain(`node-v${NODE_VERSION}-win-x64.zip`);
    expect(w).toContain("/api/comm/relay?file=$f"); expect(w).toContain("npm.cmd') ci --omit=dev"); expect(w).toContain("GetFolderPath('Startup')");
    const u = unixInstaller("https://app.example.invalid", "abc");
    expect(u).toContain("URL='https://app.example.invalid'"); expect(u).toContain("npm ci --omit=dev"); expect(u).toContain("@reboot");
  });
});
