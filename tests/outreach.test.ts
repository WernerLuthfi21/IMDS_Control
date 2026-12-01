import { describe, expect, it } from "vitest";
import { buildQuick, contentOf, normalizePhone, parseRecipients } from "@/lib/comm/quick";
import { approve } from "@/lib/comm/approval";
import { render } from "@/lib/comm/render";
import { scopeOfPurpose } from "@/lib/comm/runtime";
import { PowerAutomateEmailProvider } from "@/lib/comm/providers/power-automate-email";
import { DEFAULT_TEMPLATES, fill, sanitizeTemplates } from "@/lib/outreach/templates";
import { buildEml } from "@/lib/followup/eml";
import type { TemplateRevision } from "@/lib/comm/types";

const NOW = new Date("2026-11-30T02:00:00Z");

describe("Follow-up & Campaigns quick send (SYNTHETIC)", () => {
  it("normalises Indonesian numbers and parses typed recipient lists", () => {
    expect(normalizePhone("0812-3456-7890")).toBe("6281234567890");
    expect(normalizePhone("+62 813 1111 2222")).toBe("6281311112222");
    expect(normalizePhone("12")).toBe("");
    const r = parseRecipients("email", "Rina Wati, RINA@x.example.invalid\nAndi <andi@x.example.invalid>; bad\nrina@x.example.invalid");
    expect(r.ok).toEqual([{ name: "Rina Wati", address: "rina@x.example.invalid" }, { name: "Andi", address: "andi@x.example.invalid" }]);
    expect(r.bad).toEqual(["bad"]);
  });
  it("turns {fields} into WhatsApp {{n}} parameters that render back to the same text", () => {
    const { content, variables } = contentOf("whatsapp", "", "Halo {name}, {count} part {supplier}: {partlist}. {name}");
    expect(content).toMatchObject({ channel: "whatsapp", body: "Halo {{1}}, {{2}} part {{3}}: {{4}}. {{1}}", params: ["name", "count", "supplier", "partlist"] });
    expect(variables.map((v) => v.key)).toEqual(["count", "supplier", "partlist"]);
    expect(render(content, { name: "Rina", count: "2", supplier: "PT S", partlist: "A; B" }).body).toBe("Halo Rina, 2 part PT S: A; B. Rina");
  });
  it("blast now: an active, approved campaign by the person who clicks, no consent needed", () => {
    const q = buildQuick({ scope: "custom", channel: "whatsapp", mode: "now", name: "Kick-off", body: "Halo {name}", recipients: [{ name: "Rina", address: "0812 3456 7890" }, { name: "x", address: "abc" }] }, "user-1", NOW);
    expect(q.contacts.map((c) => [c.id, c.phone])).toEqual([["custom:whatsapp:6281234567890", "6281234567890"]]);
    expect(q.campaign).toMatchObject({ status: "active", purpose: "outreach-custom-whatsapp", schedule: { kind: "once", at: NOW.toISOString() } });
    const rev = { ...q.revision, id: "r", templateId: "t" } as TemplateRevision;
    expect(approve({ ...q.campaign, id: "c", templateId: "t", revisionId: "r" }, rev, "user-1", NOW.toISOString(), { providerCheck: false }).by).toBe("user-1");
  });
  it("test goes only to me with the first recipient's values; e-mail needs a subject; schedules cannot be in the past", () => {
    const q = buildQuick({ scope: "judgement", channel: "email", mode: "test", name: "", subject: "IMDS {partNo}", body: "Dear {supplier}", testTo: "me@x.example.invalid",
      recipients: [{ name: "Rina", address: "rina@x.example.invalid", values: { partNo: "SYN-1", supplier: "PT S" } }, { name: "Andi", address: "andi@x.example.invalid" }] }, "u", NOW);
    expect(q.contacts).toHaveLength(1);
    expect(q.contacts[0]).toMatchObject({ email: "me@x.example.invalid", attributes: { partNo: "SYN-1", supplier: "PT S" } });
    expect(q.campaign.name.startsWith("Test · ")).toBe(true);
    expect(() => buildQuick({ scope: "custom", channel: "email", mode: "now", name: "", body: "x", recipients: [{ name: "a", address: "a@x.example.invalid" }] }, "u", NOW)).toThrow("subject");
    expect(() => buildQuick({ scope: "custom", channel: "whatsapp", mode: "test", name: "", body: "x", recipients: [] }, "u", NOW)).toThrow("own WhatsApp number");
    expect(() => buildQuick({ scope: "custom", channel: "whatsapp", mode: "schedule", name: "", body: "x", recipients: [{ name: "a", address: "081234567890" }], schedule: { kind: "once", at: "2026-01-01T00:00:00Z" } }, "u", NOW)).toThrow("past");
  });
  it("maps the campaign purpose to the payload source", () => {
    expect(scopeOfPurpose("imds-followup")).toBe("tracker");
    expect(scopeOfPurpose("outreach-judgement-email")).toBe("judgement");
    expect(scopeOfPurpose("outreach-custom-email")).toBe("custom");
  });
});

