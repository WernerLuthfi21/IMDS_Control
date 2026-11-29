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
