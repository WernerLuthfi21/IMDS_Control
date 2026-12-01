// Tracker PDF settings shared by the whole team (stored in followup_config.pdfSettings): which models are in the PDF
// (and on the dashboard), their labels and colours, and what the progress % counts. The Tracker page keeps a browser
// copy and syncs it both ways; the server uses the same settings when it draws a PDF for an automatic e-mail.
export type ModelPref = { pdf?: boolean; dash?: boolean; label?: string; color?: string };
export type PdfSettings = {
  models: Record<string, ModelPref>;
  /** true: progress % = (Accepted + TMMIN Working) / all parts; false: Accepted / all parts. */
  working: boolean;
  /** Reports → PDF options: priority sort, how many suppliers, model order. */
  opts: { supplierSort?: string; limit?: string; modelSort?: string };
  at: string;
  by: string;
};
export const EMPTY_PDF_SETTINGS: PdfSettings = { models: {}, working: false, opts: {}, at: "", by: "" };

export function cleanModelPrefs(v: unknown): Record<string, ModelPref> {
  const out: Record<string, ModelPref> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, raw] of Object.entries(v as Record<string, unknown>).slice(0, 80)) {
    if (!k || k.length > 40 || !raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>, p: ModelPref = {};
    if (typeof o.pdf === "boolean") p.pdf = o.pdf;
    if (typeof o.dash === "boolean") p.dash = o.dash;
    if (typeof o.label === "string" && o.label.trim()) p.label = o.label.trim().slice(0, 40);
    if (typeof o.color === "string" && /^#[\da-f]{6}$/i.test(o.color)) p.color = o.color;
    if (Object.keys(p).length) out[k] = p;
  }
  return out;
}

export function sanitizePdfSettings(v: unknown): PdfSettings {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const op = (o.opts && typeof o.opts === "object" ? o.opts : {}) as Record<string, unknown>, opts: PdfSettings["opts"] = {};
  if (["outstanding", "pastdue", "nodate", "progress", "deadline", "name"].includes(String(op.supplierSort))) opts.supplierSort = String(op.supplierSort);
  if (["10", "25", "50", "all"].includes(String(op.limit))) opts.limit = String(op.limit);
  if (["name", "outstanding", "progress"].includes(String(op.modelSort))) opts.modelSort = String(op.modelSort);
  return { models: cleanModelPrefs(o.models), working: o.working === true, opts, at: typeof o.at === "string" ? o.at.slice(0, 40) : "", by: typeof o.by === "string" ? o.by.slice(0, 120) : "" };
}

/** Progress % of counts, with the team's rule. */
export const progressOf = (c: { complete: number; process?: number; total: number }, working: boolean) =>
  c.total ? Math.round(((c.complete + (working ? c.process || 0 : 0)) / c.total) * 100) : 0;
