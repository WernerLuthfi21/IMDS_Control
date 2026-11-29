"use client";
// Pick recipients from what the app already knows: the Supplier Directory (IMDS PICs, marketing staff, supervisors,
// additional contacts), the supplier PIC e-mails used by Judgement, and everyone messaged before. Search, tick, add.
import { useEffect, useMemo, useState } from "react";
import { Database, Search, X } from "lucide-react";
import type { Directory } from "@/lib/followup/directory";
import { normalizeAddress, type QuickRecipient } from "@/lib/comm/quick";
import type { Channel } from "@/lib/outreach/templates";

type Person = { key: string; name: string; company: string; role: string; email: string; phone: string; source: "directory" | "supplier" | "previous" };
const ROLES: [string, string][] = [["pic1", "IMDS PIC 1"], ["pic2", "IMDS PIC 2"], ["pic3", "IMDS PIC 3"], ["staff", "Marketing staff"], ["spv", "Supervisor"], ["dph", "Department head"], ["gm", "General manager"], ["md", "Marketing director"]];
const SOURCES = [["all", "All"], ["directory", "Supplier Directory"], ["supplier", "Judgement PICs"], ["previous", "Sent before"]] as const;

let cache: Promise<Person[]> | null = null;
/** One load per page view; every picker on the page shares it. */
function loadPeople(): Promise<Person[]> {
  if (cache) return cache;
  const get = (u: string) => fetch(u, { cache: "no-store", credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  cache = Promise.all([get("/api/imds-master/settings?key=directory"), get("/api/suppliers/contacts"), get("/api/comm")]).then(([d, s, c]) => {
    const out: Person[] = [], dir = (d?.value || {}) as Directory;
    for (const [k, e] of Object.entries(dir.entries || {})) {
      const f = e.f || {};
      for (const [r, label] of ROLES) if (f[r + "_name"] || f[r + "_email"] || f[r + "_phone"]) out.push({ key: `d:${k}:${r}`, name: String(f[r + "_name"] || label), company: e.name, role: label, email: String(f[r + "_email"] || "").split(/[;,\s]+/)[0] || "", phone: String(f[r + "_phone"] || "").split(/[;,/]+/)[0] || "", source: "directory" });
      (e.x || []).forEach((x, i) => out.push({ key: `d:${k}:x${i}`, name: x.name || "Contact", company: e.name, role: x.position || "Additional contact", email: x.email || "", phone: x.phone || "", source: "directory" }));
    }
    for (const x of (s?.contacts || []) as { id: string; supplier_code: string; supplier_name: string | null; contact_name: string | null; email: string }[]) out.push({ key: "s:" + x.id, name: x.contact_name || x.email, company: x.supplier_name || x.supplier_code, role: "Supplier PIC (" + x.supplier_code + ")", email: x.email, phone: "", source: "supplier" });
    for (const x of (c?.contacts || []) as { id: string; name: string; email?: string; phone?: string; attributes?: Record<string, string> }[]) if (!String(x.id).includes(":test-")) out.push({ key: "c:" + x.id, name: x.name, company: x.attributes?.supplier || "", role: "Sent before", email: x.email || "", phone: x.phone || "", source: "previous" });
    return out;
  });
  return cache;
}

export function RecipientPicker({ channel, value, onChange }: { channel: Channel; value: QuickRecipient[]; onChange: (v: QuickRecipient[]) => void }) {
  const [open, setOpen] = useState(false), [people, setPeople] = useState<Person[] | null>(null), [q, setQ] = useState(""), [src, setSrc] = useState<(typeof SOURCES)[number][0]>("all"), [tick, setTick] = useState<string[]>([]);
  useEffect(() => { if (!open || people) return; let on = true; loadPeople().then((p) => { if (on) setPeople(p); }); return () => { on = false; }; }, [open, people]);
  const usable = useMemo(() => (people || []).map((p) => ({ ...p, address: normalizeAddress(channel, channel === "email" ? p.email : p.phone) })).filter((p) => p.address), [people, channel]);
  const shown = usable.filter((p) => (src === "all" || p.source === src) && (!q || (p.name + " " + p.company + " " + p.role + " " + p.address).toLowerCase().includes(q.toLowerCase()))).slice(0, 300);
  const taken = new Set(value.map((v) => v.address));
  function add() {
    const pick = usable.filter((p) => tick.includes(p.key) && !taken.has(p.address));
    const seen = new Set(taken), next = [...value];
    for (const p of pick) if (!seen.has(p.address)) { seen.add(p.address); next.push({ name: p.name, address: p.address, values: { supplier: p.company } }); }
    onChange(next); setTick([]); setOpen(false);
  }
  return <div className="ob-picker">
    <div className="ob-row">
      <button type="button" className="ob-btn ob-btn-manual" aria-expanded={open} onClick={() => setOpen((v) => !v)}><Database size={14} aria-hidden="true"/>Pick from database</button>
      {value.length > 0 && <button type="button" className="btn btn-sm" onClick={() => onChange([])}>Clear {value.length}</button>}
    </div>
    {value.length > 0 && <ul className="ob-files" aria-label="Picked recipients">{value.map((v) => <li key={v.address}><span>{v.name}{v.values?.supplier ? " · " + v.values.supplier : ""}</span><small>{channel === "email" ? v.address : "+" + v.address}</small>
      <button type="button" aria-label={"Remove " + v.name} onClick={() => onChange(value.filter((x) => x.address !== v.address))}><X size={12}/></button></li>)}</ul>}
    {open && <div className="ob-picker-box" role="dialog" aria-label="Pick recipients from the database">
      <div className="ob-row">
        <label className="ob-search ob-grow"><Search size={14} aria-hidden="true"/><input className="field" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, supplier, role…" aria-label="Search people"/></label>
        <div className="ob-seg" role="radiogroup" aria-label="Source">{SOURCES.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={src === k} className={src === k ? "on" : ""} onClick={() => setSrc(k)}>{l}</button>)}</div>
      </div>
      {!people ? <p className="ob-hint" role="status">Loading the database…</p> : !usable.length ? <p className="ob-hint">Nobody in the database has {channel === "email" ? "an e-mail address" : "a WhatsApp number"} yet. Add them in the Tracker Directory.</p> : <>
        <label className="ob-checks"><input type="checkbox" checked={shown.length > 0 && shown.every((p) => tick.includes(p.key))} onChange={(e) => setTick(e.target.checked ? [...new Set([...tick, ...shown.map((p) => p.key)])] : tick.filter((k) => !shown.some((p) => p.key === k)))}/> Select all shown ({shown.length})</label>
        <ul className="ob-people">{shown.map((p) => <li key={p.key}><label>
          <input type="checkbox" checked={tick.includes(p.key)} disabled={taken.has(p.address)} onChange={(e) => setTick(e.target.checked ? [...tick, p.key] : tick.filter((k) => k !== p.key))}/>
          <span><b>{p.name}</b><small>{p.company}{p.company ? " · " : ""}{p.role}</small></span><code>{channel === "email" ? p.address : "+" + p.address}</code></label></li>)}</ul>
      </>}
      <div className="ob-row"><button type="button" className="ob-btn ob-btn-now" disabled={!tick.length} onClick={add}>Add {tick.length || ""} recipient{tick.length === 1 ? "" : "s"}</button><button type="button" className="btn btn-sm" onClick={() => setOpen(false)}>Close</button></div>
    </div>}
  </div>;
}
