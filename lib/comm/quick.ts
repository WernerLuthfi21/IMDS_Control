// Quick send (Follow-up & Campaigns → Email / WhatsApp → Automate): one click turns a message + recipients into an
// approved, active campaign on the existing outbox (idempotent jobs, fenced hand-off, opt-out re-checked before
// each send). Owner decision 2026-11-29: no recorded consent, and the person who clicks is the approver.
import type { Campaign, Channel, Contact, Content, Limits, Schedule, TemplateRevision, VariableDef, FileRef } from "./types";

export type Scope = "tracker" | "judgement" | "custom";
export type QuickRecipient = { name: string; address: string; values?: Record<string, string> };
export type QuickInput = {
  scope: Scope; channel: Channel; name: string; subject?: string; body: string;
  recipients: QuickRecipient[]; files?: FileRef[];
  mode: "test" | "now" | "schedule"; testTo?: string; schedule?: Schedule;
  /** Live list from the database, refreshed before every run (recipients are then only used for the preview / test). */
  source?: "imds" | "judgement";
  /** Send right away, even outside the WhatsApp sender's hours. */ urgent?: boolean;
  /** Safety: max per day for this send, skip anyone messaged in the last N days, sending hours (null = any time). */
  safety?: { dailyCap?: number; cooldownDays?: number; hours?: { from: string; to: string } | null };
  /** E-mail: the allow-listed mailbox that sends (FOLLOWUP_SENDERS); empty = the flow's own account. */ sender?: string;
  /** A recipient without a value for a {field}: false (default) = skip that recipient; true = send with the field blank. */
  blankMissing?: boolean;
  /** Fallback text per {field} for recipients without a value (live lists: applied at every run). */
  defaults?: Record<string, string>;
};

const EMAIL = /^[^\s@;,<>]+@[^\s@;,<>]+\.[^\s@;,<>]+$/;
/** 0812… / +62 812… / 62812… → 62812…; anything else → "". */
export function normalizePhone(v: string): string {
  const d = String(v || "").replace(/[^\d+]/g, "").replace(/^\+/, "");
  // "0812…" → 62812…; "620812…" → 62812…; "812…" without + (Excel dropped the 0) → 62812…. "+81…" stays foreign.
  let n = d.startsWith("0") ? "62" + d.slice(1) : d.startsWith("620") ? "62" + d.slice(3) : d;
  if (!/^\s*\+/.test(String(v || "")) && /^8[1-9]\d{7,10}$/.test(n)) n = "62" + n;
  return /^[1-9]\d{7,14}$/.test(n) ? n : "";
}
export const normalizeAddress = (channel: Channel, v: string) => channel === "email" ? (EMAIL.test(String(v).trim()) ? String(v).trim().toLowerCase() : "") : normalizePhone(v);

