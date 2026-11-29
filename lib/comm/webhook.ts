import { createHmac, timingSafeEqual } from "node:crypto";
import type { JobStatus } from "./types";

/** Meta signs the raw body with the app secret: X-Hub-Signature-256: sha256=<hex>. Compare in constant time. */
export function verifySignature(raw: string | Uint8Array, header: string | null, appSecret: string): boolean {
  if (!header || !appSecret || !header.startsWith("sha256=")) return false;
  const want = createHmac("sha256", appSecret).update(raw).digest();
  let got: Buffer;
  try { got = Buffer.from(header.slice(7), "hex"); } catch { return false; }
  return got.length === want.length && timingSafeEqual(got, want);
}

export type StatusEvent = { messageId: string; status: "sent" | "delivered" | "read" | "failed"; at: string; error?: string; key: string; callback?: string };
/** Status receipts from a Cloud API webhook body. Dedup key = message id + status (all statuses share the id). */
export function statusEvents(body: unknown): StatusEvent[] {
  const out: StatusEvent[] = [];
  const entries = (body as { entry?: { changes?: { value?: { statuses?: Record<string, unknown>[] } }[] }[] })?.entry || [];
  for (const e of entries) for (const ch of e.changes || []) for (const s of ch.value?.statuses || []) {
    const status = String(s.status) as StatusEvent["status"];
    if (!["sent", "delivered", "read", "failed"].includes(status) || !s.id) continue;
    const errs = Array.isArray(s.errors) ? (s.errors as { code?: number; title?: string }[]).map((x) => `${x.code ?? ""} ${x.title ?? ""}`.trim()).join("; ") : undefined;
    out.push({ messageId: String(s.id), status, at: new Date(Number(s.timestamp) * 1000 || Date.now()).toISOString(), error: errs, key: `${s.id}:${status}`, callback: s.biz_opaque_callback_data ? String(s.biz_opaque_callback_data) : undefined });
  }
  return out;
}

const RANK: Partial<Record<JobStatus, number>> = { handed_off: 1, unknown: 1, accepted: 2, sent: 3, delivered: 4, read: 5 };
/** Move forward only: read implies delivered (Meta may skip "delivered"); a late "sent" after "read" changes nothing.
 *  "failed" after "delivered" keeps delivered (it reached at least one device) and only notes the failure. */
export function nextStatus(cur: JobStatus, ev: StatusEvent["status"]): { status: JobStatus; note?: string } {
  if (ev === "failed") return (RANK[cur] ?? 0) >= 4 ? { status: cur, note: "provider also reported failed after delivery" } : { status: "failed" };
  if (cur === "failed") return { status: cur, note: `late ${ev} after failed` };
  return (RANK[ev] ?? 0) > (RANK[cur] ?? 0) ? { status: ev } : { status: cur };
}
