import type { Capabilities, Provider, SendRequest, SendResult } from "./types";
import { CAPS } from "./types";

/**
 * WhatsApp Business Platform Cloud API adapter (official). Template messages only (business-initiated).
 * Endpoint: POST https://graph.facebook.com/{version}/{phone-number-id}/messages with a bearer system-user token.
 * Version pinned by COMM_WA_GRAPH_VERSION (default v23.0). NOT exercised against Meta: no credentials exist in this
 * project; contract tests use a stubbed fetch. Secrets stay server-side (never NEXT_PUBLIC_*).
 */
export type CloudConfig = { version: string; phoneNumberId: string; token: string; timeoutMs: number; fetchImpl?: typeof fetch; mediaId?: (file: SendRequest["files"][number]) => Promise<string> };

/** WhatsApp template text parameters may not contain new lines, tabs or more than four spaces in a row (Meta
 *  rejects the message otherwise), and are kept short. */
export const cleanParam = (v: string) => String(v ?? "").replace(/[\r\n\t]+/g, " · ").replace(/ {4,}/g, "   ").trim().slice(0, 1000) || "-";

export function buildTemplatePayload(r: SendRequest, mediaId?: string) {
  if (r.content.channel !== "whatsapp") throw new Error("Not a WhatsApp template.");
  if (!r.providerTemplate) throw new Error("The revision has no approved provider template name.");
  const components: Record<string, unknown>[] = [];
  const h = r.content.header;
  if (h && h.type === "DOCUMENT" && mediaId) components.push({ type: "header", parameters: [{ type: "document", document: { id: mediaId, filename: r.files[0]?.name } }] });
  if (h && h.type === "IMAGE" && mediaId) components.push({ type: "header", parameters: [{ type: "image", image: { id: mediaId } }] });
  if (r.rendered.params?.length) components.push({ type: "body", parameters: r.rendered.params.map((text) => ({ type: "text", text: cleanParam(text) })) });
  return { messaging_product: "whatsapp", recipient_type: "individual", to: r.to, type: "template", biz_opaque_callback_data: r.idempotencyKey,
    template: { name: r.providerTemplate, language: { code: r.language }, components } };
}

export class WhatsAppCloudProvider implements Provider {
  readonly id = "whatsapp-cloud";
  constructor(private cfg: CloudConfig) {}
  capabilities(): Capabilities { return CAPS.whatsapp; }
  async send(r: SendRequest): Promise<SendResult> {
    let payload;
    try {
      const needsMedia = r.content.channel === "whatsapp" && (r.content.header?.type === "DOCUMENT" || r.content.header?.type === "IMAGE");
      if (needsMedia && r.files.length !== 1) return { kind: "rejected", code: "MEDIA_COUNT", detail: "The template header takes exactly one file.", retryable: false };
      const media = needsMedia && this.cfg.mediaId ? await this.cfg.mediaId(r.files[0]) : undefined;
      payload = buildTemplatePayload(r, media);
    } catch (e) { return { kind: "error_before_send", detail: e instanceof Error ? e.message : String(e) }; }
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), this.cfg.timeoutMs);
    let res: Response;
    try {
      res = await (this.cfg.fetchImpl || fetch)(`https://graph.facebook.com/${this.cfg.version}/${this.cfg.phoneNumberId}/messages`, {
        method: "POST", headers: { Authorization: `Bearer ${this.cfg.token}`, "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: ctl.signal });
    } catch (e) {
      clearTimeout(t);
      const msg = e instanceof Error ? e.message : String(e), code = (e as { cause?: { code?: string } })?.cause?.code || "";
      // Refused / not resolved = never left. Anything else (abort, reset) may have reached Meta.
      if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|CERT/i.test(code + " " + msg)) return { kind: "error_before_send", detail: msg };
      return { kind: "timeout_after_send", detail: msg };
    }
    clearTimeout(t);
    const j = await res.json().catch(() => ({})) as { messages?: { id: string }[]; error?: { code?: number; message?: string } };
    if (res.ok && j.messages?.[0]?.id) return { kind: "accepted", messageId: j.messages[0].id, basis: `Cloud API ${this.cfg.version} HTTP ${res.status}` };
    if (res.status === 429 || j.error?.code === 130429 || j.error?.code === 131056) return { kind: "rejected", code: String(j.error?.code || 429), detail: j.error?.message || "Rate limited", retryable: true };
    if (res.status >= 500) return { kind: "timeout_after_send", detail: `HTTP ${res.status}: outcome unknown` };
    return { kind: "rejected", code: String(j.error?.code || res.status), detail: j.error?.message || `HTTP ${res.status}`, retryable: false };
  }
}

/** Uploads one file to the Cloud API media endpoint (multipart) and returns its media id for the template header. */
export function mediaUploader(cfg: { version: string; phoneNumberId: string; token: string; fetchImpl?: typeof fetch }) {
  return async (file: SendRequest["files"][number]) => {
    if (!file.bytes) throw new Error(`File “${file.name}” has no stored bytes.`);
    const fd = new FormData();
    fd.set("messaging_product", "whatsapp"); fd.set("type", file.mime);
    fd.set("file", new Blob([new Uint8Array(file.bytes)], { type: file.mime }), file.name);
    const res = await (cfg.fetchImpl || fetch)(`https://graph.facebook.com/${cfg.version}/${cfg.phoneNumberId}/media`, { method: "POST", headers: { Authorization: `Bearer ${cfg.token}` }, body: fd });
    const j = await res.json().catch(() => ({})) as { id?: string; error?: { message?: string } };
    if (!res.ok || !j.id) throw new Error("Media upload failed: " + (j.error?.message || "HTTP " + res.status));
    return j.id;
  };
}
