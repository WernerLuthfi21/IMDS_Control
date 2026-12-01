"use client";
// Judgement scope: open G-CATS records waiting for the supplier. Pick them once in "Who needs follow-up"; Email and
// WhatsApp (Manual or Automate) then use that selection, the supplier PIC e-mail and the Directory WhatsApp number.
import { CopyParts } from "@/components/tracker/tracker-queues";
import { useEffect, useState } from "react";
import { AutomationPanel } from "@/components/automation-panel";
import { findEntry, type Directory } from "@/lib/followup/directory";
import { WA } from "@/lib/followup/whatsapp-core";
import { normalizePhone, type QuickRecipient } from "@/lib/comm/quick";
import { DEFAULT_TEMPLATES, PLACEHOLDERS } from "@/lib/outreach/templates";
import { AutoSend } from "./auto-send";
import { ManualSend } from "./manual-send";
import { useOutreachTemplates } from "./kit";
import { TemplateStudio } from "./template-studio";
import type { Mode, Section } from "./outreach-hub";

const JUDGEMENT_LIVE = "Suppliers with open G-CATS records waiting for them (Working, not judged yet), one message per supplier with all their parts. E-mail = supplier PIC, WhatsApp = Directory number. Refreshed before every run.";
type Cand = { id: string; source_record_key: string; delivery_part_no: string | null; supplier_code: string; error_type_label: string; hasContact: boolean; followup: string | null };
type Contact = { supplier_code: string; supplier_name: string | null; contact_name: string | null; email: string };

export function useJudgementData() {
  const [cands, setCands] = useState<Cand[] | null>(null), [contacts, setContacts] = useState<Contact[]>([]), [dir, setDir] = useState<Directory | null>(null), [error, setError] = useState("");
  useEffect(() => {
    const c = new AbortController(), get = (u: string) => fetch(u, { cache: "no-store", signal: c.signal }).then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))));
    get("/api/automation/candidates").then((j) => setCands(j.candidates || [])).catch((e) => { if (!c.signal.aborted) { setCands([]); setError("Open records could not be loaded (" + e.message + ")."); } });
    get("/api/suppliers/contacts").then((j) => setContacts(j.contacts || [])).catch(() => {});
    get("/api/imds-master/settings?key=directory").then((j) => setDir(j.value || null)).catch(() => {});
    return () => c.abort();
  }, []);
  return { cands, contacts, dir, error };
}

