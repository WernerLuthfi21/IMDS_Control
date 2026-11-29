import type { SupabaseClient } from "@supabase/supabase-js";
import { findEntry, type Directory } from "@/lib/followup/directory";
import { WA } from "@/lib/followup/whatsapp-core";

/**
 * Judgement → live audience "judgement": one contact per supplier that has open G-CATS records waiting for the supplier
 * (WORKING, not judged yet). E-mail = first active supplier PIC; WhatsApp = first IMDS PIC mobile from the Directory
 * (marketing staff / supervisor when there is no PIC). Attributes for templates: supplier, supplierCode, count,
 * partNo (list), errorType (list), partlist. Refreshed before every run of a campaign that uses it.
 */
export type JudgementItem = { id: string; supplier_code: string | null; delivery_part_no: string | null; error_type_label: string | null };
export type JudgementContact = { supplier_code: string; supplier_name: string | null; contact_name: string | null; email: string };

export function judgementContacts(items: JudgementItem[], pics: JudgementContact[], dir: Directory, max = 20) {
  const by = new Map<string, JudgementItem[]>();
  for (const it of items) { const code = String(it.supplier_code || "").trim(); if (code) by.set(code, [...(by.get(code) || []), it]); }
  const out: { id: string; name: string; email: string | null; phone: string | null; attributes: Record<string, string>; source: "judgement" }[] = [];
  for (const [code, list] of by) {
    const pic = pics.find((p) => p.supplier_code === code), company = pic?.supplier_name || code;
    const hit = findEntry(dir, company, code), entry = hit ? dir.entries?.[hit.key] : null;
    const to = WA.pick(WA.recipients(entry, { fallbackMid: true }), "first")[0];
    const parts = [...new Set(list.map((x) => String(x.delivery_part_no || "—")))].sort(), types = [...new Set(list.map((x) => String(x.error_type_label || "")).filter(Boolean))];
    out.push({ id: "judgement:" + code.toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 100), name: pic?.contact_name || to?.name || company, email: pic?.email || null, phone: to?.phone || null, source: "judgement",
      attributes: { supplier: company, supplierCode: code, count: String(list.length), partNo: parts.slice(0, max).join(", ") + (parts.length > max ? ` +${parts.length - max}` : ""), errorType: types.join(", "),
        partlist: list.slice(0, max).map((x, i) => `${i + 1}. ${x.delivery_part_no || "—"} — ${x.error_type_label || ""}`).join("\n") } });
  }
  return out;
}

/** Reads the open records, PICs and Directory, upserts the contacts and returns them. Records of suppliers no longer
 *  open are moved out of the live audience (source "judgement-closed"). */
export async function syncJudgementContacts(db: SupabaseClient) {
  const [items, pics, d] = await Promise.all([
    db.from("gcat_error_items").select("id,supplier_code,delivery_part_no,error_type_label").eq("source_status", "WORKING").is("judge", null).not("supplier_code", "is", null).limit(3000),
    db.from("supplier_contacts").select("supplier_code,supplier_name,contact_name,email").eq("active", true).order("created_at").limit(3000),
    db.from("imds_tracker_settings").select("value").eq("key", "directory").maybeSingle(),
  ]);
  if (items.error) throw new Error(items.error.message);
  const contacts = judgementContacts((items.data || []) as JudgementItem[], (pics.data || []) as JudgementContact[], (d.data?.value || {}) as Directory);
  for (let i = 0; i < contacts.length; i += 200) { const { error } = await db.from("comm_contacts").upsert(contacts.slice(i, i + 200), { onConflict: "id" }); if (error) throw new Error(error.message); }
  const keep = new Set(contacts.map((c) => c.id));
  const { data: old } = await db.from("comm_contacts").select("id").eq("source", "judgement").limit(3000);
  const gone = (old || []).map((r) => String(r.id)).filter((id) => !keep.has(id));
  if (gone.length) await db.from("comm_contacts").update({ source: "judgement-closed" }).in("id", gone);
  return contacts;
}
