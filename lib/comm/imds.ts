import type { Contact, FileRef } from "./types";

/** IMDS as the first integration: one contact per supplier PIC (stable id = vendor code or normalised name, never a
 *  fuzzy match), attributes the IMDS templates use, and the supplier's own part-list file as a personal file. The
 *  campaign domain knows nothing about parts or models. */
export type ImdsPart = { company: string; vendorCode: string; partNo: string; partName: string; model: string; status: string; masterIds: string[] };
export type ImdsSupplierContact = { company: string; vendorCode: string; name: string; email?: string; phone?: string };

export const supplierKey = (company: string, vendorCode: string) => "imds:" + (vendorCode.trim().toUpperCase() || company.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "-"));

export function imdsAudience(parts: ImdsPart[], people: ImdsSupplierContact[], fileFor: (company: string, vendorCode: string) => FileRef | null) {
  const contacts: Contact[] = [], personalFiles: Record<string, FileRef> = {}, scope: Record<string, string[]> = {};
  for (const person of people) {
    const id = supplierKey(person.company, person.vendorCode);
    // Exact supplier only: "PT Alpha" never picks up parts of "PT Alpha Jaya".
    const mine = parts.filter((p) => (person.vendorCode ? p.vendorCode === person.vendorCode : p.company === person.company));
    if (!mine.length) continue;
    const ids = [...new Set(mine.flatMap((p) => p.masterIds))].sort();
    contacts.push({ id, name: person.name, email: person.email, phone: person.phone, attributes: { supplier: person.company, vendor_code: person.vendorCode, count: String(mine.length),
      partlist: mine.map((p, i) => `${i + 1}. ${p.partNo} — ${p.partName} (${p.model})`).join("\n") } });
    const f = fileFor(person.company, person.vendorCode);
    if (f) personalFiles[id] = { ...f, ownerContactId: id, sourceVersion: ids.join(",") };
    scope[id] = ids;
  }
  return { contacts, personalFiles, scope };
}
