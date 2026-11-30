// "Check before sending": catches the mistakes people make before anything leaves — a misspelt {field}, braces that do
// not close, values a recipient does not have, numbers that cannot be WhatsApp, an empty message. Pure, unit-tested.
import type { Channel, Scope } from "./templates";
import { PLACEHOLDERS } from "./templates";

export type Issue = { level: "error" | "warn" | "ok"; code: string; text: string; fix?: { from: string; to: string } };
export type Recipient = { name: string; address: string; values?: Record<string, string> };
export type Precheck = { issues: Issue[]; missing: { key: string; names: string[] }[]; blocking: boolean; used: string[] };

const BUILT_IN = ["name", "email", "phone"];
/** Edit distance with swapped neighbours counting as one edit ("nmae" → "name"); small strings only. */
export function distance(a: string, b: string): number {
  const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  const A = a.toLowerCase(), B = b.toLowerCase();
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && A[i - 1] === B[j - 2] && A[i - 2] === B[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[m][n];
}
export function suggest(key: string, known: string[]): string | null {
  const exact = known.find((k) => k.toLowerCase() === key.toLowerCase());
  if (exact) return exact;
  const best = known.map((k) => ({ k, d: distance(key, k) })).sort((a, b) => a.d - b.d)[0];
  return best && best.d <= Math.max(1, Math.ceil(best.k.length / 3)) ? best.k : null;
}

export function precheck(i: { scope: Scope; channel: Channel; subject: string; body: string; recipients: Recipient[]; badLines?: string[] }): Precheck {
  const issues: Issue[] = [], text = (i.channel === "email" ? i.subject + "\n" : "") + i.body;
  const fromValues = new Set(i.recipients.flatMap((r) => Object.keys(r.values || {})));
  const known = [...new Set([...BUILT_IN, ...PLACEHOLDERS[i.scope].map((p) => p.key), ...fromValues])];
  if (!i.body.trim()) issues.push({ level: "error", code: "EMPTY", text: "The message is empty." });
  // Template hints left in the text, e.g. "[Tulis pesan Anda di sini]" / "[Write your message here]".
  for (const m of new Set(text.match(/\[(?:tulis|isi|ketik|write|type|your|add|insert)[^\]\n]{0,80}\]/gi) || [])) issues.push({ level: "error", code: "HINT_LEFT", text: `Replace “${m}” with your own text.` });
  if (i.channel === "email" && !i.subject.trim()) issues.push({ level: "error", code: "NO_SUBJECT", text: "The e-mail has no subject." });
  // {{name}} (double), "{name" without "}" and "name}" without "{".
  for (const m of text.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi)) issues.push({ level: "error", code: "DOUBLE_BRACES", text: `“${m[0]}” has double braces.`, fix: { from: m[0], to: "{" + m[1] + "}" } });
  const single = text.replace(/\{\{\s*[a-z0-9_]+\s*\}\}/gi, "");
  for (const m of single.matchAll(/\{([^{}\n]*)(\n|$|\{)/g)) if (m[1].trim().length < 30) {
    // The fix keeps the character that ended it (newline / next brace) so a correct "{name}" elsewhere is untouched.
    const k = m[1].trim(), end = m[2], fixable = /^[a-z0-9_]+$/i.test(k) && (end || !single.includes("{" + k + "}"));
    issues.push({ level: "error", code: "UNCLOSED", text: `“{${m[1]}” is missing its closing “}”.`, fix: fixable ? { from: "{" + m[1] + end, to: "{" + k + "}" + end } : undefined });
  }
  for (const m of single.matchAll(/\{\s+([a-z0-9_]+)\s*\}|\{([a-z0-9_]+)\s+\}/gi)) issues.push({ level: "error", code: "SPACES", text: `“${m[0]}” has spaces inside the braces.`, fix: { from: m[0], to: "{" + (m[1] || m[2]) + "}" } });
  const used = [...new Set([...single.matchAll(/\{([a-z0-9_]+)\}/gi)].map((m) => m[1]))];
  // A {field} close to a known one is a typo (fix offered); anything else is the person's own field, filled in
  // "Fill in the fields" (e.g. {deadline}, {venue}).
  const own: string[] = [];
  for (const k of used) if (!known.includes(k)) {
    const s = suggest(k, known);
    if (s) issues.push({ level: "error", code: "UNKNOWN_FIELD", text: `{${k}} is not a field. Did you mean {${s}}?`, fix: { from: "{" + k + "}", to: "{" + s + "}" } });
    else own.push(k);
  }
  const fields = used.filter((k) => known.includes(k) || own.includes(k));
  // Values a recipient does not have (those recipients are skipped unless "send with the field blank" is chosen).
  const missing = fields.filter((k) => !BUILT_IN.includes(k)).map((key) => ({ key, names: i.recipients.filter((r) => !String(r.values?.[key] ?? "").trim()).map((r) => r.name) })).filter((x) => x.names.length);
  // Fields only the person can fill (their own, or Custom's {message}/{event}…): needed even for a test with no recipients.
  const mustType = (k: string) => own.includes(k) || (i.scope === "custom" && k !== "supplier");
  if (!i.recipients.length) for (const k of fields) if (!BUILT_IN.includes(k) && mustType(k)) issues.push({ level: "error", code: "NO_VALUE", text: `Type the text for {${k}} in “Fill in the fields” below the message.` });
  for (const m of missing) {
    const all = i.recipients.length > 0 && m.names.length === i.recipients.length;
    // Own fields, and Custom fields the database never fills ({message}, {event}…), need text before sending.
    if (mustType(m.key) && all) issues.push({ level: "error", code: "NO_VALUE", text: `Type the text for {${m.key}} in “Fill in the fields” below the message.` });
    else issues.push({ level: "warn", code: "MISSING_VALUE", text: `${m.names.length} recipient(s) have no {${m.key}}: ${m.names.slice(0, 4).join(", ")}${m.names.length > 4 ? "…" : ""}.` });
  }
  if (i.badLines?.length) issues.push({ level: "warn", code: "BAD_ADDRESS", text: `Not understood, will not be sent: ${i.badLines.slice(0, 4).join(", ")}${i.badLines.length > 4 ? "…" : ""}.` });
  if (i.channel === "whatsapp") {
    const land = i.recipients.filter((r) => /^62(2|3|4|5|6|7|9)\d/.test(r.address) && !/^628/.test(r.address));
    if (land.length) issues.push({ level: "warn", code: "LANDLINE", text: `${land.length} number(s) look like landlines and may have no WhatsApp: ${land.slice(0, 3).map((r) => r.name).join(", ")}. The sender checks every number first; numbers without WhatsApp are reported, not sent.` });
    if (i.body.length > 4000) issues.push({ level: "error", code: "TOO_LONG", text: `The message is ${i.body.length} characters; WhatsApp allows about 4,000.` });
  }
  if (!i.recipients.length) issues.push({ level: "warn", code: "NO_RECIPIENTS", text: "No recipient yet (a test still works)." });
  if (!issues.some((x) => x.level !== "ok")) issues.push({ level: "ok", code: "OK", text: `Looks good: ${used.length ? "every {field} is known and filled" : "no {fields} to fill"}${i.recipients.length ? `, ${i.recipients.length} recipient(s)` : ""}.` });
  return { issues, missing, blocking: issues.some((x) => x.level === "error"), used: fields };
}

/** Applies one suggested fix everywhere in the text. */
export const applyFix = (text: string, fix: { from: string; to: string }) => text.split(fix.from).join(fix.to);

/** What the person typed for a {field}: a fallback for recipients without a value, or the same text for everyone. */
export type FieldFill = Record<string, { text: string; all: boolean }>;
const BUILT = new Set(BUILT_IN);
/** Recipients with the typed values applied (database value first unless "same for everyone"). */
export function withFills<T extends Recipient>(list: T[], fills: FieldFill): T[] {
  const keys = Object.entries(fills).filter(([k, f]) => !BUILT.has(k) && f.text.trim());
  if (!keys.length) return list;
  return list.map((r) => { const v = { ...(r.values || {}) }; for (const [k, f] of keys) if (f.all || !String(v[k] ?? "").trim()) v[k] = f.text; return { ...r, values: v }; });
}
/** "Same for everyone" fields are written straight into the text, so a live list gets them too. */
export function bakeFills(text: string, fills: FieldFill): string {
  return text.replace(/\{([a-z0-9_]+)\}/gi, (m, k: string) => (fills[k]?.all && fills[k].text.trim() && !BUILT.has(k) ? fills[k].text : m));
}
/** Fallbacks for recipients without a value (sent as campaign defaults for live lists). */
export const fallbackValues = (fills: FieldFill) => Object.fromEntries(Object.entries(fills).filter(([k, f]) => !f.all && f.text.trim() && !BUILT.has(k)).map(([k, f]) => [k, f.text]));
