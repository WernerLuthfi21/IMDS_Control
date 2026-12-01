"use client";
// Pick recipients from everything the app knows: the Supplier Directory (IMDS PICs / engineers with their position,
// marketing staff, supervisor, department head, GM, marketing director, vice president, president director, additional
// contacts — every number and e-mail in a cell), TMMIN PUD buyers, the supplier PIC e-mails used by Judgement, the
// IMDS-outstanding and Judgement follow-up lists (with their {fields}) and everyone messaged before.
// Simple first (search · supplier · role), details on demand (type, area, HQ country, buyer, WA community, addresses).
import { ImportList } from "./import-list";
import { useEffect, useMemo, useState } from "react";
import { Building2, ChevronDown, Database, Search, Users, X } from "lucide-react";
import { BUILTIN_BUYERS, COMPANY_INFO, PERSON_TITLES, phonesIn, type Directory } from "@/lib/followup/directory";
import { normalizeAddress, type QuickRecipient } from "@/lib/comm/quick";
import type { Channel } from "@/lib/outreach/templates";

type Source = "directory" | "buyer" | "supplier" | "imds" | "judgement" | "previous";
type Info = { code?: string; type?: string; region?: string; country?: string; buyer?: string; wa?: boolean; details?: [string, string][] };
type Person = { key: string; name: string; company: string; role: string; group: string; emails: string[]; phones: { label: string; number: string }[]; source: Source; info?: Info; values?: Record<string, string> };
type Row = Omit<Person, "emails" | "phones"> & { address: string; shown: string };

const ORDER = ["pic1", "pic2", "pic3", "staff", "spv", "dph", "gm", "md", "vp", "pd"];
const groupOf = (r: string) => (r.startsWith("pic") ? "pic" : ["vp", "pd"].includes(r) ? "top" : r);
const SOURCES = [["all", "Everyone"], ["imds", "IMDS outstanding"], ["judgement", "Judgement follow-up"], ["directory", "Supplier Directory"], ["buyer", "TMMIN buyers"], ["supplier", "Judgement PICs"], ["previous", "Sent before"]] as const;
const GROUPS: [string, string][] = [["pic", "IMDS PIC / engineer"], ["staff", "Marketing staff"], ["spv", "Supervisor"], ["dph", "Dept. head"], ["gm", "GM"], ["md", "Marketing director"], ["top", "VP / President"], ["buyer", "TMMIN buyer"], ["other", "Other"]];
const emailsIn = (s: unknown) => String(s || "").split(/[;,\s]+/).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));