/** "Name <a@b.c>", "Name, 0812…", or just the address — one per line (or ; separated) → recipients. */
export function parseRecipients(channel: Channel, text: string): { ok: QuickRecipient[]; bad: string[] } {
  const ok: QuickRecipient[] = [], bad: string[] = [], seen = new Set<string>();
  for (const raw of String(text || "").split(/[\n;]+/).map((s) => s.trim()).filter(Boolean)) {
    const angle = raw.match(/^(.*)<([^>]+)>\s*$/);
    let name = "", addr = raw;
    if (angle) { name = angle[1].replace(/[,"]/g, "").trim(); addr = angle[2]; }
    else { const parts = raw.split(/\s*[,\t]\s*/); if (parts.length > 1) { addr = parts.pop()!; name = parts.join(" "); } }
    const a = normalizeAddress(channel, addr);
    if (!a) { bad.push(raw); continue; }
    if (seen.has(a)) continue; seen.add(a);
    ok.push({ name: name || (channel === "email" ? a.split("@")[0] : "+" + a), address: a });
  }
  return { ok, bad };
}

export const purposeOf = (scope: Scope, channel: Channel) => `outreach-${scope}-${channel}`;
export const contactId = (scope: Scope, channel: Channel, address: string) => `${scope}:${channel}:${address}`.slice(0, 120);
const keysIn = (t: string) => [...new Set([...String(t).matchAll(/\{([a-z0-9_]+)\}/gi)].map((m) => m[1]))];

/** {key} text → content. WhatsApp keeps the relay / provider shape ({{1}}… with a params list). */
export function contentOf(channel: Channel, subject: string, body: string): { content: Content; variables: VariableDef[] } {
  const builtIn = new Set(["name", "email", "phone"]);
  const keys = keysIn(subject + "\n" + body);
  const variables = keys.filter((k) => !builtIn.has(k)).map((k) => ({ key: k, label: k, required: true, sample: "" }));
  if (channel === "email") return { content: { channel: "email", subject: subject.trim() || "(no subject)", body, format: "text" }, variables };
  const params: string[] = [];
  const wa = body.replace(/\{([a-z0-9_]+)\}/gi, (_m, k: string) => { if (!params.includes(k)) params.push(k); return `{{${params.indexOf(k) + 1}}}`; });
  return { content: { channel: "whatsapp", body: wa, params }, variables };
}

export const QUICK_LIMITS: Limits = { tz: "Asia/Jakarta", quiet: null, skipDates: [], dailyCap: 500, perContactPerDay: 5, cooldownHours: 0, maxBatch: 500, costCapUsd: 0, unitCostUsd: 0 };

/** Everything to insert for one quick send. Throws a plain-language error when the input cannot be sent. */
export function buildQuick(i: QuickInput, me: string, now: Date) {
  if (!String(i.body || "").trim()) throw new Error("Write the message first.");
  if (i.channel === "email" && !String(i.subject || "").trim()) throw new Error("Add a subject for the e-mail.");
  const live = i.source && i.mode !== "test";
  const people = live ? [] : i.mode === "test"
    ? (() => { const to = normalizeAddress(i.channel, i.testTo || ""); if (!to) throw new Error(i.channel === "email" ? "Your e-mail address is needed for the test." : "Type your own WhatsApp number for the test (e.g. 0812…)."); const s = i.recipients[0]; return [{ name: s?.name || "Test", address: to, values: s?.values || {} }]; })()
    : i.recipients.map((r) => ({ ...r, address: normalizeAddress(i.channel, r.address) })).filter((r) => r.address);
  if (!people.length && !live) throw new Error(i.channel === "email" ? "Add at least one valid e-mail address." : "Add at least one valid WhatsApp number.");
  if (people.length > 500) throw new Error("At most 500 recipients per send.");
  const contacts: (Contact & { source: string })[] = people.map((p) => ({ id: i.mode === "test" ? contactId("custom", i.channel, "test-" + p.address) : contactId(i.scope, i.channel, p.address), name: String(p.name || p.address).slice(0, 120),
    email: i.channel === "email" ? p.address : undefined, phone: i.channel === "whatsapp" ? p.address : undefined, attributes: Object.fromEntries(Object.entries(p.values || {}).map(([k, v]) => [k, String(v)])), source: "outreach-" + i.scope }));
  const built = contentOf(i.channel, i.subject || "", i.body), content = built.content;
  // A test is a preview to yourself: a field nobody has is left blank instead of skipping the test.
  const blank = i.blankMissing || i.mode === "test";
  const variables = blank ? built.variables.map((v) => ({ ...v, required: false })) : built.variables;
  const blanks: Record<string, string> = blank ? Object.fromEntries(built.variables.map((v) => [v.key, ""])) : {};
  const purpose = purposeOf(i.scope, i.channel), at = now.toISOString();
  const schedule: Schedule = i.mode === "schedule" ? (i.schedule || (() => { throw new Error("Pick when to send."); })()) : { kind: "once", at };
  if (schedule.kind === "once" && i.mode === "schedule" && !(Date.parse(schedule.at) > now.getTime() - 60_000)) throw new Error("The scheduled time is in the past.");
  if (schedule.kind === "recurring") {
    const r = schedule.rrule;
    if (!(r.hour >= 0 && r.hour <= 23 && r.minute >= 0 && r.minute <= 59)) throw new Error("Pick a time of day.");
    if (r.freq !== "daily" && !r.monthDay && !(r.byDay || []).length) throw new Error("Pick at least one day.");
  }
  const sf = i.safety || {}, cap = Math.round(Number(sf.dailyCap) || QUICK_LIMITS.dailyCap);
  if (cap < 1 || cap > 2000) throw new Error("The daily limit must be between 1 and 2,000.");
  const hours = sf.hours === undefined ? null : sf.hours;
  const limits: Limits = { ...QUICK_LIMITS, dailyCap: cap, maxBatch: Math.max(cap, 1), cooldownHours: Math.max(0, Math.min(60, Number(sf.cooldownDays) || 0)) * 24,
    // Sending hours 08:00–17:00 = quiet 17:00–08:00 (messages wait, nothing is dropped).
    quiet: hours && /^\d\d:\d\d$/.test(hours.from) && /^\d\d:\d\d$/.test(hours.to) && hours.from !== hours.to ? { from: hours.to, to: hours.from } : null };
  const label = (i.mode === "test" ? "Test · " : "") + (String(i.name || "").trim() || (i.channel === "email" ? "E-mail" : "WhatsApp") + " " + at.slice(0, 16).replace("T", " "));
  const revision: Omit<TemplateRevision, "id" | "templateId"> = { rev: 1, language: "en", content, variables, status: "approved", createdBy: me, createdAt: at, approvedBy: me, approvedAt: at };
  const urgent = i.mode === "test" || (i.mode === "now" && i.urgent);
  const campaign: Omit<Campaign, "id" | "templateId" | "revisionId"> = { name: label.slice(0, 120), purpose, channel: i.channel, language: "en", sender: String(i.sender || "").slice(0, 120),
    audience: live ? { contactIds: [], source: i.source } : { contactIds: contacts.map((c) => c.id) },
    sharedFiles: i.files || [], personalFiles: {}, schedule, limits: i.mode === "test" ? { ...limits, quiet: null, cooldownHours: 0 } : urgent ? { ...limits, quiet: null } : limits, values: { ...blanks, ...cleanDefaults(i.defaults), ...(urgent ? { __urgent: "1" } : {}) }, status: "active", createdBy: me };
  return { contacts, purpose, templateName: label.slice(0, 120), revision, campaign };
}

/** Only plain {field} keys and short text; internal keys (__urgent) cannot be set this way. */
function cleanDefaults(d: Record<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(d || {}).filter(([k, v]) => /^[a-z][a-z0-9_]{0,39}$/i.test(k) && typeof v === "string").slice(0, 30).map(([k, v]) => [k, v.slice(0, 2000)]));
}
