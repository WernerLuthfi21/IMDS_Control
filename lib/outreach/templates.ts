// Message templates of Follow-up & Campaigns. One shape for every scope and channel; only the defaults differ.
// Placeholders are {key}. Stored in imds_tracker_settings key "outreach_templates" (Tracker e-mail templates keep
// living in followup_config so the Tracker automations and composer use them unchanged).
export type Scope = "tracker" | "judgement" | "custom";
export type Channel = "email" | "whatsapp";
export type OutreachTemplate = { id: string; scope: Scope; channel: Channel; name: string; subject: string; body: string; builtIn?: boolean };
export type OutreachTemplates = { templates: OutreachTemplate[] };

/** What each scope can fill in automatically (shown as click-to-insert chips). */
export const PLACEHOLDERS: Record<Scope, { key: string; label: string; sample: string }[]> = {
  tracker: [
    { key: "name", label: "Contact name", sample: "Ibu Rina" }, { key: "supplier", label: "Supplier", sample: "PT Contoh Komponen" },
    { key: "count", label: "Open parts", sample: "4" }, { key: "partlist", label: "Part list", sample: "90910-AB123; 90910-AB124 (rejected)" },
    { key: "deadline", label: "Deadline", sample: "2026-12-15" },
  ],
  judgement: [
    { key: "name", label: "Contact name", sample: "Bapak Andi" }, { key: "supplier", label: "Supplier", sample: "PT Contoh Komponen" },
    { key: "supplierCode", label: "Supplier code", sample: "S1234" }, { key: "partNo", label: "Part no.", sample: "90910-AB123" },
    { key: "errorType", label: "Error type", sample: "Mass tolerance range" }, { key: "count", label: "Open records", sample: "3" },
    { key: "partlist", label: "Record list", sample: "1. 90910-AB123 — Mass tolerance range" },
  ],
  custom: [{ key: "name", label: "Recipient name", sample: "Ibu Rina" }, { key: "supplier", label: "Company", sample: "PT Contoh Komponen" },
    { key: "message", label: "Your message", sample: "Mohon update data IMDS minggu ini." }, { key: "event", label: "Event", sample: "IMDS training" },
    { key: "date", label: "Date", sample: "Kamis, 10 Desember 2026" }, { key: "place", label: "Place", sample: "TMMIN Sunter 2, R. Meeting 3" }],
};

const T = (scope: Scope, channel: Channel, id: string, name: string, subject: string, body: string): OutreachTemplate => ({ id: `${scope}-${channel}-${id}`, scope, channel, name, subject, body, builtIn: true });
export const DEFAULT_TEMPLATES: OutreachTemplate[] = [
  T("tracker", "whatsapp", "reminder", "IMDS submission reminder (ID)", "",
    "Selamat siang {name},\n\nMohon bantuan untuk submit IMDS {count} part {supplier} yang belum kami terima / ditolak:\n{partlist}\n\nTarget: {deadline}. Terima kasih.\n\nTMMIN Material Engineering"),
  T("tracker", "whatsapp", "reminder-en", "IMDS submission reminder (EN)", "",
    "Dear {name},\n\nKindly submit the IMDS for {count} part(s) of {supplier} that are not yet received or were rejected:\n{partlist}\n\nTarget: {deadline}. Thank you.\n\nTMMIN Material Engineering"),
  T("judgement", "email", "confirm", "IMDS confirmation required", "IMDS confirmation required · {partNo} · {errorType}",
    "Dear {supplier} team,\n\nDuring our IMDS check of part {partNo} (supplier code {supplierCode}) we found: {errorType}.\nKindly review the IMDS data and send your confirmation or a corrected submission.\n\nThank you for your support."),
  T("judgement", "whatsapp", "clarify", "IMDS clarification", "",
    "Dear {supplier}, please check our e-mail about the IMDS clarification for part {partNo} ({errorType}). Kindly reply with your confirmation. Thank you."),
  T("custom", "email", "general", "General message", "Information from TMMIN Material Engineering",
    "Dear {name},\n\n{message}\n\nBest regards,\nTMMIN - Material Engineering"),
  T("custom", "email", "invite", "Invitation", "Invitation: {event}",
    "Dear {name},\n\nWe would like to invite you to {event} on {date} at {place}.\nPlease confirm your attendance by replying to this e-mail.\n\nBest regards,\nTMMIN - Material Engineering"),
  T("custom", "whatsapp", "general", "General message", "", "Selamat siang {name},\n\n{message}\n\nTerima kasih.\nTMMIN Material Engineering"),
  T("custom", "whatsapp", "invite", "Invitation", "", "Dear {name}, you are invited to [event] on [date] at [place]. Please reply YES to confirm. Thank you."),
];

const s = (v: unknown, max: number) => String(v ?? "").slice(0, max);
/** Built-in templates are always there (edits are stored over them); user templates are kept as written. */
export function sanitizeTemplates(v: unknown): OutreachTemplates {
  const list = Array.isArray((v as OutreachTemplates | null)?.templates) ? (v as OutreachTemplates).templates : [];
  const mine = list.filter((t) => t && typeof t === "object").slice(0, 200).map((t) => ({
    id: s(t.id, 80) || "t-" + Math.random().toString(36).slice(2, 10), scope: (["tracker", "judgement", "custom"].includes(t.scope) ? t.scope : "custom") as Scope,
    channel: (t.channel === "whatsapp" ? "whatsapp" : "email") as Channel, name: s(t.name, 120) || "Untitled", subject: s(t.subject, 240), body: s(t.body, 8000) }));
  const byId = new Map(mine.map((t) => [t.id, t]));
  return { templates: [...DEFAULT_TEMPLATES.map((d) => (byId.has(d.id) ? { ...byId.get(d.id)!, builtIn: true } : d)), ...mine.filter((t) => !DEFAULT_TEMPLATES.some((d) => d.id === t.id))] };
}

export const fill = (text: string, values: Record<string, string>) => String(text || "").replace(/\{([a-z0-9_]+)\}/gi, (m, k: string) => (k in values && values[k] !== "" ? values[k] : m));
export const sampleValues = (scope: Scope) => Object.fromEntries(PLACEHOLDERS[scope].map((p) => [p.key, p.sample]));