describe("Power Automate e-mail provider (SYNTHETIC, no network)", () => {
  const req = { idempotencyKey: "k1", purpose: "outreach-custom-email", channel: "email" as const, to: "rina@x.example.invalid", sender: "", language: "en", content: { channel: "email" as const, subject: "S", body: "B", format: "text" as const },
    rendered: { subject: "Hello", body: "Dear Rina" }, files: [{ id: "f", version: 1, name: "a.pdf", mime: "application/pdf", size: 3, sha256: "x", bytes: new Uint8Array([37, 80, 68]) }] };
  it("202 is a hand-off, never a delivery; the v2 payload carries the file", async () => {
    let body: Record<string, unknown> = {};
    const p = new PowerAutomateEmailProvider({ url: "https://flow.example.invalid", secret: "s", source: () => "custom", fetchImpl: (async (_u: string, init: RequestInit) => { body = JSON.parse(String(init.body)); return new Response(null, { status: 202 }); }) as unknown as typeof fetch });
    const r = await p.send(req);
    expect(r).toMatchObject({ kind: "accepted", basis: expect.stringContaining("not a delivery confirmation") });
    expect(body).toMatchObject({ type: "supplier_email", version: 2, source: "custom", to: "rina@x.example.invalid", subject: "Hello", files: [{ name: "a.pdf", contentBytes: "JVBE" }] });
  });
  it("a 500 can be retried, a 400 cannot, a timeout is UNKNOWN", async () => {
    const make = (status: number) => new PowerAutomateEmailProvider({ url: "https://flow.example.invalid", secret: null, source: () => "custom", fetchImpl: (async () => new Response("no", { status })) as unknown as typeof fetch });
    expect(await make(500).send(req)).toMatchObject({ kind: "rejected", retryable: true });
    expect(await make(400).send(req)).toMatchObject({ kind: "rejected", retryable: false });
    const slow = new PowerAutomateEmailProvider({ url: "https://flow.example.invalid", secret: null, source: () => "custom", fetchImpl: (async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); }) as unknown as typeof fetch });
    expect((await slow.send(req)).kind).toBe("timeout_after_send");
  });
});

describe("Templates and drafts", () => {
  it("built-in templates always exist, edits override them, user templates are kept", () => {
    const t = sanitizeTemplates({ templates: [{ id: "custom-email-general", scope: "custom", channel: "email", name: "Mine", subject: "S", body: "B" }, { id: "x1", scope: "judgement", channel: "whatsapp", name: "Extra", subject: "", body: "Hi" }] }).templates;
    expect(t.length).toBe(DEFAULT_TEMPLATES.length + 1);
    expect(t.find((x) => x.id === "custom-email-general")).toMatchObject({ name: "Mine", builtIn: true });
    expect(sanitizeTemplates(null).templates).toHaveLength(DEFAULT_TEMPLATES.length);
    expect(fill("Dear {name} {unknown}", { name: "Rina" })).toBe("Dear Rina {unknown}");
  });
  it("every built-in template only uses fields its scope can fill", async () => {
    const { PLACEHOLDERS } = await import("@/lib/outreach/templates");
    for (const t of DEFAULT_TEMPLATES) for (const m of (t.subject + t.body).matchAll(/\{([a-z0-9_]+)\}/gi)) expect(PLACEHOLDERS[t.scope].map((p) => p.key), t.id).toContain(m[1]);
  });
  it("the Outlook draft (.eml) is the same in the browser path", () => {
    const eml = buildEml({ to: ["rina@x.example.invalid"], cc: [], subject: "Halo", body: "Isi", attachments: [{ name: "a.pdf", contentType: "application/pdf", contentBytes: "JVBE" }] });
    expect(eml).toContain("X-Unsent: 1"); expect(eml).toContain('filename="a.pdf"');
  });
});