export function JudgementOutreach({ section, mode, go, data, picked, setPicked, phones, setPhones }: {
  section: Section; mode: Mode; go: (s: Section) => void; data: ReturnType<typeof useJudgementData>;
  picked: string[]; setPicked: (v: string[]) => void; phones: Record<string, string>; setPhones: (v: Record<string, string>) => void;
}) {
  const tpl = useOutreachTemplates();
  const { cands, contacts, dir } = data;
  const nameOf = (code: string) => contacts.find((c) => c.supplier_code === code && c.supplier_name)?.supplier_name || code;
  const phoneOf = (code: string) => {
    if (phones[code] !== undefined) return phones[code];
    if (!dir) return "";
    const hit = findEntry(dir, nameOf(code), code), entry = hit ? dir.entries?.[hit.key] : null;
    return WA.pick(WA.recipients(entry, { fallbackMid: true }), "first")[0]?.phone || "";
  };
  const chosen = (cands || []).filter((c) => picked.includes(c.id));
  const values = (c: Cand) => ({ supplier: nameOf(c.supplier_code), supplierCode: c.supplier_code, partNo: c.delivery_part_no || "", errorType: c.error_type_label, itemId: c.id });
  const emailList: QuickRecipient[] = chosen.flatMap((c) => { const pic = contacts.find((x) => x.supplier_code === c.supplier_code); return pic ? [{ name: pic.contact_name || nameOf(c.supplier_code), address: pic.email, values: values(c) }] : []; });
  const waList: QuickRecipient[] = chosen.flatMap((c) => { const p = normalizePhone(phoneOf(c.supplier_code)); return p ? [{ name: nameOf(c.supplier_code), address: p, values: values(c) }] : []; });
  const label = (n: number, of: number, what: string) => chosen.length ? `${n} of ${of} selected record(s) have ${what}. Change the selection in “Who needs follow-up”.` : "No record selected yet: pick them in “Who needs follow-up”, or type recipients below.";

  if (section === "who") return <JudgementWho cands={cands} error={data.error} nameOf={nameOf} phoneOf={phoneOf} hasEmail={(code) => contacts.some((c) => c.supplier_code === code)}
    picked={picked} setPicked={setPicked} setPhone={(code, v) => setPhones({ ...phones, [code]: v })} go={go}/>;
  if (section === "email" && mode === "auto") return <JudgementEmailAuto templates={tpl.list}/>;
  if (section === "email") return <ManualSend key={picked.join()} scope="judgement" channel="email" templates={tpl.list} preset={emailList} presetLabel={label(emailList.length, chosen.length, "a supplier PIC e-mail")}
    onDraft={async (r, t) => { await fetch("/api/followups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ itemId: r.values?.itemId || null, supplierCode: r.values?.supplierCode || "", recipientEmail: r.address, ccEmails: [], subject: t.subject, messageBody: t.body }) }).catch(() => {}); }}/>;
  if (section === "whatsapp" && mode === "manual") return <ManualSend key={picked.join()} scope="judgement" channel="whatsapp" templates={tpl.list} preset={waList} presetLabel={label(waList.length, chosen.length, "a WhatsApp number")}/>;
  if (section === "whatsapp") return <AutoSend scope="judgement" channel="whatsapp" templates={tpl.list} audience={{ kind: "live", source: "judgement", label: JUDGEMENT_LIVE }}/>;
  return <TemplateStudio items={tpl.list.filter((t) => t.scope === "judgement")} canEdit={tpl.canEdit} newId={(c) => "judgement-" + c + "-" + Math.random().toString(36).slice(2, 9)}
    save={(list) => tpl.save([...tpl.list.filter((t) => t.scope !== "judgement"), ...list.map((t) => ({ ...t, scope: "judgement" as const }))])}
    fields={() => PLACEHOLDERS.judgement} defaults={(id) => DEFAULT_TEMPLATES.find((d) => d.id === id)}/>;
}

function JudgementWho({ cands, error, nameOf, phoneOf, hasEmail, picked, setPicked, setPhone, go }: {
  cands: Cand[] | null; error: string; nameOf: (c: string) => string; phoneOf: (c: string) => string; hasEmail: (c: string) => boolean;
  picked: string[]; setPicked: (v: string[]) => void; setPhone: (code: string, v: string) => void; go: (s: Section) => void;
}) {
  const [q, setQ] = useState(""), [type, setType] = useState("All");
  if (!cands) return <p role="status" className="ob-hint">Loading open records…</p>;
  const types = ["All", ...Array.from(new Set(cands.map((c) => c.error_type_label))).sort()];
  const shown = cands.filter((c) => (type === "All" || c.error_type_label === type) && (!q || [c.delivery_part_no, c.supplier_code, nameOf(c.supplier_code)].some((v) => String(v || "").toLowerCase().includes(q.toLowerCase()))));
  const open = shown.filter((c) => c.followup !== "SENT"), all = open.length > 0 && open.every((c) => picked.includes(c.id));
  return <section className="ob-who" aria-label="Who needs follow-up">
    {error && <p className="ob-note ob-note-err" role="alert">{error}</p>}
    <div className="ob-row">
      <input className="field ob-grow" aria-label="Search part no. or supplier" placeholder="Search part no. or supplier" value={q} onChange={(e) => setQ(e.target.value)}/>
      <select className="select-field" aria-label="Error type" value={type} onChange={(e) => setType(e.target.value)}>{types.map((t) => <option key={t}>{t}</option>)}</select>
      <span className="ob-count" aria-label="Selected">{picked.length} selected</span>
      <button type="button" className="ob-btn ob-btn-manual" disabled={!picked.length} onClick={() => go("email")}>E-mail them</button>
      <button type="button" className="ob-btn ob-btn-wa" disabled={!picked.length} onClick={() => go("whatsapp")}>WhatsApp them</button>
      <CopyParts parts={(picked.length ? shown.filter((c) => picked.includes(c.id)) : shown).map((c) => String(c.delivery_part_no || ""))} label={picked.length ? "Copy the selected part numbers" : "Copy the part numbers shown"} text={picked.length ? `Copy ${picked.length} part no.` : "Copy part numbers"}/>
    </div>
    <div className="table-scroll ob-table"><table className="register-table"><thead><tr>
      <th scope="col"><input type="checkbox" aria-label="Select all shown" checked={all} onChange={() => setPicked(all ? picked.filter((id) => !open.some((c) => c.id === id)) : [...new Set([...picked, ...open.map((c) => c.id)])])}/></th>
      <th scope="col">Part no.</th><th scope="col">Supplier</th><th scope="col">Error type</th><th scope="col">E-mail PIC</th><th scope="col">WhatsApp</th><th scope="col">Follow-up</th></tr></thead>
      <tbody>{shown.map((c) => <tr key={c.id}>
        <td><input type="checkbox" aria-label={"Select " + (c.delivery_part_no || c.source_record_key)} checked={picked.includes(c.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, c.id] : picked.filter((x) => x !== c.id))}/></td>
        <td className="mono">{c.delivery_part_no}</td><td>{nameOf(c.supplier_code)}<div className="ob-hint mono">{c.supplier_code}</div></td><td>{c.error_type_label}</td>
        <td>{hasEmail(c.supplier_code) ? <span className="status status-green">yes</span> : <span className="status status-amber">no PIC</span>}</td>
        <td><input className="field ob-phone" inputMode="tel" aria-label={"WhatsApp number of " + c.supplier_code} value={phoneOf(c.supplier_code)} placeholder="0812…" onChange={(e) => setPhone(c.supplier_code, e.target.value)}/></td>
        <td>{c.followup === "SENT" ? <span className="status status-green">sent</span> : c.followup ? <span className="status status-blue">{c.followup.toLowerCase()}</span> : <span className="ob-hint">—</span>}</td></tr>)}
        {!shown.length && <tr><td colSpan={7}>No open records waiting for the supplier.</td></tr>}</tbody></table></div>
  </section>;
}

/** Judgement e-mail → Automate: the automation builder (schedule or blast, live list), or the classic per-record
 *  hand-off that marks each record as followed up. */
function JudgementEmailAuto({ templates }: { templates: import("@/lib/outreach/templates").OutreachTemplate[] }) {
  const [how, setHow] = useState<"auto" | "record">("auto");
  return <div className="ob-auto">
    <div className="ob-seg ob-seg-wrap" role="radiogroup" aria-label="E-mail automate">
      <button type="button" role="radio" aria-checked={how === "auto"} className={how === "auto" ? "on" : ""} onClick={() => setHow("auto")}>Automation — schedule or blast</button>
      <button type="button" role="radio" aria-checked={how === "record"} className={how === "record" ? "on" : ""} onClick={() => setHow("record")}>Per record (marks each record as followed up)</button>
    </div>
    {how === "auto" ? <AutoSend scope="judgement" channel="email" templates={templates} audience={{ kind: "live", source: "judgement", label: JUDGEMENT_LIVE }}/> : <AutomationPanel/>}
  </div>;
}
