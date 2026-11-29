import { mediaUploader, WhatsAppCloudProvider } from "./providers/whatsapp-cloud";
import type { Provider } from "./providers/types";
import { PowerAutomateEmailProvider } from "./providers/power-automate-email";
import { parseSenders } from "@/lib/followup/payload";

/** Server-only provider selection. Nothing is live unless the owner sets all of these (Vercel env, never NEXT_PUBLIC_):
 *  COMM_WORKER_ENABLED=1, COMM_WA_ENABLED=1, COMM_WA_TOKEN, COMM_WA_PHONE_NUMBER_ID (and COMM_WA_APP_SECRET +
 *  COMM_WA_VERIFY_TOKEN for webhooks). Without them the worker only reconciles and reports. */
export function whatsappProvider(): Provider | null {
  const e = process.env;
  if (e.COMM_WA_ENABLED !== "1" || !e.COMM_WA_TOKEN?.trim() || !e.COMM_WA_PHONE_NUMBER_ID?.trim()) return null;
  const base = { version: e.COMM_WA_GRAPH_VERSION?.trim() || "v23.0", phoneNumberId: e.COMM_WA_PHONE_NUMBER_ID.trim(), token: e.COMM_WA_TOKEN.trim() };
  return new WhatsAppCloudProvider({ ...base, timeoutMs: 15_000, mediaId: mediaUploader(base) });
}
export const workerEnabled = () => process.env.COMM_WORKER_ENABLED === "1";

/** "relay" (free: the IMDS WA Relay bot on the owner's PC sends from a normal WhatsApp number) or "cloud" (official
 *  Cloud API, paid per template). Relay is the default when a relay token is set and the Cloud API is not enabled. */
export function waMode(): "relay" | "cloud" | "off" {
  const e = process.env;
  if (e.COMM_WA_MODE === "cloud" || (!e.COMM_WA_MODE && e.COMM_WA_ENABLED === "1")) return whatsappProvider() ? "cloud" : "off";
  return e.COMM_WA_RELAY_TOKEN?.trim() ? "relay" : "off";
}

/** Like waMode(), but a relay paired from the browser (comm_relays) also turns relay mode on, with no Vercel setting. */
export async function waModeFor(db: import("@supabase/supabase-js").SupabaseClient): Promise<"relay" | "cloud" | "off"> {
  const m = waMode();
  if (m !== "off") return m;
  const { hasRelay } = await import("./relay-store");
  return (await hasRelay(db)) ? "relay" : "off";
}

/** E-mail sender for campaigns: the Power Automate supplier e-mail flow (POWER_AUTOMATE_EMAIL_URL, server-only). */
export function emailProvider(): Provider | null {
  const url = process.env.POWER_AUTOMATE_EMAIL_URL?.trim();
  if (!url || !/^https:\/\//.test(url)) return null;
  return new PowerAutomateEmailProvider({ url, secret: process.env.POWER_AUTOMATE_SECRET?.trim() || null, timeoutMs: 20_000, senders: parseSenders(process.env.FOLLOWUP_SENDERS),
    source: (r) => scopeOfPurpose(r.purpose) });
}
/** "outreach-tracker-…" / "imds-followup" → tracker; "outreach-judgement-…" → judgement; anything else → custom. */
export function scopeOfPurpose(purpose?: string): "tracker" | "judgement" | "custom" {
  const p = String(purpose || "");
  if (p.startsWith("outreach-tracker") || p.startsWith("imds")) return "tracker";
  return p.startsWith("outreach-judgement") ? "judgement" : "custom";
}