describe("approval survives a database round trip (regression: HTTP 500 on Blast now)", () => {
  it("jsonb key order does not invalidate the approval", async () => {
    const { changedSinceApproval } = await import("@/lib/comm/approval");
    const q = buildQuick({ scope: "custom", channel: "whatsapp", mode: "now", name: "", body: "Halo {name}", recipients: [{ name: "Rina", address: "081234567890" }],
      files: [{ id: "f-1", version: 1, name: "a.pdf", mime: "application/pdf", size: 3, sha256: "x" }] }, "u", NOW);
    const rev = { ...q.revision, id: "r", templateId: "t" } as TemplateRevision;
    const c = { ...q.campaign, id: "c", templateId: "t", revisionId: "r" };
    c.approval = approve(c, rev, "u", NOW.toISOString(), { providerCheck: false });
    // Postgres jsonb stores keys shortest-first, then alphabetically: rebuild every object in that order.
    const jsonb = (v: unknown): unknown => Array.isArray(v) ? v.map(jsonb) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).map((k) => [k, jsonb((v as Record<string, unknown>)[k])])) : v;
    const back = jsonb(JSON.parse(JSON.stringify(c))) as typeof c, revBack = jsonb(JSON.parse(JSON.stringify(rev))) as TemplateRevision;
    expect(JSON.stringify(back.limits)).not.toBe(JSON.stringify(c.limits));
    expect(changedSinceApproval(back, revBack)).toEqual([]);
  });
});

