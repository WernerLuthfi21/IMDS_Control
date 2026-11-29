// WhatsApp blast log: the Tracker opens a prefilled chat in WhatsApp and a person presses Send there.
// The app never knows whether a WhatsApp message was delivered, so the log records only what a person did:
//   WA_OPENED = the chat was opened with the message filled in;  WA_SENT = the person confirmed they pressed Send.
// Stored in imds_tracker_followup_logs next to e-mail logs (status SENT), so the e-mail "recently sent" guard ignores it.
export const WA_STATUSES = ["WA_OPENED", "WA_SENT", "WA_SKIPPED"] as const;
export type WaStatus = (typeof WA_STATUSES)[number];
export type WaLogInput = { supplierName?: unknown; supplierCode?: unknown; recipient?: unknown; partCount?: unknown; message?: unknown; status?: unknown };
export type WaLogRow = { supplier_name: string; supplier_code: string | null; recipient_email: string; part_count: number; message_body: string; subject: string; status: WaStatus };

const txt = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : v == null ? "" : String(v).trim().slice(0, max));

/** Only a masked number is stored ("+62812•••890"); a full number is masked here before it is saved. */
export function maskRecipient(v: unknown): string {
  const s = txt(v, 120);
  const digits = s.replace(/\D/g, "");
  if (/•/.test(s)) return s.replace(/[^\d+•\s\-()A-Za-z.,'·]/g, "").slice(0, 120);
  if (digits.length >= 7) return "+" + digits.slice(0, 5) + "•••" + digits.slice(-3);
  return s.replace(/\d/g, "").slice(0, 120);
}

export function sanitizeWaLog(body: unknown): WaLogRow | string {
  const o = (body && typeof body === "object" ? body : {}) as WaLogInput;
  const status = txt(o.status, 20).toUpperCase() as WaStatus;
  if (!WA_STATUSES.includes(status)) return "Unknown WhatsApp log status.";
  const supplier = txt(o.supplierName, 200);
  if (!supplier) return "Supplier is required.";
  const count = Math.max(0, Math.min(100000, Math.floor(Number(o.partCount) || 0)));
  return {
    supplier_name: supplier, supplier_code: txt(o.supplierCode, 40) || null, recipient_email: "whatsapp:" + maskRecipient(o.recipient),
    part_count: count, message_body: txt(o.message, 4000), subject: "WhatsApp " + (status === "WA_SENT" ? "sent by hand" : status === "WA_OPENED" ? "chat opened" : "skipped"), status,
  };
}

/** Latest WhatsApp action per supplier (rows newest first). */
export function lastWaBySupplier(rows: Array<{ supplier_name?: string | null; status?: string | null; sent_at?: string | null; created_at?: string | null }>) {
  const out: Record<string, { at: string; status: string; sentAt?: string }> = {};
  for (const r of rows) {
    const name = r.supplier_name || "", at = r.sent_at || r.created_at || "";
    if (!name || !at) continue;
    if (!out[name]) out[name] = { at, status: r.status || "" };
    if (r.status === "WA_SENT" && !out[name].sentAt) out[name].sentAt = at;
  }
  return out;
}
