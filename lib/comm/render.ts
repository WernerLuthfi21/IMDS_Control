import type { Contact, Content, VariableDef } from "./types";

export type Problem = { contactId: string; field: string; message: string };
export type Rendered = { subject?: string; body: string; params?: string[]; footer?: string };

/** Values available for a contact: its attributes plus name / email / phone, then campaign-level values. */
export function valuesFor(contact: Contact, campaignValues: Record<string, string> = {}): Record<string, string> {
  // An empty attribute does not hide the campaign's fallback value ("Fill in the fields").
  const own = Object.fromEntries(Object.entries(contact.attributes || {}).filter(([, v]) => String(v ?? "").trim() !== ""));
  return { ...campaignValues, ...own, name: contact.name, email: contact.email || "", phone: contact.phone || "" };
}

const fillBraces = (t: string, v: Record<string, string>) => t.replace(/\{([a-z0-9_]+)\}/gi, (m, k: string) => (k in v ? v[k] : m));

/** Required variables that are empty for this contact, by field — queuing stops on any of these. */
export function missingVariables(vars: VariableDef[], values: Record<string, string>, contactId: string): Problem[] {
  return vars.filter((d) => d.required && !String(values[d.key] ?? "").trim()).map((d) => ({ contactId, field: d.key, message: `“${d.label}” is empty for this recipient.` }));
}

/** Placeholders used in the text that are not defined as variables (typos) — shown in the editor before approval. */
export function undefinedPlaceholders(content: Content, vars: VariableDef[]): string[] {
  const keys = new Set(vars.map((v) => v.key).concat(["name", "email", "phone"]));
  const text = content.channel === "email" ? content.subject + "\n" + content.body + "\n" + (content.footer || "") : content.body + "\n" + (content.header?.text || "");
  const used = [...text.matchAll(/\{([a-z0-9_]+)\}/gi)].map((m) => m[1]);
  const wa = content.channel === "whatsapp" ? content.params.filter((p) => !keys.has(p)) : [];
  return [...new Set([...used.filter((k) => !keys.has(k)), ...wa])];
}

/** The final text exactly as it will be sent. WhatsApp: {{n}} positions are filled from `params` (the provider gets
 *  the parameter list; the preview shows the result). */
export function render(content: Content, values: Record<string, string>): Rendered {
  if (content.channel === "email") return { subject: fillBraces(content.subject, values), body: fillBraces(content.body, values), footer: content.footer ? fillBraces(content.footer, values) : undefined };
  const params = content.params.map((k) => values[k] ?? "");
  const body = content.body.replace(/\{\{(\d+)\}\}/g, (m, n: string) => params[Number(n) - 1] ?? m);
  return { body, params, footer: content.footer };
}

/** WhatsApp placeholders must be {{1}}…{{n}} in order, matching `params`. */
export function waPlaceholderProblems(content: Content): string[] {
  if (content.channel !== "whatsapp") return [];
  const nums = [...content.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  const max = nums.length ? Math.max(...nums) : 0, out: string[] = [];
  if (max !== content.params.length) out.push(`The body uses ${max} parameter(s) but ${content.params.length} are mapped.`);
  for (let i = 1; i <= max; i++) if (!nums.includes(i)) out.push(`{{${i}}} is missing; WhatsApp needs them in order.`);
  if (content.body.length > 1024) out.push("The WhatsApp body is longer than 1,024 characters.");
  if ((content.footer || "").length > 60) out.push("The WhatsApp footer is longer than 60 characters.");
  if ((content.buttons || []).length > 10) out.push("At most 10 buttons.");
  return out;
}