describe("automation schedules, live lists, safety (SYNTHETIC)", () => {
  it("fires on the right days: daily, biweekly, monthly by week / last week / day number", async () => {
    const { onDay } = await import("@/lib/comm/schedule");
    const r = (o: object) => ({ freq: "weekly" as const, hour: 9, minute: 0, ...o });
    expect(onDay(r({ freq: "daily" }), "2026-12-06", 0)).toBe(true);
    expect(onDay(r({ freq: "daily", byDay: [1, 2, 3, 4, 5] }), "2026-12-06", 0)).toBe(false);
    // anchor week of Mon 30 Nov 2026: Tue 1 Dec yes, Tue 8 Dec no, Tue 15 Dec yes
    const bi = r({ freq: "biweekly", byDay: [2], anchor: "2026-11-30" });
    expect([onDay(bi, "2026-12-01", 2), onDay(bi, "2026-12-08", 2), onDay(bi, "2026-12-15", 2)]).toEqual([true, false, true]);
    const first = r({ freq: "monthly", byDay: [1], monthWeek: 1 }), last = r({ freq: "monthly", byDay: [1], monthWeek: 5 });
    expect([onDay(first, "2026-12-07", 1), onDay(first, "2026-12-14", 1), onDay(last, "2026-12-28", 1), onDay(last, "2026-12-21", 1)]).toEqual([true, false, true, false]);
    const d31 = r({ freq: "monthly", monthDay: 31 });
    expect([onDay(d31, "2027-02-28", 0), onDay(d31, "2027-02-27", 6), onDay(d31, "2026-12-31", 4)]).toEqual([true, false, true]);
  });
  it("slots of a biweekly rule are 14 days apart at the exact local time", async () => {
    const { slotsBetween } = await import("@/lib/comm/schedule");
    const s = slotsBetween({ kind: "recurring", rrule: { freq: "biweekly", byDay: [2], hour: 9, minute: 30, anchor: "2026-11-30" } }, new Date("2026-11-30T00:00:00Z"), new Date("2026-12-31T00:00:00Z"), { tz: "Asia/Jakarta", quiet: null, skipDates: [], dailyCap: 9, perContactPerDay: 9, cooldownHours: 0, maxBatch: 9, costCapUsd: 0, unitCostUsd: 0 });
    expect(s).toEqual(["2026-12-01T02:30:00.000Z", "2026-12-15T02:30:00.000Z", "2026-12-29T02:30:00.000Z"]);
  });
  it("safety becomes limits; send right away and tests ignore the hours; a live list has no fixed ids", () => {
    const q = buildQuick({ scope: "judgement", channel: "whatsapp", mode: "schedule", name: "Weekly", body: "Halo {supplier}", recipients: [], source: "judgement",
      schedule: { kind: "recurring", rrule: { freq: "weekly", byDay: [1], hour: 9, minute: 0 } }, safety: { dailyCap: 25, cooldownDays: 3, hours: { from: "08:00", to: "17:00" } } }, "u", NOW);
    expect(q.campaign.audience).toEqual({ contactIds: [], source: "judgement" });
    expect(q.campaign.limits).toMatchObject({ dailyCap: 25, cooldownHours: 72, quiet: { from: "17:00", to: "08:00" } });
    const now = buildQuick({ scope: "custom", channel: "whatsapp", mode: "now", name: "", body: "x", recipients: [{ name: "a", address: "081234567890" }], urgent: true, safety: { hours: { from: "08:00", to: "17:00" } } }, "u", NOW);
    expect(now.campaign.values).toEqual({ __urgent: "1" }); expect(now.campaign.limits.quiet).toBeNull();
    expect(() => buildQuick({ scope: "custom", channel: "whatsapp", mode: "schedule", name: "", body: "x", recipients: [{ name: "a", address: "081234567890" }], schedule: { kind: "recurring", rrule: { freq: "weekly", byDay: [], hour: 9, minute: 0 } } }, "u", NOW)).toThrow("at least one day");
    expect(() => buildQuick({ scope: "custom", channel: "whatsapp", mode: "now", name: "", body: "x", recipients: [{ name: "a", address: "081234567890" }], safety: { dailyCap: 5000 } }, "u", NOW)).toThrow("daily limit");
  });
  it("outside the sender's hours only urgent campaigns are handed over; the rest wait", async () => {
    const { MemoryStore } = await import("@/lib/comm/store");
    const { planRun, prepareBatch, emptyReport } = await import("@/lib/comm/outbox");
    const { RELAY_CAPS } = await import("@/lib/comm/relay");
    const s = new MemoryStore();
    const mk = (id: string, urgent: boolean) => {
      const q = buildQuick({ scope: "custom", channel: "whatsapp", mode: "now", name: id, body: "Halo {name}", recipients: [{ name: id, address: urgent ? "081200000001" : "081200000002" }], urgent }, "u", NOW);
      const rev = { ...q.revision, id: "r-" + id, templateId: "t" } as TemplateRevision, c = { ...q.campaign, id, templateId: "t", revisionId: rev.id };
      c.approval = approve(c, rev, "u", NOW.toISOString(), { providerCheck: false });
      s.revisions.set(rev.id, rev); s.campaigns.set(id, c); q.contacts.forEach((p) => s.people.set(p.id, p));
      return c;
    };
    mk("later", false); mk("urgent", true);
    for (const id of ["later", "urgent"]) await planRun(s, id, NOW.toISOString(), NOW);
    const rep = emptyReport();
    const out = await prepareBatch(s, RELAY_CAPS, { channel: "whatsapp", urgentOnly: true, now: () => NOW, leaseMs: 60_000, batch: 10, maxAttempts: 3, backoffMs: () => 1 }, rep);
    expect(out.map((p) => p.campaign.id)).toEqual(["urgent"]);
    expect([...s.jobs.values()].find((j) => j.campaignId === "later")).toMatchObject({ status: "queued", reason: expect.stringContaining("Outside the sending hours") });
  });
  it("a live audience reads whoever is on the list at run time", async () => {
    const { MemoryStore } = await import("@/lib/comm/store");
    const { planRun } = await import("@/lib/comm/outbox");
    const s = new MemoryStore();
    const q = buildQuick({ scope: "tracker", channel: "whatsapp", mode: "now", name: "", body: "Halo {supplier}", recipients: [], source: "imds" }, "u", NOW);
    const rev = { ...q.revision, id: "r", templateId: "t" } as TemplateRevision, c = { ...q.campaign, id: "c", templateId: "t", revisionId: "r" };
    c.approval = approve(c, rev, "u", NOW.toISOString(), { providerCheck: false });
    s.revisions.set("r", rev); s.campaigns.set("c", c);
    for (const [id, phone] of [["imds:A", "6281200000011"], ["imds:B", "6281200000012"]]) { s.people.set(id, { id, name: id, phone, attributes: { supplier: id } }); s.sources.set(id, "imds"); }
    s.people.set("x", { id: "x", name: "x", phone: "6281200000013", attributes: { supplier: "x" } }); s.sources.set("x", "imds-closed");
    expect((await planRun(s, "c", NOW.toISOString(), NOW)).queued).toBe(2);
  });
  it("judgement list: one contact per supplier with all its open records; Directory phone; PIC e-mail", async () => {
    const { judgementContacts } = await import("@/lib/comm/judgement-sync");
    const c = judgementContacts([{ id: "1", supplier_code: "S100", delivery_part_no: "P-1", error_type_label: "Mass" }, { id: "2", supplier_code: "S100", delivery_part_no: "P-2", error_type_label: "Substance" }, { id: "3", supplier_code: "S200", delivery_part_no: "P-3", error_type_label: "Mass" }],
      [{ supplier_code: "S100", supplier_name: "PT Seals", contact_name: "Rina", email: "rina@x.example.invalid" }], { entries: { s100: { name: "PT Seals", code: "S100", f: { pic1_name: "Rina", pic1_phone: "0812 0000 0101" } } } });
    expect(c).toHaveLength(2);
    expect(c[0]).toMatchObject({ id: "judgement:S100", email: "rina@x.example.invalid", phone: "6281200000101", attributes: { supplier: "PT Seals", count: "2", partNo: "P-1, P-2", errorType: "Mass, Substance" } });
    expect(c[1]).toMatchObject({ email: null, attributes: { supplier: "S200" } });
  });
  it("relay settings: sanitised, hours check in WIB, risk wording", async () => {
    const { sanitizeRelaySettings, inSendingHours, riskOf } = await import("@/lib/comm/relay-settings");
    const s = sanitizeRelaySettings({ dailyCap: 5000, minGapSec: 1, maxGapSec: 2, hours: { from: "08:00", to: "17:00" } });
    expect(s).toEqual({ dailyCap: 60, minGapSec: 5, maxGapSec: 5, hours: { from: "08:00", to: "17:00" } }); // at most 60 a day
    expect(inSendingHours(s, new Date("2026-11-30T18:00:00Z"))).toBe(false); // 01:00 WIB
    expect(inSendingHours({ ...s, hours: null }, new Date("2026-11-30T18:00:00Z"))).toBe(true);
    expect(riskOf(s).level).toBe("high");
    expect(riskOf(sanitizeRelaySettings({})).level).toBe("ok");
  });
});

