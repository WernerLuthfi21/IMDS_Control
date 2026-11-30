"use client";
// Pick recipients from what the app already knows: the Supplier Directory (IMDS PICs, marketing staff, supervisors,
// additional contacts), the supplier PIC e-mails used by Judgement, the IMDS-outstanding and Judgement follow-up lists
// (with their {fields}), and everyone messaged before. Search, filter by list / supplier / role, tick, add.
import { useEffect, useMemo, useState } from "react";
import { Database, Search, X } from "lucide-react";
import type { Directory } from "@/lib/followup/directory";
import { normalizeAddress, type QuickRecipient } from "@/lib/comm/quick";
import type { Channel } from "@/lib/outreach/templates";

type Source = "directory" | "supplier" | "imds" | "judgement" | "previous";
type Person = { key: string; name: string; company: string; role: string; email: string; phone: string; source: Source; group: string; values?: Record<string, string> };
const ROLES: [string, string][] = [["pic1", "IMDS PIC 1"], ["pic2", "IMDS PIC 2"], ["pic3", "IMDS PIC 3"], ["staff", "Marketing staff"], ["spv", "Supervisor"], ["dph", "Department head"], ["gm", "General manager"], ["md", "Marketing director"]];
const SOURCES = [["all", "Everyone"], ["imds", "IMDS outstanding"], ["judgement", "Judgement follow-up"], ["directory", "Supplier Directory"], ["supplier", "Judgement PICs"], ["previous", "Sent before"]] as const;
const GROUPS = [["all", "All roles"], ["pic", "IMDS PIC"], ["staff", "Marketing / staff"], ["mgmt", "Supervisor & management"], ["other", "Other"]] as const;
const groupOf = (r: string) => (/^pic/.test(r) ? "pic" : r === "staff" ? "staff" : ["spv", "dph", "gm", "md"].includes(r) ? "mgmt" : "other");

