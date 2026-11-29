import type { SupabaseClient } from "@supabase/supabase-js";
import { findEntry, type Directory } from "@/lib/followup/directory";
import { classifyStatus } from "@/lib/followup/render";
import { WA } from "@/lib/followup/whatsapp-core";
import { supplierKey } from "./imds";

/**
 * IMDS → Communications contacts. One contact per supplier with outstanding parts (not submitted yet / rejected):
 * WhatsApp number = first IMDS PIC mobile from the Directory (marketing staff / supervisor when there is no PIC),
 * attributes used by templates: supplier, vendor_code, count, partlist (one line, WhatsApp parameters cannot hold
 * line breaks), deadline. Consent is never created here: it must be recorded with its evidence.
 */
export type ImdsContactRow = { id: string; name: string; phone: string | null; email: string | null; attributes: Record<string, string>; source: "imds" };
type Part = { id: string; company_name: string | null; vendor_code: string | null; part_no: string | null; part_name: string | null; project: string | null; imds_status: string | null; submission_plan: string | null; main_pic_email: string | null };

export function imdsContacts(parts: Part[], dir: Directory, max = 20): { contacts: ImdsContactRow[]; noNumber: string[] } {
  const by = new Map<string, Part[]>();
  for (const p of parts) {
    const s = classifyStatus(p.imds_status);
    if (s !== "missing" && s !== "rejected") continue;
    const company = String(p.company_name || "").trim(); if (!company) continue;
    const k = supplierKey(company, String(p.vendor_code || ""));
    by.set(k, [...(by.get(k) || []), p]);
  }
  const contacts: ImdsContactRow[] = [], noNumber: string[] = [];
  for (const [id, list] of by) {
    const company = String(list[0].company_name), code = String(list[0].vendor_code || "");
    const hit = findEntry(dir, company, code), entry = hit ? dir.entries?.[hit.key] : null;
    const to = WA.pick(WA.recipients(entry, { fallbackMid: true }), "first")[0];
    if (!to) noNumber.push(company);
    const sorted = list.slice().sort((a, b) => String(a.submission_plan || "9999").localeCompare(String(b.submission_plan || "9999")) || String(a.part_no).localeCompare(String(b.part_no)));
    const names = sorted.slice(0, max).map((p) => String(p.part_no || "—") + (classifyStatus(p.imds_status) === "rejected" ? " (rejected)" : ""));
    const deadline = sorted.find((p) => p.submission_plan)?.submission_plan || "";
    contacts.push({ id, name: to?.name || company, phone: to?.phone || null, email: String(list[0].main_pic_email || "").split(/[;,\s]+/)[0] || null, source: "imds",
      attributes: { supplier: company, vendor_code: code, count: String(list.length), partlist: names.join("; ") + (list.length > max ? `; +${list.length - max} more` : ""), deadline: deadline ? String(deadline).slice(0, 10) : "the agreed date" } });
  }
  return { contacts, noNumber };
}

/** Reads the shared master and the Directory and upserts the IMDS contacts (attributes refreshed; consent untouched). */
export async function syncImdsContacts(db: SupabaseClient) {
  const parts: Part[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("imds_master_parts").select("id,company_name,vendor_code,part_no,part_name,project,imds_status,submission_plan,main_pic_email").order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    parts.push(...((data || []) as Part[])); if ((data || []).length < 1000) break;
  }
  const { data: d } = await db.from("imds_tracker_settings").select("value").eq("key", "directory").maybeSingle();
  const { contacts, noNumber } = imdsContacts(parts, (d?.value || {}) as Directory);
  for (let i = 0; i < contacts.length; i += 200) {
    const { error } = await db.from("comm_contacts").upsert(contacts.slice(i, i + 200), { onConflict: "id" });
    if (error) throw new Error(error.message);
  }
  // Suppliers with nothing open any more leave the live audience (never messaged with an old part list).
  const keep = new Set(contacts.map((c) => c.id));
  const { data: old } = await db.from("comm_contacts").select("id").eq("source", "imds").limit(5000);
  const gone = (old || []).map((r) => String(r.id)).filter((id) => !keep.has(id));
  for (let i = 0; i < gone.length; i += 200) await db.from("comm_contacts").update({ source: "imds-closed" }).in("id", gone.slice(i, i + 200));
  return { suppliers: contacts.length, withNumber: contacts.filter((c) => c.phone).length, withEmail: contacts.filter((c) => c.email).length, noNumber, contacts };
}