describe("relay installers keep the bot running", () => {
  it("Windows: restart loop, exit 3 stops, old window closed first; Unix: run.sh loop at boot", async () => {
    const { windowsInstaller, unixInstaller } = await import("@/lib/comm/relay-installer");
    const w = windowsInstaller("https://app.example.invalid", "t".repeat(40));
    expect(w).toContain("':loop'"); expect(w).toContain("'if errorlevel 3 if not errorlevel 4 goto end'"); expect(w).toContain("MainWindowTitle -like 'IMDS WA Relay*'");
    expect(w.indexOf("Stop-Relay\r\n$lnk")).toBeGreaterThan(w.indexOf("npm.cmd"));
    const u = unixInstaller("https://app.example.invalid", "t".repeat(40));
    expect(u).toContain("while true; do node index.mjs"); expect(u).toContain("@reboot $DIR/run.sh");
  });
});

describe("check before sending (precheck)", async () => {
  const { precheck, applyFix, suggest, distance } = await import("@/lib/outreach/precheck");
  const base = { scope: "custom" as const, channel: "whatsapp" as const, subject: "", recipients: [{ name: "Rina", address: "6281234567890" }] };
  it("passes a clean message", () => {
    const r = precheck({ ...base, body: "Hello {name}, thanks." });
    expect(r.blocking).toBe(false); expect(r.issues[0].code).toBe("OK");
  });
  it("suggests the right field for a typo and the fix applies", () => {
    expect(distance("nmae", "name")).toBe(1); expect(suggest("partno", ["partNo", "name"])).toBe("partNo"); expect(suggest("Name", ["name"])).toBe("name");
    const r = precheck({ ...base, body: "Hello {nmae}" });
    const x = r.issues.find((i) => i.code === "UNKNOWN_FIELD")!;
    expect(r.blocking).toBe(true); expect(x.text).toContain("Did you mean {name}?");
    expect(applyFix("Hello {nmae}", x.fix!)).toBe("Hello {name}");
  });
  it("treats a field with no close match as the person's own field, to be filled in", () => {
    const r = precheck({ ...base, body: "Hi {zzzzzzzz}" });
    expect(r.issues.some((i) => i.code === "UNKNOWN_FIELD")).toBe(false);
    expect(r.issues.find((i) => i.code === "NO_VALUE")?.text).toContain("Fill in the fields"); expect(r.used).toContain("zzzzzzzz");
    expect(precheck({ ...base, body: "Hi {zzzzzzzz}", recipients: [{ name: "Rina", address: "6281234567890", values: { zzzzzzzz: "x" } }] }).blocking).toBe(false);
  });
  it("fixes double braces, spaces and an unclosed brace without touching a correct one", () => {
    const body = "Hi {{name}}, { name } and {name\nok {name}";
    const r = precheck({ ...base, body });
    const codes = r.issues.map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(["DOUBLE_BRACES", "SPACES", "UNCLOSED"]));
    let t = body; for (const i of r.issues) if (i.fix) t = applyFix(t, i.fix);
    expect(t).toBe("Hi {name}, {name} and {name}\nok {name}");
    expect(precheck({ ...base, body: t }).blocking).toBe(false);
  });
  it("warns (not blocks) for recipients without a value, and lists them", () => {
    const r = precheck({ ...base, scope: "tracker", body: "Parts: {partNo}", recipients: [{ name: "A", address: "6281111111111", values: { partNo: "X1" } }, { name: "B", address: "6282222222222" }] });
    expect(r.blocking).toBe(false); expect(r.missing).toEqual([{ key: "partNo", names: ["B"] }]);
  });
  it("flags landlines, unreadable lines, empty text, missing subject and over-long WhatsApp", () => {
    const r = precheck({ ...base, body: "", recipients: [{ name: "Office", address: "62215550123" }], badLines: ["abc"] });
    expect(r.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["EMPTY", "LANDLINE", "BAD_ADDRESS"]));
    expect(precheck({ ...base, channel: "email", body: "x", recipients: [] }).issues.map((i) => i.code)).toEqual(expect.arrayContaining(["NO_SUBJECT", "NO_RECIPIENTS"]));
    expect(precheck({ ...base, body: "x".repeat(4001) }).issues.some((i) => i.code === "TOO_LONG")).toBe(true);
  });
});

