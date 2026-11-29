import { postToFlow } from "@/lib/automation/flow";
import { buildSupplierEmailPayload } from "@/lib/followup/payload";
import { CAPS, type Provider, type SendRequest, type SendResult } from "./types";

/**
 * E-mail through the existing Power Automate supplier e-mail flow (same v2 payload as Tracker and Judgement, so one
 * flow serves all of them). HTTP 202 = handed off to the flow, never "delivered" (CLAUDE.md); 200/201/204 = the flow
 * answered. Server-only: the flow URL and secret come from the environment.
 */
export class PowerAutomateEmailProvider implements Provider {
  readonly id = "power-automate-email";
  constructor(private o: { url: string; secret: string | null; source: (r: SendRequest) => "tracker" | "judgement" | "custom"; senders?: { name: string; email: string }[]; fetchImpl?: typeof fetch; timeoutMs?: number }) {}
  capabilities() { return CAPS.email; }
  async send(r: SendRequest): Promise<SendResult> {
    let payload;
    try {
      const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
      payload = buildSupplierEmailPayload({ source: this.o.source(r), followupId: r.idempotencyKey, supplierCode: "", supplierName: "", to: [r.to], cc: [], subject: r.rendered.subject || "(no subject)",
        body: r.rendered.body + (r.rendered.footer ? "\n\n" + r.rendered.footer : ""), attachments: r.files.filter((f) => f.bytes).map((f) => ({ name: f.name, contentType: f.mime, contentBytes: b64(f.bytes!) })),
        metadata: { partCount: 0, projects: [], items: 1 }, sender: (this.o.senders || []).find((x) => x.email === r.sender) || null });
      if (r.files.some((f) => !f.bytes)) return { kind: "rejected", code: "FILE_MISSING", detail: "An attachment could not be read; nothing was sent.", retryable: false };
    } catch (e) { return { kind: "rejected", code: "INVALID", detail: e instanceof Error ? e.message : String(e), retryable: false }; }
    const res = await postToFlow(this.o.url, this.o.secret, payload, this.o.fetchImpl, this.o.timeoutMs);
    if (res.ok) return { kind: "accepted", messageId: "pa-" + r.idempotencyKey, basis: res.handedOff ? "handed off to the Power Automate flow (HTTP 202), not a delivery confirmation" : `the Power Automate flow answered HTTP ${res.status}` };
    if (res.status === 0) return /abort|timeout/i.test(res.error || "") ? { kind: "timeout_after_send", detail: res.error || "timeout" } : { kind: "error_before_send", detail: res.error || "network error" };
    return { kind: "rejected", code: "HTTP_" + res.status, detail: res.error || "", retryable: res.status >= 500 || res.status === 429 };
  }
}
