import type { Capabilities, Provider, SendRequest, SendResult } from "./types";
import { CAPS } from "./types";

export type MockBehavior = "accept" | "reject" | "error_before_send" | "timeout_after_accept";
/** Test double for any channel. Counts real requests; "timeout_after_accept" keeps the message (the provider got it)
 *  but returns a timeout to the caller, as a network cut after the request would. */
export class MockProvider implements Provider {
  readonly id = "mock";
  requests: SendRequest[] = [];
  accepted = new Map<string, SendRequest>();
  private n = 0;
  constructor(public behavior: (r: SendRequest, i: number) => MockBehavior = () => "accept", private channel: "email" | "whatsapp" = "whatsapp") {}
  capabilities(): Capabilities { return CAPS[this.channel]; }
  async send(r: SendRequest): Promise<SendResult> {
    const b = this.behavior(r, this.requests.length);
    if (b === "error_before_send") return { kind: "error_before_send", detail: "mock: connection refused" };
    this.requests.push(r);
    if (b === "reject") return { kind: "rejected", code: "131026", detail: "mock: message undeliverable", retryable: false };
    const id = "wamid.MOCK" + ++this.n;
    this.accepted.set(id, r);
    if (b === "timeout_after_accept") return { kind: "timeout_after_send", detail: "mock: timed out after the provider accepted" };
    return { kind: "accepted", messageId: id, basis: "mock provider accepted" };
  }
}