describe("quick send: send with the field left blank", () => {
  const now = new Date("2026-12-01T03:00:00Z");
  it("marks the variables optional and defaults them to empty", () => {
    const q = buildQuick({ scope: "custom", channel: "whatsapp", mode: "now", name: "B", body: "Hi {name} {partNo}", recipients: [{ name: "Rina", address: "081234567890" }], blankMissing: true }, "u1", now);
    const rev = q.revision as TemplateRevision;
    expect(rev.variables.every((v) => !v.required)).toBe(true);
    expect(q.campaign.values).toMatchObject({ partNo: "" });
  });
  it("keeps them required by default", () => {
    const q = buildQuick({ scope: "custom", channel: "whatsapp", mode: "now", name: "B", body: "Hi {partNo}", recipients: [{ name: "Rina", address: "081234567890" }] }, "u1", now);
    expect((q.revision as TemplateRevision).variables.some((v) => v.required)).toBe(true);
  });
});

describe("fill in the fields, template hints, no STOP line", async () => {
  const { precheck, withFills, bakeFills, fallbackValues } = await import("@/lib/outreach/precheck");
  const { valuesFor } = await import("@/lib/comm/render");
  const { relayText } = await import("@/lib/comm/relay");
  it("blocks a template hint left in the text", () => {
    const r = precheck({ scope: "custom", channel: "whatsapp", subject: "", body: "Selamat siang {name},\n\n[Tulis pesan Anda di sini]", recipients: [{ name: "A", address: "6281234567890" }] });
    expect(r.blocking).toBe(true); expect(r.issues.find((i) => i.code === "HINT_LEFT")?.text).toContain("[Tulis pesan Anda di sini]");
  });
  it("fallback fills only the gaps; same-for-everyone overrides and is baked into the text", () => {
    const list = [{ name: "A", address: "1", values: { deadline: "1 Dec" } }, { name: "B", address: "2" }];
    expect(withFills(list, { deadline: { text: "5 Dec", all: false } }).map((r) => r.values?.deadline)).toEqual(["1 Dec", "5 Dec"]);
    expect(withFills(list, { deadline: { text: "5 Dec", all: true } }).map((r) => r.values?.deadline)).toEqual(["5 Dec", "5 Dec"]);
    expect(bakeFills("Due {deadline}, {name}", { deadline: { text: "5 Dec", all: true }, name: { text: "X", all: true } })).toBe("Due 5 Dec, {name}");
    expect(fallbackValues({ deadline: { text: "5 Dec", all: false }, venue: { text: "Hall", all: true }, blank: { text: " ", all: false } })).toEqual({ deadline: "5 Dec" });
    const r = precheck({ scope: "custom", channel: "whatsapp", subject: "", body: "Due {deadline}", recipients: withFills(list, { deadline: { text: "5 Dec", all: false } }) });
    expect(r.missing).toEqual([]); expect(r.used).toEqual(["deadline"]);
  });
  it("an empty database value does not hide the campaign fallback", () => {
    const v = valuesFor({ id: "c", name: "B", email: null, phone: "62", attributes: { deadline: "" } } as never, { deadline: "5 Dec" });
    expect(v.deadline).toBe("5 Dec");
  });
  it("quick send keeps only plain field defaults", () => {
    const q = buildQuick({ scope: "custom", channel: "whatsapp", mode: "now", name: "B", body: "Due {deadline}", recipients: [{ name: "Rina", address: "081234567890" }], defaults: { deadline: "5 Dec", __urgent: "1", "bad key": "x" } }, "u1", new Date("2026-12-01T03:00:00Z"));
    expect(q.campaign.values).toEqual({ deadline: "5 Dec" });
  });
  it("relay messages carry no STOP line", () => { expect(relayText("Halo", undefined, false)).toBe("Halo"); });
});

describe("test send with a Custom {message}", async () => {
  const { precheck } = await import("@/lib/outreach/precheck");
  it("blocks until {message} is typed, even with no recipients (test only)", () => {
    const r = precheck({ scope: "custom", channel: "whatsapp", subject: "", body: "Selamat siang {name},\n\n{message}", recipients: [] });
    expect(r.blocking).toBe(true); expect(r.issues.find((i) => i.code === "NO_VALUE")?.text).toContain("{message}");
    expect(precheck({ scope: "custom", channel: "whatsapp", subject: "", body: "Selamat siang {name},\n\nHalo", recipients: [] }).blocking).toBe(false);
  });
  it("a test never skips for a missing field: it is left blank", () => {
    const q = buildQuick({ scope: "tracker", channel: "whatsapp", mode: "test", name: "T", body: "Parts {partlist}", recipients: [], testTo: "081234567890" } as never, "u1", new Date("2026-12-01T03:00:00Z"));
    expect((q.revision as TemplateRevision).variables.every((v) => !v.required)).toBe(true);
  });
});