let cache: Promise<Person[]> | null = null;
/** One load per page view; every picker on the page shares it. */
function loadPeople(): Promise<Person[]> {
  if (cache) return cache;
  const get = (u: string) => fetch(u, { cache: "no-store", credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const list = (source: string) => fetch("/api/comm", { method: "POST", cache: "no-store", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "audience-preview", source }) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  cache = Promise.all([get("/api/imds-master/settings?key=directory"), get("/api/suppliers/contacts"), get("/api/comm"), list("imds"), list("judgement")]).then(([d, s, c, im, ju]) => {
    const out: Person[] = [], dir = (d?.value || {}) as Directory;
    for (const [k, e] of Object.entries(dir.entries || {})) {
      const f = e.f || {};
      for (const [r, label] of ROLES) if (f[r + "_name"] || f[r + "_email"] || f[r + "_phone"]) out.push({ key: `d:${k}:${r}`, name: String(f[r + "_name"] || label), company: e.name, role: label, email: String(f[r + "_email"] || "").split(/[;,\s]+/)[0] || "", phone: String(f[r + "_phone"] || "").split(/[;,/]+/)[0] || "", source: "directory", group: groupOf(r) });
      (e.x || []).forEach((x, i) => out.push({ key: `d:${k}:x${i}`, name: x.name || "Contact", company: e.name, role: x.position || "Additional contact", email: x.email || "", phone: x.phone || "", source: "directory", group: "other" }));
    }
    for (const x of (s?.contacts || []) as { id: string; supplier_code: string; supplier_name: string | null; contact_name: string | null; email: string }[]) out.push({ key: "s:" + x.id, name: x.contact_name || x.email, company: x.supplier_name || x.supplier_code, role: "Supplier PIC (" + x.supplier_code + ")", email: x.email, phone: "", source: "supplier", group: "pic" });
    for (const [src, j] of [["imds", im], ["judgement", ju]] as const) for (const x of (j?.contacts || []) as { id: string; name: string; email: string | null; phone: string | null; values: Record<string, string> }[])
      out.push({ key: src + ":" + x.id, name: x.name, company: x.values?.supplier || "", role: src === "imds" ? `${x.values?.count || "?"} open IMDS part(s)` : `${x.values?.count || "?"} Judgement record(s)`, email: x.email || "", phone: x.phone || "", source: src, group: "pic", values: x.values });
    for (const x of (c?.contacts || []) as { id: string; name: string; email?: string; phone?: string; attributes?: Record<string, string> }[]) if (!String(x.id).includes(":test-")) out.push({ key: "c:" + x.id, name: x.name, company: x.attributes?.supplier || "", role: "Sent before", email: x.email || "", phone: x.phone || "", source: "previous", group: "other" });
    return out;
  });
  return cache;
}

export function RecipientPicker({ channel, value, onChange }: { channel: Channel; value: QuickRecipient[]; onChange: (v: QuickRecipient[]) => void }) {
  const [open, setOpen] = useState(false), [people, setPeople] = useState<Person[] | null>(null), [q, setQ] = useState(""), [src, setSrc] = useState<(typeof SOURCES)[number][0]>("all"), [tick, setTick] = useState<string[]>([]);
  const [grp, setGrp] = useState<(typeof GROUPS)[number][0]>("all"), [co, setCo] = useState(""), [one, setOne] = useState(false);
  useEffect(() => { if (!open || people) return; let on = true; loadPeople().then((p) => { if (on) setPeople(p); }); return () => { on = false; }; }, [open, people]);
  const usable = useMemo(() => (people || []).map((p) => ({ ...p, address: normalizeAddress(channel, channel === "email" ? p.email : p.phone) })).filter((p) => p.address), [people, channel]);
  const counts = useMemo(() => Object.fromEntries(SOURCES.map(([k]) => [k, k === "all" ? new Set(usable.map((p) => p.address)).size : usable.filter((p) => p.source === k).length])), [usable]);
  // "Everyone": one row per address; the lists a person is on are shown together and their {fields} merged.
  const inSrc = useMemo(() => {
    if (src !== "all") return usable.filter((p) => p.source === src);
    const by = new Map<string, (typeof usable)[number]>();
    for (const p of usable) {
      const o = by.get(p.address);
      if (!o) by.set(p.address, { ...p });
      else by.set(p.address, { ...o, company: o.company || p.company, role: o.role.split(" · ").includes(p.role) ? o.role : o.role + " · " + p.role, values: { ...(p.values || {}), ...(o.values || {}) }, group: o.group === "other" ? p.group : o.group });
    }
    return [...by.values()];
  }, [usable, src]);
  const companies = useMemo(() => [...new Set(inSrc.map((p) => p.company).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [inSrc]);
  let shown = inSrc.filter((p) => (grp === "all" || p.group === grp) && (!co || p.company === co) && (!q || (p.name + " " + p.company + " " + p.role + " " + p.address).toLowerCase().includes(q.toLowerCase())));
  if (one) { const seen = new Set<string>(); shown = shown.filter((p) => { const k = p.company || p.key; if (seen.has(k)) return false; seen.add(k); return true; }); }
  const total = shown.length; shown = shown.slice(0, 300);
  const taken = new Set(value.map((v) => v.address));
  function add() {
    const pick = usable.filter((p) => tick.includes(p.key) && !taken.has(p.address));
    const seen = new Set(taken), next = [...value];
    for (const p of pick) if (!seen.has(p.address)) { seen.add(p.address); next.push({ name: p.name, address: p.address, values: { supplier: p.company, ...(p.values || {}) } }); }
    onChange(next); setTick([]); setOpen(false);
  }
  const reset = () => { setQ(""); setGrp("all"); setCo(""); setOne(false); };
  return <div className="ob-picker">
    <div className="ob-row">
      <button type="button" className="ob-btn ob-btn-manual" aria-expanded={open} onClick={() => setOpen((v) => !v)}><Database size={14} aria-hidden="true"/>Pick from database</button>
      {value.length > 0 && <button type="button" className="btn btn-sm" onClick={() => onChange([])}>Clear {value.length}</button>}
    </div>
    {value.length > 0 && <ul className="ob-files" aria-label="Picked recipients">{value.map((v) => <li key={v.address}><span>{v.name}{v.values?.supplier ? " · " + v.values.supplier : ""}</span><small>{channel === "email" ? v.address : "+" + v.address}</small>
      <button type="button" aria-label={"Remove " + v.name} onClick={() => onChange(value.filter((x) => x.address !== v.address))}><X size={12}/></button></li>)}</ul>}
    {open && <div className="ob-picker-box" role="dialog" aria-label="Pick recipients from the database">
      <div className="ob-picker-head"><b>Pick from database</b><button type="button" className="btn btn-sm" aria-label="Close" onClick={() => setOpen(false)}><X size={14} aria-hidden="true"/></button></div>
      <div className="ob-seg ob-seg-scroll" role="radiogroup" aria-label="List">{SOURCES.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={src === k} className={src === k ? "on" : ""} onClick={() => { setSrc(k); setCo(""); }}>{l} <span className="ob-count">{people ? counts[k] : "…"}</span></button>)}</div>
      <div className="ob-picker-filters">
        <label className="ob-search ob-grow"><Search size={14} aria-hidden="true"/><input className="field" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, supplier, role, number…" aria-label="Search people"/></label>
        <select className="select-field" aria-label="Supplier" value={co} onChange={(e) => setCo(e.target.value)}><option value="">All suppliers ({companies.length})</option>{companies.map((c) => <option key={c}>{c}</option>)}</select>
        <select className="select-field" aria-label="Role" value={grp} onChange={(e) => setGrp(e.target.value as typeof grp)}>{GROUPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <label className="ob-checks"><input type="checkbox" checked={one} onChange={(e) => setOne(e.target.checked)}/> One person per supplier</label>
        {(q || grp !== "all" || co || one) && <button type="button" className="btn btn-sm" onClick={reset}>Reset filters</button>}
      </div>
      {!people ? <p className="ob-hint" role="status">Loading the database…</p> : !usable.length ? <p className="ob-hint">Nobody in the database has {channel === "email" ? "an e-mail address" : "a WhatsApp number"} yet. Add them in the Tracker Directory.</p> : <>
        <label className="ob-checks"><input type="checkbox" checked={shown.length > 0 && shown.every((p) => tick.includes(p.key) || taken.has(p.address))} onChange={(e) => setTick(e.target.checked ? [...new Set([...tick, ...shown.filter((p) => !taken.has(p.address)).map((p) => p.key)])] : tick.filter((k) => !shown.some((p) => p.key === k)))}/> Select all shown ({shown.length}{total > shown.length ? ` of ${total}, narrow the search` : ""})</label>
        {!shown.length ? <p className="ob-hint">Nobody matches. <button type="button" className="btn btn-sm" onClick={reset}>Reset filters</button></p> :
        <ul className="ob-people">{shown.map((p) => <li key={p.key}><label>
          <input type="checkbox" checked={tick.includes(p.key) || taken.has(p.address)} disabled={taken.has(p.address)} onChange={(e) => setTick(e.target.checked ? [...tick, p.key] : tick.filter((k) => k !== p.key))}/>
          <span><b>{p.name}</b><small>{p.company}{p.company ? " · " : ""}{p.role}{taken.has(p.address) ? " · added" : ""}</small></span><code>{channel === "email" ? p.address : "+" + p.address}</code></label></li>)}</ul>}
      </>}
      <div className="ob-row ob-picker-foot"><button type="button" className="ob-btn ob-btn-now" disabled={!tick.length} onClick={add}>Add {tick.length || ""} recipient{tick.length === 1 ? "" : "s"}</button><button type="button" className="btn btn-sm" onClick={() => setOpen(false)}>Close</button></div>
    </div>}
  </div>;
}