let cache: Promise<Person[]> | null = null;
/** Every known address for a channel (one entry per number / e-mail), for matching imported lists by supplier. */
export async function knownContacts(channel: Channel): Promise<import("@/lib/outreach/import-list").Known[]> {
  const people = await loadPeople();
  return people.flatMap((p) => (channel === "email" ? p.emails : p.phones.map((x) => x.number)).map((a) => ({ name: p.name, company: p.company, role: p.role, group: p.group, address: normalizeAddress(channel, a) || "", values: p.values })).filter((k) => k.address));
}
/** One load per page view; every picker on the page shares it. */
function loadPeople(): Promise<Person[]> {
  if (cache) return cache;
  const get = (u: string) => fetch(u, { cache: "no-store", credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const list = (source: string) => fetch("/api/comm", { method: "POST", cache: "no-store", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "audience-preview", source }) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  cache = Promise.all([get("/api/imds-master/settings?key=directory"), get("/api/suppliers/contacts"), get("/api/comm"), list("imds"), list("judgement")]).then(([d, s, c, im, ju]) => {
    const out: Person[] = [], dir = (d?.value || {}) as Directory, infoByName = new Map<string, Info>();
    for (const [k, e] of Object.entries(dir.entries || {})) {
      const f = e.f || {};
      const info: Info = { code: e.code, type: e.type, region: f.region, country: f.hq_country, buyer: f.buyer, wa: f.wa_added === "1",
        details: COMPANY_INFO.filter(([key]) => f[key] && key !== "region" && key !== "hq_country").map(([key, label]) => [label, f[key]] as [string, string]) };
      infoByName.set(e.name.toUpperCase(), info);
      for (const r of ORDER) {
        const name = f[r + "_name"], email = f[r + "_email"], phone = f[r + "_phone"];
        if (!name && !email && !phone) continue;
        const title = PERSON_TITLES[r], pos = f[r + "_position"];
        out.push({ key: `d:${k}:${r}`, name: String(name || title), company: e.name, role: pos && r.startsWith("pic") ? `${title} · ${pos}` : title, group: groupOf(r), emails: emailsIn(email), phones: phonesIn(phone), source: "directory", info });
      }
      (e.x || []).forEach((x, i) => out.push({ key: `d:${k}:x${i}`, name: x.name || "Contact", company: e.name, role: x.position || "Additional contact", group: "other", emails: emailsIn(x.email), phones: phonesIn(x.phone), source: "directory", info }));
    }
    // TMMIN PUD buyers: the Directory's own list first, the built-in list for the rest.
    const suppliersOf = (b: string) => Object.values(dir.entries || {}).filter((e) => e.f?.buyer === b).length;
    for (const [short, b] of Object.entries({ ...BUILTIN_BUYERS, ...(dir.buyers || {}) }) as [string, { full?: string; email?: string; phone?: string }][]) {
      const builtin = BUILTIN_BUYERS[short];
      out.push({ key: "b:" + short, name: b.full || builtin?.full || short, company: "TMMIN · PUD", role: `Buyer (${short}) · ${suppliersOf(short)} supplier(s)`, group: "buyer", emails: emailsIn(b.email || builtin?.email), phones: phonesIn(b.phone), source: "buyer" });
    }
    for (const x of (s?.contacts || []) as { id: string; supplier_code: string; supplier_name: string | null; contact_name: string | null; email: string }[])
      out.push({ key: "s:" + x.id, name: x.contact_name || x.email, company: x.supplier_name || x.supplier_code, role: "Supplier PIC (" + x.supplier_code + ")", group: "pic", emails: emailsIn(x.email), phones: [], source: "supplier", info: infoByName.get(String(x.supplier_name || "").toUpperCase()) });
    for (const [src, j] of [["imds", im], ["judgement", ju]] as const) for (const x of (j?.contacts || []) as { id: string; name: string; email: string | null; phone: string | null; values: Record<string, string> }[])
      out.push({ key: src + ":" + x.id, name: x.name, company: x.values?.supplier || "", role: src === "imds" ? `${x.values?.count || "?"} open IMDS part(s)` : `${x.values?.count || "?"} Judgement record(s)`, group: "pic", emails: emailsIn(x.email), phones: x.phone ? [{ label: "", number: x.phone }] : [], source: src, values: x.values, info: infoByName.get(String(x.values?.supplier || "").toUpperCase()) });
    for (const x of (c?.contacts || []) as { id: string; name: string; email?: string; phone?: string; attributes?: Record<string, string> }[]) if (!String(x.id).includes(":test-"))
      out.push({ key: "c:" + x.id, name: x.name, company: x.attributes?.supplier || "", role: "Sent before", group: "other", emails: emailsIn(x.email), phones: x.phone ? [{ label: "", number: x.phone }] : [], source: "previous" });
    return out;
  });
  return cache;
}

const opts = (rows: Row[], pick: (r: Row) => string | undefined) => [...new Set(rows.map(pick).filter((v): v is string => Boolean(v)))].sort((a, b) => a.localeCompare(b));

export function RecipientPicker({ channel, value, onChange }: { channel: Channel; value: QuickRecipient[]; onChange: (v: QuickRecipient[]) => void }) {
  const [open, setOpen] = useState(false), [people, setPeople] = useState<Person[] | null>(null), [q, setQ] = useState(""), [src, setSrc] = useState<(typeof SOURCES)[number][0]>("all"), [tick, setTick] = useState<string[]>([]);
  const [roles, setRoles] = useState<string[]>([]), [co, setCo] = useState(""), [one, setOne] = useState(false), [view, setView] = useState<"people" | "supplier">("people");
  const [type, setType] = useState(""), [area, setArea] = useState(""), [country, setCountry] = useState(""), [buyer, setBuyer] = useState(""), [waOnly, setWaOnly] = useState(false), [openCo, setOpenCo] = useState("");
  useEffect(() => { if (!open || people) return; let on = true; loadPeople().then((p) => { if (on) setPeople(p); }); return () => { on = false; }; }, [open, people]);

  // One row per address: a cell with three numbers gives three rows (labelled "Aris", "Adi" when the cell says so).
  const usable = useMemo<Row[]>(() => (people || []).flatMap((p) => {
    const raw = channel === "email" ? p.emails.map((e) => ({ label: "", number: e })) : p.phones;
    return raw.map((x, i) => ({ ...p, key: p.key + "#" + i, name: x.label && raw.length > 1 ? x.label : p.name, address: normalizeAddress(channel, x.number) || "", shown: x.number })).filter((r) => r.address);
  }), [people, channel]);
  // "Everyone": one row per address; the lists a person is on are shown together and their {fields} merged.
  const inSrc = useMemo(() => {
    if (src !== "all") return usable.filter((p) => p.source === src);
    const by = new Map<string, Row>();
    for (const p of usable) {
      const o = by.get(p.address);
      if (!o) by.set(p.address, { ...p });
      else by.set(p.address, { ...o, company: o.company || p.company, info: o.info || p.info, role: o.role.split(" · ").includes(p.role) ? o.role : o.role + " · " + p.role, values: { ...(p.values || {}), ...(o.values || {}) }, group: o.group === "other" ? p.group : o.group });
    }
    return [...by.values()];
  }, [usable, src]);
  const counts = useMemo(() => Object.fromEntries(SOURCES.map(([k]) => [k, k === "all" ? new Set(usable.map((p) => p.address)).size : usable.filter((p) => p.source === k).length])), [usable]);
  const lists = { types: opts(inSrc, (r) => r.info?.type), areas: opts(inSrc, (r) => r.info?.region), countries: opts(inSrc, (r) => r.info?.country), buyers: opts(inSrc, (r) => r.info?.buyer), companies: opts(inSrc, (r) => r.company) };
  const more = [type, area, country, buyer, waOnly ? "1" : ""].filter(Boolean).length;
  let shown = inSrc.filter((p) => (!roles.length || roles.includes(p.group)) && (!co || p.company === co) && (!type || p.info?.type === type) && (!area || p.info?.region === area)
    && (!country || p.info?.country === country) && (!buyer || p.info?.buyer === buyer) && (!waOnly || p.info?.wa)
    && (!q || (p.name + " " + p.company + " " + p.role + " " + p.shown + " " + (p.info?.code || "")).toLowerCase().includes(q.toLowerCase())));
  if (one) { const seen = new Set<string>(); shown = shown.filter((p) => { const k = p.company || p.key; if (seen.has(k)) return false; seen.add(k); return true; }); }
  const total = shown.length; shown = shown.slice(0, 400);
  const taken = new Set(value.map((v) => v.address));
  const groups = useMemo(() => { const m = new Map<string, Row[]>(); for (const r of shown) { const k = r.company || "—"; m.set(k, [...(m.get(k) || []), r]); } return [...m]; }, [shown]);

  function add() {
    const pick = [...inSrc, ...usable].filter((p) => tick.includes(p.key) && !taken.has(p.address));
    const seen = new Set(taken), next = [...value];
    for (const p of pick) if (!seen.has(p.address)) { seen.add(p.address); next.push({ name: p.name, address: p.address, values: { supplier: p.company, ...(p.values || {}) } }); }
    onChange(next); setTick([]); setOpen(false);
  }
  const reset = () => { setQ(""); setRoles([]); setCo(""); setOne(false); setType(""); setArea(""); setCountry(""); setBuyer(""); setWaOnly(false); };
  const toggleAll = (rows: Row[], on: boolean) => setTick(on ? [...new Set([...tick, ...rows.filter((p) => !taken.has(p.address)).map((p) => p.key)])] : tick.filter((k) => !rows.some((p) => p.key === k)));
  const allOn = (rows: Row[]) => rows.length > 0 && rows.every((p) => tick.includes(p.key) || taken.has(p.address));
  const person = (p: Row) => <li key={p.key}><label>
    <input type="checkbox" checked={tick.includes(p.key) || taken.has(p.address)} disabled={taken.has(p.address)} onChange={(e) => setTick(e.target.checked ? [...tick, p.key] : tick.filter((k) => k !== p.key))}/>
    <span><b>{p.name}</b><small>{view === "people" && p.company ? p.company + " · " : ""}{p.role}{taken.has(p.address) ? " · added" : ""}</small></span><code>{channel === "email" ? p.address : "+" + p.address}</code></label></li>;

  return <div className="ob-picker">
    <div className="ob-row">
      <button type="button" className="ob-btn ob-btn-manual" aria-expanded={open} onClick={() => setOpen((v) => !v)}><Database size={14} aria-hidden="true"/>Pick from database</button>
      <ImportList channel={channel} onAdd={(list) => { const seen = new Set(value.map((v) => v.address)); onChange([...value, ...list.filter((r) => !seen.has(r.address) && seen.add(r.address))]); }}/>
      {value.length > 0 && <button type="button" className="btn btn-sm" onClick={() => onChange([])}>Clear {value.length}</button>}
    </div>
    {value.length > 0 && <ul className="ob-files" aria-label="Picked recipients">{value.map((v) => <li key={v.address}><span>{v.name}{v.values?.supplier ? " · " + v.values.supplier : ""}</span><small>{channel === "email" ? v.address : "+" + v.address}</small>
      <button type="button" aria-label={"Remove " + v.name} onClick={() => onChange(value.filter((x) => x.address !== v.address))}><X size={12}/></button></li>)}</ul>}
    {open && <div className="ob-picker-box" role="dialog" aria-label="Pick recipients from the database">
      <div className="ob-picker-head"><b>Pick from database</b>
        <div className="ob-seg" role="radiogroup" aria-label="View">
          <button type="button" role="radio" aria-checked={view === "people"} className={view === "people" ? "on" : ""} onClick={() => setView("people")}><Users size={13} aria-hidden="true"/>People</button>
          <button type="button" role="radio" aria-checked={view === "supplier"} className={view === "supplier" ? "on" : ""} onClick={() => setView("supplier")}><Building2 size={13} aria-hidden="true"/>By supplier</button>
        </div>
        <button type="button" className="btn btn-sm" aria-label="Close" onClick={() => setOpen(false)}><X size={14} aria-hidden="true"/></button></div>
      <div className="ob-seg ob-seg-scroll" role="radiogroup" aria-label="List">{SOURCES.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={src === k} className={src === k ? "on" : ""} onClick={() => { setSrc(k); setCo(""); }}>{l} <span className="ob-count">{people ? counts[k] : "…"}</span></button>)}</div>
      <div className="ob-picker-filters">
        <label className="ob-search ob-grow"><Search size={14} aria-hidden="true"/><input className="field" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, supplier, code, role, number…" aria-label="Search people"/></label>
        <select className="select-field" aria-label="Supplier" value={co} onChange={(e) => setCo(e.target.value)}><option value="">All suppliers ({lists.companies.length})</option>{lists.companies.map((c) => <option key={c}>{c}</option>)}</select>
      </div>
      <div className="ob-chips" role="group" aria-label="Role">{GROUPS.filter(([k]) => inSrc.some((p) => p.group === k)).map(([k, l]) => <button key={k} type="button" aria-pressed={roles.includes(k)} className={"ob-chip" + (roles.includes(k) ? " on" : "")} onClick={() => setRoles(roles.includes(k) ? roles.filter((x) => x !== k) : [...roles, k])}>{l} <span>{inSrc.filter((p) => p.group === k).length}</span></button>)}</div>
      <details className="ob-more ob-picker-more">
        <summary>More filters{more ? ` · ${more} on` : ""} <span className="ob-more-edit">type, area, HQ country, buyer, WA community</span></summary>
        <div className="ob-picker-filters">
          {lists.types.length > 0 && <select className="select-field" aria-label="Supplier type" value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{lists.types.map((v) => <option key={v}>{v}</option>)}</select>}
          {lists.areas.length > 0 && <select className="select-field" aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)}><option value="">All areas</option>{lists.areas.map((v) => <option key={v}>{v}</option>)}</select>}
          {lists.countries.length > 0 && <select className="select-field" aria-label="HQ country" value={country} onChange={(e) => setCountry(e.target.value)}><option value="">All HQ countries</option>{lists.countries.map((v) => <option key={v}>{v}</option>)}</select>}
          {lists.buyers.length > 0 && <select className="select-field" aria-label="PUD buyer" value={buyer} onChange={(e) => setBuyer(e.target.value)}><option value="">All buyers</option>{lists.buyers.map((v) => <option key={v}>{v}</option>)}</select>}
          <label className="ob-checks"><input type="checkbox" checked={waOnly} onChange={(e) => setWaOnly(e.target.checked)}/> In the IMDS WA community</label>
        </div>
      </details>
      <div className="ob-row">
        <label className="ob-checks"><input type="checkbox" checked={one} onChange={(e) => setOne(e.target.checked)}/> One person per supplier</label>
        {(q || roles.length || co || one || more) ? <button type="button" className="btn btn-sm" onClick={reset}>Reset filters</button> : null}
      </div>
      {!people ? <p className="ob-hint" role="status">Loading the database…</p> : !usable.length ? <p className="ob-hint">Nobody in the database has {channel === "email" ? "an e-mail address" : "a WhatsApp number"} yet. Import the supplier database in Tracker → Directory.</p> : <>
        <label className="ob-checks"><input type="checkbox" checked={allOn(shown)} onChange={(e) => toggleAll(shown, e.target.checked)}/> Select all shown ({shown.length}{total > shown.length ? ` of ${total}, narrow the search` : ""}{view === "supplier" ? ` · ${groups.length} supplier(s)` : ""})</label>
        {!shown.length ? <p className="ob-hint">Nobody matches. <button type="button" className="btn btn-sm" onClick={reset}>Reset filters</button></p>
          : view === "people" ? <ul className="ob-people">{shown.map(person)}</ul>
          : <ul className="ob-cos">{groups.map(([name, rows]) => { const i = rows.find((r) => r.info)?.info, isOpen = openCo === name; return <li key={name} className="ob-co">
            <div className="ob-co-head">
              <input type="checkbox" aria-label={"Select everyone at " + name} checked={allOn(rows)} onChange={(e) => toggleAll(rows, e.target.checked)}/>
              <button type="button" className="ob-co-name" aria-expanded={isOpen} onClick={() => setOpenCo(isOpen ? "" : name)}>
                <b>{name}</b>
                <small>{[i?.code, i?.type, i?.region, i?.country, i?.buyer ? "Buyer " + i.buyer : "", i?.wa ? "WA community" : ""].filter(Boolean).join(" · ")}</small>
                <span className="ob-count">{rows.length}</span><ChevronDown size={14} aria-hidden="true"/>
              </button>
            </div>
            {isOpen && i?.details && i.details.length > 0 && <dl className="ob-co-info">{i.details.map(([l, v]) => <div key={l}><dt>{l}</dt><dd>{v}</dd></div>)}</dl>}
            <ul className="ob-people">{rows.map(person)}</ul>
          </li>; })}</ul>}
      </>}
      <div className="ob-row ob-picker-foot"><button type="button" className="ob-btn ob-btn-now" disabled={!tick.length} onClick={add}>Add {tick.length || ""} recipient{tick.length === 1 ? "" : "s"}</button><button type="button" className="btn btn-sm" onClick={() => setOpen(false)}>Close</button></div>
    </div>}
  </div>;
}
