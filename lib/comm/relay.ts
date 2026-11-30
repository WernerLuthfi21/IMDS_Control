import { timingSafeEqual } from "node:crypto";
import type { Capabilities, SendResult } from "./providers/types";

/** What the relay (a normal WhatsApp number linked like WhatsApp Web) can carry: text plus a few files. */
export const RELAY_CAPS: Capabilities = { channel: "whatsapp", maxFiles: 3, maxBytes: 16 * 1024 * 1024, mimes: ["application/pdf", "image/png", "image/jpeg", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], note: "Relay: text and up to 3 files (16 MB each), sent from your own WhatsApp number." };

export function relayAuthorized(header: string | null, token: string | undefined): boolean {
  const want = (token || "").trim();
  if (want.length < 24 || !header?.startsWith("Bearer ")) return false;
  const a = Buffer.from(header.slice(7)), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The relay reports what WhatsApp told it; nothing here claims more than that. */
export type RelayOutcome = "sent" | "not_on_whatsapp" | "failed_before_send" | "unknown";
export function toSendResult(outcome: RelayOutcome, messageId: string | undefined, detail: string): SendResult {
  if (outcome === "sent" && messageId) return { kind: "accepted", messageId: "relay:" + messageId, basis: "Relay: WhatsApp server acknowledged the message" };
  if (outcome === "not_on_whatsapp") return { kind: "rejected", code: "NOT_ON_WHATSAPP", detail: detail || "This number has no WhatsApp account.", retryable: false };
  if (outcome === "failed_before_send") return { kind: "error_before_send", detail: detail || "Relay could not send (not connected)." };
  return { kind: "timeout_after_send", detail: detail || "Relay lost the connection while sending." };
}

/** Text the relay sends: the rendered body plus footer. No STOP line is added (owner decision 2026-11-30); a STOP reply is still honoured. */
export function relayText(body: string, footer: string | undefined, optOutLine: boolean) {
  return [body, footer, optOutLine ? "Balas STOP jika tidak ingin menerima pesan ini lagi." : ""].filter((x) => x && x.trim()).join("\n\n");
}
export const isOptOut = (text: string) => /^\s*(stop|berhenti|unsubscribe|unreg)\s*[.!]?\s*$/i.test(text || "");
