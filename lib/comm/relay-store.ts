import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { relayAuthorized } from "./relay";

/** Relay tokens are created in the browser flow: shown once inside the installer, stored only as SHA-256. */
export const newRelayToken = () => randomBytes(32).toString("base64url");
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export type RelayAuth = { id: string | null };
/** A paired relay (token hash in comm_relays, not revoked) or the legacy COMM_WA_RELAY_TOKEN env value. */
export async function findRelay(db: SupabaseClient, header: string | null): Promise<RelayAuth | null> {
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (token.length >= 24) {
    const { data } = await db.from("comm_relays").select("id").eq("token_hash", hashToken(token)).is("revoked_at", null).maybeSingle();
    if (data?.id) return { id: String(data.id) };
  }
  return relayAuthorized(header, process.env.COMM_WA_RELAY_TOKEN) ? { id: null } : null;
}
/** Is any relay paired (then relay mode and the planning worker are on without extra Vercel settings)? */
export async function hasRelay(db: SupabaseClient): Promise<boolean> {
  const { count } = await db.from("comm_relays").select("id", { count: "exact", head: true }).is("revoked_at", null);
  return Boolean(count) || Boolean(process.env.COMM_WA_RELAY_TOKEN?.trim());
}
