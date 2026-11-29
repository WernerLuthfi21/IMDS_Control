import type { Channel, Content, FileRef } from "../types";
import type { Rendered } from "../render";

export type SendRequest = { idempotencyKey: string; purpose?: string; channel: Channel; to: string; sender: string; content: Content; rendered: Rendered; language: string; providerTemplate?: string; files: (FileRef & { bytes?: Uint8Array })[] };
/** accepted: the provider took it (message id). rejected: the provider refused it, nothing was sent.
 *  error_before_send: the request never left (DNS, connection refused, local validation) → safe to retry.
 *  timeout_after_send: the request may have reached the provider → UNKNOWN, never retried blindly. */
export type SendResult =
  | { kind: "accepted"; messageId: string; basis: string }
  | { kind: "rejected"; code: string; detail: string; retryable: boolean }
  | { kind: "error_before_send"; detail: string }
  | { kind: "timeout_after_send"; detail: string };
export type Capabilities = { channel: Channel; maxFiles: number; maxBytes: number; mimes: string[]; note: string };
export interface Provider { readonly id: string; capabilities(): Capabilities; send(r: SendRequest): Promise<SendResult> }

/** What a channel can carry, shown before approval. WhatsApp template header: one document or image. */
export const CAPS: Record<Channel, Capabilities> = {
  email: { channel: "email", maxFiles: 10, maxBytes: 10 * 1024 * 1024, mimes: ["application/pdf", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "image/png", "image/jpeg"], note: "Up to 10 attachments, 10 MB each (Power Automate hand-off, 4 MB total for Outlook drafts)." },
  whatsapp: { channel: "whatsapp", maxFiles: 1, maxBytes: 100 * 1024 * 1024, mimes: ["application/pdf", "image/jpeg", "image/png"], note: "One media in the template header (document up to 100 MB, image up to 5 MB). A second file needs a second approved template; files are never dropped or swapped." },
};
