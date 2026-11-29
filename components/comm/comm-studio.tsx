"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { SettingsTabs } from "@/components/settings-tabs";
import type { Campaign, Channel, Contact, Content, FileRef, Limits, Schedule, TemplateRevision, VariableDef } from "@/lib/comm/types";

type Consent = { id: string; contact_id: string; channel: Channel; purpose: string; granted_at: string; source: string; evidence: string; revoked_at: string | null };
type FileRow = { id: string; version: number; name: string; mime: string; size: number; sha256: string; owner_contact_id: string | null; available: boolean };
type JobRow = { id: string; campaign_id: string; contact_id: string; channel: Channel; status: string; reason: string | null; attempts: number; updated_at: string; history: { at: string; status: string; basis: string }[] };
type RelayRow = { id: string; name: string; createdAt: string; lastSeen: string | null; connected: boolean; number: string; sentToday: number; dailyCap: number; version: string; qr: string | null };
type Caps = Record<Channel, { maxFiles: number; maxBytes: number; mimes: string[]; note: string }>;
type Data = {
  role: string; me: string; can: Record<string, boolean>; templates: { id: string; name: string; purpose: string; channel: Channel; archived_at: string | null; created_by: string }[];
  revisions: TemplateRevision[]; campaigns: (Campaign & { changed: string[]; version?: number })[]; contacts: Contact[]; consents: Consent[]; files: FileRow[]; jobs: JobRow[]; caps: Caps; provider: { whatsapp: boolean; worker: boolean; mode?: "relay" | "cloud" | "off"; relay?: { at: string; connected?: boolean; number?: string; sentToday?: number; dailyCap?: number } | null; relays?: RelayRow[] };
};
type Preview = { perRecipient: { contactId: string; name: string; address?: string; rendered: { subject?: string; body: string; footer?: string }; missing: { field: string; message: string }[]; files: string[]; fileError?: string; consent: boolean }[];
  slots: string[]; cost: { usd: number; withinCap: boolean }; channelWarning: string | null; problems: string[] };

const DEFAULT_LIMITS: Limits = { tz: "Asia/Jakarta", quiet: { from: "21:00", to: "07:00" }, skipDates: [], dailyCap: 300, perContactPerDay: 2, cooldownHours: 12, maxBatch: 50, costCapUsd: 25, unitCostUsd: 0 };
const blankContent = (ch: Channel): Content => ch === "email" ? { channel: "email", subject: "", body: "", footer: "", format: "text" } : { channel: "whatsapp", body: "", params: [], header: { type: "NONE" }, footer: "", buttons: [] };
const fileRef = (f: FileRow): FileRef => ({ id: f.id, version: f.version, name: f.name, mime: f.mime, size: f.size, sha256: f.sha256, ownerContactId: f.owner_contact_id || undefined });
const DRAFT_KEY = "comm-campaign-draft";

async function call(body: unknown) {
  const res = await fetch("/api/comm", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || "HTTP " + res.status);
  return j;
}

/** Line diff for "compare with the previous revision": − removed, + added. */
function diff(a: string, b: string) {
  const x = a.split("\n"), y = b.split("\n"), out: { t: " " | "-" | "+"; s: string }[] = [];
  let i = 0, j = 0;
  while (i < x.length || j < y.length) {
    if (x[i] === y[j]) { out.push({ t: " ", s: x[i] }); i++; j++; }
    else if (j < y.length && !x.slice(i).includes(y[j])) { out.push({ t: "+", s: y[j++] }); }
    else if (i < x.length) out.push({ t: "-", s: x[i++] });
  }
  return out;
}
const contentText = (c: Content) => c.channel === "email" ? `Subject: ${c.subject}\n${c.body}\n${c.footer || ""}` : `${c.header?.type !== "NONE" ? "Header: " + (c.header?.text || c.header?.type) + "\n" : ""}${c.body}\nParams: ${c.params.join(", ")}\n${c.footer || ""}`;

export function CommStudio() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [loadedAt, setLoadedAt] = useState(0);
  useEffect(() => {
    let live = true;
    fetch("/api/comm", { cache: "no-store" }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "HTTP " + r.status); if (live) { setData(j); setError(""); setLoadedAt(Date.now()); } })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [tick]);
  const load = useCallback(async () => { setTick((t) => t + 1); }, []);
  if (error && !data) return <div className="simple-card comm-pad" role="alert"><b>Communications could not load.</b> <span>{error}</span> <button type="button" className="btn btn-sm" onClick={() => void load()}>Retry</button></div>;
  if (!data) return <p role="status" className="muted">Loading communications…</p>;
  return <>
    <div className="comm-state" role="status">
      <span className={"status " + (data.provider.worker ? "status-green" : "status-gray")}>Worker {data.provider.worker ? "on" : "off"}</span>
      {data.provider.mode === "relay" ? (() => { const r = data.provider.relay, mins = r ? Math.round((loadedAt - Date.parse(r.at)) / 60000) : null, live = Boolean(r?.connected) && mins != null && mins <= 12;
        return <span className={"status " + (live ? "status-green" : "status-amber")} title="IMDS WA Relay on your PC (tools/wa-relay)">WhatsApp relay {live ? `connected · ${r?.number || ""} · ${r?.sentToday ?? 0}/${r?.dailyCap ?? "?"} today` : r ? `not connected · last seen ${mins} min ago` : "not started yet — run tools/wa-relay on the PC"}</span>; })()
        : <span className={"status " + (data.provider.whatsapp ? "status-green" : "status-amber")}>WhatsApp {data.provider.mode === "cloud" ? "Cloud API configured" : "sender not configured — jobs stay queued"}</span>}
      <span className="muted small">Role: {data.role}. Approval needs a second person.</span>
    </div>
    <SettingsTabs compact syncHash label="Communication sections" tabs={[
      { id: "relay", label: "WhatsApp relay", hint: "Set up in 3 steps", content: <RelaySetup data={data} reload={load}/> },
      { id: "campaigns", label: "Campaigns", hint: "Audience, schedule, approval", content: <Campaigns data={data} reload={load}/> },
      { id: "templates", label: "Templates", hint: "Versions and approval", content: <Templates data={data} reload={load}/> },
      { id: "contacts", label: "Contacts & consent", hint: "Per channel and purpose", content: <Contacts data={data} reload={load}/> },
      { id: "files", label: "Files", hint: "Shared and personal", content: <Files data={data} reload={load}/> },
      { id: "activity", label: "Activity", hint: "Jobs and status basis", content: <Activity data={data}/> },
    ]}/>
  </>;
}

function Templates({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const [tid, setTid] = useState<string>("");
  const [form, setForm] = useState<{ name: string; purpose: string; channel: Channel; language: string; category: string; content: Content; variables: VariableDef[]; provider: { name: string; status: string } }>({ name: "", purpose: "", channel: "email", language: "en", category: "UTILITY", content: blankContent("email"), variables: [], provider: { name: "", status: "not_submitted" } });
  const [msg, setMsg] = useState<{ k: "ok" | "err"; t: string } | null>(null);
  const [cmp, setCmp] = useState<string>("");
  const revs = data.revisions.filter((r) => r.templateId === tid).sort((a, b) => b.rev - a.rev);
  const tpl = data.templates.find((t) => t.id === tid);
  function open(id: string, revId?: string) {
    setTid(id); setMsg(null);
    const t = data.templates.find((x) => x.id === id)!, list = data.revisions.filter((r) => r.templateId === id).sort((a, b) => b.rev - a.rev), r = (revId && list.find((x) => x.id === revId)) || list[0];
    setForm({ name: t.name, purpose: t.purpose, channel: t.channel, language: r?.language || "en", category: r?.category || "UTILITY", content: r?.content || blankContent(t.channel), variables: r?.variables || [], provider: { name: r?.provider?.name || "", status: r?.provider?.status || "not_submitted" } });
  }
  const sampleVals = Object.fromEntries(form.variables.map((v) => [v.key, v.sample]).concat([["name", "Rina (sample)"]]));
  const c = form.content;
  const previewText = c.channel === "email" ? (c.subject + "\n\n" + c.body).replace(/\{([a-z0-9_]+)\}/gi, (m, k) => sampleVals[k] ?? m) : c.body.replace(/\{\{(\d+)\}\}/g, (m, n) => sampleVals[c.params[Number(n) - 1]] ?? m);
  async function save() {
    try { const j = await call({ action: "save-revision", templateId: tid || undefined, name: form.name, purpose: form.purpose, channel: form.channel, language: form.language, category: form.channel === "whatsapp" ? form.category : null, content: form.content, variables: form.variables });
      setTid(j.templateId); setMsg({ k: j.problems?.length ? "err" : "ok", t: j.problems?.length ? "Saved as draft rev " + j.rev + ". Fix before approval: " + j.problems.join(" ") : "Saved as draft rev " + j.rev + "." }); await reload();
    } catch (e) { setMsg({ k: "err", t: (e as Error).message }); }
  }
  async function act(body: Record<string, unknown>, ok: string) { try { await call(body); setMsg({ k: "ok", t: ok }); await reload(); } catch (e) { setMsg({ k: "err", t: (e as Error).message }); } }
  const prev = revs.find((r) => r.id === cmp);
  return <div className="comm-split">
    <section className="simple-card comm-pad" aria-label="Templates">
      <div className="comm-row"><h2>Templates</h2>{data.can.compose && <button type="button" className="btn btn-sm" onClick={() => { setTid(""); setForm({ name: "", purpose: "", channel: "email", language: "en", category: "UTILITY", content: blankContent("email"), variables: [], provider: { name: "", status: "not_submitted" } }); }}>New template</button>}</div>
      <ul className="comm-list">{data.templates.filter((t) => !t.archived_at).map((t) => { const top = data.revisions.filter((r) => r.templateId === t.id).sort((a, b) => b.rev - a.rev)[0];
        return <li key={t.id}><button type="button" className={"comm-item" + (t.id === tid ? " on" : "")} aria-pressed={t.id === tid} onClick={() => open(t.id)}><b>{t.name}</b><span className="muted small">{t.channel} · {t.purpose} · rev {top?.rev ?? "—"} {top?.status}</span></button></li>; })}</ul>
    </section>
    <section className="simple-card comm-pad" aria-label="Template editor">
      <h2>{tid ? tpl?.name : "New template"}</h2>
      <div className="comm-grid">
        <label className="comm-f">Name<input className="field" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} disabled={Boolean(tid)}/></label>
        <label className="comm-f">Purpose<input className="field" value={form.purpose} placeholder="training-invitation" onChange={(e) => setForm({ ...form, purpose: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} disabled={Boolean(tid)}/></label>
        <label className="comm-f">Channel<select className="select-field" value={form.channel} disabled={Boolean(tid)} onChange={(e) => { const ch = e.target.value as Channel; setForm({ ...form, channel: ch, content: blankContent(ch) }); }}><option value="email">E-mail</option><option value="whatsapp">WhatsApp</option></select></label>
        <label className="comm-f">Language<input className="field" value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })}/></label>
        {form.channel === "whatsapp" && <label className="comm-f">Category<select className="select-field" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}><option>UTILITY</option><option>MARKETING</option></select></label>}
      </div>
      {c.channel === "email" ? <>
        <label className="comm-f">Subject<input className="field" value={c.subject} onChange={(e) => setForm({ ...form, content: { ...c, subject: e.target.value } })}/></label>
        <label className="comm-f">Message<textarea className="textarea-field comm-ta" rows={8} value={c.body} onChange={(e) => setForm({ ...form, content: { ...c, body: e.target.value } })}/></label>
        <label className="comm-f">Footer / signature<textarea className="textarea-field comm-ta" rows={3} value={c.footer || ""} onChange={(e) => setForm({ ...form, content: { ...c, footer: e.target.value } })}/></label>
        <label className="comm-f">Format<select className="select-field" value={c.format} onChange={(e) => setForm({ ...form, content: { ...c, format: e.target.value as "text" } })}><option value="text">Plain text</option><option value="basic-html">Basic formatting (bold, lists)</option></select></label>
      </> : <>
        <p className="muted small">WhatsApp template components (Cloud API): header (text, document or image), body with {"{{1}}…{{n}}"}, footer (≤ 60 chars), up to 10 buttons. Each revision must be approved in WhatsApp Manager before scheduling.</p>
        <label className="comm-f">Header<select className="select-field" value={c.header?.type || "NONE"} onChange={(e) => setForm({ ...form, content: { ...c, header: { ...c.header, type: e.target.value as "NONE" } } })}><option value="NONE">None</option><option value="TEXT">Text</option><option value="DOCUMENT">Document (PDF)</option><option value="IMAGE">Image</option></select></label>
        {c.header?.type === "TEXT" && <label className="comm-f">Header text<input className="field" value={c.header.text || ""} onChange={(e) => setForm({ ...form, content: { ...c, header: { type: "TEXT", text: e.target.value } } })}/></label>}
        <label className="comm-f">Body<textarea className="textarea-field comm-ta" rows={6} value={c.body} onChange={(e) => setForm({ ...form, content: { ...c, body: e.target.value } })}/></label>
        <label className="comm-f">Parameters in order (variable keys, comma-separated)<input className="field" value={c.params.join(", ")} onChange={(e) => setForm({ ...form, content: { ...c, params: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) } })}/></label>
        <label className="comm-f">Footer<input className="field" maxLength={60} value={c.footer || ""} onChange={(e) => setForm({ ...form, content: { ...c, footer: e.target.value } })}/></label>
        <label className="comm-f">Buttons (quick replies, one per line)<textarea className="textarea-field comm-ta" rows={2} value={(c.buttons || []).map((b) => b.text).join("\n")} onChange={(e) => setForm({ ...form, content: { ...c, buttons: e.target.value.split("\n").filter(Boolean).slice(0, 10).map((text) => ({ type: "QUICK_REPLY" as const, text })) } })}/></label>
      </>}
      <fieldset className="comm-fs"><legend>Variables</legend>
        <div className="comm-tbl"><table className="register-table"><thead><tr><th scope="col">Key</th><th scope="col">Label</th><th scope="col">Required</th><th scope="col">Sample</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead><tbody>
          {form.variables.map((v, i) => <tr key={i}>{(["key", "label"] as const).map((k) => <td key={k}><input className="field" aria-label={k + " " + (i + 1)} value={v[k]} onChange={(e) => { const n = [...form.variables]; n[i] = { ...v, [k]: k === "key" ? e.target.value.replace(/[^a-z0-9_]/gi, "_").toLowerCase() : e.target.value }; setForm({ ...form, variables: n }); }}/></td>)}
            <td><input type="checkbox" aria-label={"Required " + (i + 1)} checked={v.required} onChange={(e) => { const n = [...form.variables]; n[i] = { ...v, required: e.target.checked }; setForm({ ...form, variables: n }); }}/></td>
            <td><input className="field" aria-label={"Sample " + (i + 1)} value={v.sample} onChange={(e) => { const n = [...form.variables]; n[i] = { ...v, sample: e.target.value }; setForm({ ...form, variables: n }); }}/></td>
            <td><button type="button" className="btn btn-sm" onClick={() => setForm({ ...form, variables: form.variables.filter((_, j) => j !== i) })}>Remove</button></td></tr>)}
        </tbody></table></div>
        <button type="button" className="btn btn-sm" onClick={() => setForm({ ...form, variables: [...form.variables, { key: "", label: "", required: true, sample: "" }] })}>+ Variable</button>
      </fieldset>
      <h3>Preview with sample values</h3><pre className="comm-bubble" aria-label="Template preview">{previewText}</pre>
      <div className="comm-row">
        {data.can.compose && <button type="button" className="btn btn-primary" onClick={() => void save()}>Save draft</button>}
        {revs[0] && revs[0].status === "draft" && data.can.approve && <button type="button" className="btn" disabled={revs[0].createdBy === data.me} title={revs[0].createdBy === data.me ? "You wrote this revision; a second person approves it." : undefined} onClick={() => void act({ action: "approve-revision", revisionId: revs[0].id }, "Revision approved.")}>Approve rev {revs[0].rev}</button>}
        {tid && data.can.compose && <button type="button" className="btn" onClick={() => void act({ action: "duplicate-template", templateId: tid }, "Duplicated.")}>Duplicate</button>}
        {tid && data.can.compose && <button type="button" className="btn" onClick={() => void act({ action: "archive-template", templateId: tid }, "Archived.")}>Archive</button>}
      </div>
      {msg && <p role={msg.k === "err" ? "alert" : "status"} className={msg.k === "err" ? "comm-err" : "comm-ok"}>{msg.t}</p>}
      {revs.length > 0 && <fieldset className="comm-fs"><legend>Revisions</legend>
        <ul className="comm-list">{revs.map((r) => <li key={r.id} className="comm-row"><span>rev {r.rev} · {r.status}{r.provider ? ` · WhatsApp ${r.provider.status}${r.provider.reason ? " (" + r.provider.reason + ")" : ""}` : ""}</span>
          <button type="button" className="btn btn-sm" onClick={() => setCmp(cmp === r.id ? "" : r.id)} aria-pressed={cmp === r.id}>Compare with editor</button>
          <button type="button" className="btn btn-sm" onClick={() => open(tid, r.id)}>Restore into editor</button>
          {form.channel === "whatsapp" && data.can.send && <button type="button" className="btn btn-sm" onClick={() => { const name = window.prompt("Template name in WhatsApp Manager", r.provider?.name || ""); const st = name ? window.prompt("Provider status: pending, approved, rejected or paused", r.provider?.status || "pending") : null; if (name && st) void act({ action: "set-provider-status", revisionId: r.id, name, status: st, reason: st === "rejected" ? window.prompt("Rejection reason") || "" : undefined }, "Provider status recorded."); }}>Provider status…</button>}
        </li>)}</ul>
        {prev && <pre className="comm-diff" aria-label="Changes from the selected revision to the editor">{diff(contentText(prev.content), contentText(form.content)).map((l, i) => <span key={i} className={"d" + (l.t === "+" ? "a" : l.t === "-" ? "r" : "")}>{l.t} {l.s}{"\n"}</span>)}</pre>}
      </fieldset>}
    </section>
  </div>;
}

function Campaigns({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const empty = (): Partial<Campaign> & { version?: number } => ({ name: "", purpose: "", channel: "email", language: "en", sender: "", audience: { contactIds: [] }, sharedFiles: [], personalFiles: {}, schedule: { kind: "once", at: "" }, limits: DEFAULT_LIMITS, values: {} });
  const [form, setForm] = useState<Partial<Campaign> & { version?: number }>(() => { try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "null") || empty(); } catch { return empty(); } });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [msg, setMsg] = useState<{ k: "ok" | "err"; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(form)); } catch { /* storage unavailable */ } }, [form]);
  const approvedRevs = data.revisions.filter((r) => { const t = data.templates.find((x) => x.id === r.templateId); return t && t.channel === form.channel && (r.status === "approved" || r.status === "draft"); });
  const latestFiles = useMemo(() => { const m = new Map<string, FileRow>(); data.files.forEach((f) => { if (!m.has(f.id) || m.get(f.id)!.version < f.version) m.set(f.id, f); }); return [...m.values()]; }, [data.files]);
  const consentOk = (id: string) => data.consents.some((x) => x.contact_id === id && x.channel === form.channel && x.purpose === form.purpose && !x.revoked_at);
  const set = (p: Partial<Campaign>) => { setForm((f) => ({ ...f, ...p })); setPreview(null); };
  const lim = form.limits || DEFAULT_LIMITS, sch = (form.schedule || { kind: "once", at: "" }) as Schedule;
  async function run(body: Record<string, unknown>, ok: string, after?: (j: Record<string, unknown>) => void) {
    if (busy) return; setBusy(true); setMsg(null);
    try { const j = await call(body); after?.(j); setMsg({ k: "ok", t: ok }); await reload(); } catch (e) { setMsg({ k: "err", t: (e as Error).message }); } finally { setBusy(false); }
  }
  const cur = data.campaigns.find((c) => c.id === form.id);
  return <div className="comm-split">
    <section className="simple-card comm-pad" aria-label="Campaign list">
      <div className="comm-row"><h2>Campaigns</h2>{data.can.compose && <button type="button" className="btn btn-sm" onClick={() => { setForm(empty()); setPreview(null); }}>New campaign</button>}</div>
      <ul className="comm-list">{data.campaigns.map((c) => <li key={c.id}><button type="button" className={"comm-item" + (c.id === form.id ? " on" : "")} aria-pressed={c.id === form.id} onClick={() => { setForm({ ...c }); setPreview(null); setMsg(null); }}>
        <b>{c.name}</b><span className="muted small">{c.channel} · {c.purpose} · <span className="comm-status">{c.status}</span>{c.approval && c.changed.length ? <span className="status status-amber"> changed: {c.changed.join(", ")}</span> : null}</span></button></li>)}</ul>
    </section>
    <section className="simple-card comm-pad" aria-label="Campaign editor">
      <h2>{form.id ? form.name : "New campaign"}</h2>
      {cur?.approval && cur.changed.length > 0 && <p className="comm-err" role="status">Changed since approval: <b>{cur.changed.join(", ")}</b>. These parts need a new approval; queued messages from the old version are cancelled, never sent.</p>}
      <div className="comm-grid">
        <label className="comm-f">Name<input className="field" value={form.name || ""} onChange={(e) => set({ name: e.target.value })}/></label>
        <label className="comm-f">Purpose (consent is per purpose)<input className="field" value={form.purpose || ""} placeholder="training-invitation" onChange={(e) => set({ purpose: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })}/></label>
        <label className="comm-f">Channel<select className="select-field" value={form.channel} onChange={(e) => set({ channel: e.target.value as Channel, revisionId: undefined, templateId: undefined })}><option value="email">E-mail</option><option value="whatsapp">WhatsApp (official provider)</option></select></label>
        <label className="comm-f">Sender<input className="field" value={form.sender || ""} onChange={(e) => set({ sender: e.target.value })}/></label>
        <label className="comm-f">Template revision<select className="select-field" value={form.revisionId || ""} onChange={(e) => { const r = data.revisions.find((x) => x.id === e.target.value); set({ revisionId: r?.id, templateId: r?.templateId, language: r?.language || "en" }); }}>
          <option value="">Choose…</option>{approvedRevs.map((r) => <option key={r.id} value={r.id}>{data.templates.find((t) => t.id === r.templateId)?.name} · rev {r.rev} · {r.status}{r.provider ? " · WA " + r.provider.status : ""}</option>)}</select></label>
      </div>
      <fieldset className="comm-fs"><legend>Audience ({form.audience?.contactIds.length || 0})</legend>
        <div className="comm-checks">{data.contacts.map((p) => <label key={p.id} className="comm-check"><input type="checkbox" checked={form.audience?.contactIds.includes(p.id) || false} onChange={(e) => set({ audience: { contactIds: e.target.checked ? [...(form.audience?.contactIds || []), p.id] : (form.audience?.contactIds || []).filter((x) => x !== p.id) } })}/>
          {p.name} <span className="muted small">{form.channel === "email" ? p.email || "no e-mail" : p.phone || "no number"}</span> <span className={"status " + (consentOk(p.id) ? "status-green" : "status-red")}>{consentOk(p.id) ? "consent" : "no consent"}</span></label>)}</div>
      </fieldset>
      <fieldset className="comm-fs"><legend>Files</legend>
        <p className="muted small">{data.caps[form.channel || "email"].note}</p>
        {latestFiles.filter((f) => !f.owner_contact_id).map((f) => <label key={f.id} className="comm-check"><input type="checkbox" checked={(form.sharedFiles || []).some((x) => x.id === f.id)} onChange={(e) => set({ sharedFiles: e.target.checked ? [...(form.sharedFiles || []).filter((x) => x.id !== f.id), fileRef(f)] : (form.sharedFiles || []).filter((x) => x.id !== f.id) })}/> {f.name} <span className="muted small">v{f.version} · shared</span></label>)}
        {(form.sharedFiles || []).filter((s) => latestFiles.some((f) => f.id === s.id && f.version > s.version)).map((s) => <p key={s.id} className="comm-err small">A newer version of {s.name} exists (this campaign uses v{s.version}). Tick it again to use the newest.</p>)}
        {(form.audience?.contactIds || []).map((id) => { const own = latestFiles.filter((f) => f.owner_contact_id === id); if (!own.length) return null; const p = data.contacts.find((x) => x.id === id);
          return <label key={id} className="comm-f">Personal file for {p?.name}<select className="select-field" value={form.personalFiles?.[id]?.id || ""} onChange={(e) => { const f = own.find((x) => x.id === e.target.value); const pf = { ...(form.personalFiles || {}) }; if (f) pf[id] = fileRef(f); else delete pf[id]; set({ personalFiles: pf }); }}><option value="">None</option>{own.map((f) => <option key={f.id} value={f.id}>{f.name} v{f.version}</option>)}</select></label>; })}
      </fieldset>
      <fieldset className="comm-fs"><legend>Campaign values</legend>
        {Object.entries(form.values || {}).map(([k, v]) => <div key={k} className="comm-row"><code>{k}</code><input className="field" aria-label={"Value " + k} value={v} onChange={(e) => set({ values: { ...form.values, [k]: e.target.value } })}/><button type="button" className="btn btn-sm" onClick={() => { const n = { ...form.values }; delete n[k]; set({ values: n }); }}>Remove</button></div>)}
        <button type="button" className="btn btn-sm" onClick={() => { const k = window.prompt("Value name (e.g. venue, training_start)"); if (k) set({ values: { ...form.values, [k.replace(/[^a-z0-9_]/gi, "_").toLowerCase()]: "" } }); }}>+ Value</button>
      </fieldset>
      <fieldset className="comm-fs"><legend>Schedule ({lim.tz})</legend>
        <label className="comm-f">Type<select className="select-field" value={sch.kind} onChange={(e) => set({ schedule: e.target.value === "once" ? { kind: "once", at: "" } : e.target.value === "relative" ? { kind: "relative", to: "training_start", offsetHours: -24 } : { kind: "recurring", rrule: { freq: "weekly", byDay: [1], hour: 9, minute: 0 } } })}><option value="once">Once</option><option value="relative">Relative to a value (e.g. H-1)</option><option value="recurring">Recurring</option></select></label>
        {sch.kind === "once" && <label className="comm-f">At (UTC ISO)<input className="field" value={sch.at} placeholder="2026-12-02T02:00:00Z" onChange={(e) => set({ schedule: { kind: "once", at: e.target.value } })}/></label>}
        {sch.kind === "relative" && <div className="comm-grid"><label className="comm-f">Value<input className="field" value={sch.to} onChange={(e) => set({ schedule: { ...sch, to: e.target.value } })}/></label><label className="comm-f">Offset hours<input className="field" type="number" value={sch.offsetHours} onChange={(e) => set({ schedule: { ...sch, offsetHours: Number(e.target.value) } })}/></label></div>}
        {sch.kind === "recurring" && <div className="comm-grid"><label className="comm-f">Days (0=Sun…6=Sat)<input className="field" value={(sch.rrule.byDay || []).join(",")} onChange={(e) => set({ schedule: { ...sch, rrule: { ...sch.rrule, byDay: e.target.value.split(",").map(Number).filter((n) => n >= 0 && n <= 6) } } })}/></label><label className="comm-f">Hour<input className="field" type="number" min={0} max={23} value={sch.rrule.hour} onChange={(e) => set({ schedule: { ...sch, rrule: { ...sch.rrule, hour: Number(e.target.value) } } })}/></label></div>}
        <div className="comm-grid">
          <label className="comm-f">Quiet from<input className="field" value={lim.quiet?.from || ""} onChange={(e) => set({ limits: { ...lim, quiet: { from: e.target.value, to: lim.quiet?.to || "07:00" } } })}/></label>
          <label className="comm-f">Quiet to<input className="field" value={lim.quiet?.to || ""} onChange={(e) => set({ limits: { ...lim, quiet: { from: lim.quiet?.from || "21:00", to: e.target.value } } })}/></label>
          <label className="comm-f">Skip dates (YYYY-MM-DD, comma)<input className="field" value={lim.skipDates.join(",")} onChange={(e) => set({ limits: { ...lim, skipDates: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) } })}/></label>
          {(["dailyCap", "perContactPerDay", "cooldownHours", "maxBatch", "costCapUsd", "unitCostUsd"] as const).map((k) => <label key={k} className="comm-f">{({ dailyCap: "Daily cap", perContactPerDay: "Per contact / day", cooldownHours: "Cooldown (h, all channels)", maxBatch: "Max batch", costCapUsd: "Cost cap (USD)", unitCostUsd: "Unit price (USD)" })[k]}<input className="field" type="number" step="any" min={0} value={lim[k]} onChange={(e) => set({ limits: { ...lim, [k]: Number(e.target.value) } })}/></label>)}
        </div>
      </fieldset>
      <div className="comm-row comm-actions">
        {data.can.compose && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run({ action: "save-campaign", campaign: form, baseVersion: form.version }, "Campaign saved as draft.", (j) => setForm((f) => ({ ...f, id: String(j.id), version: Number(j.version), status: "draft" })))}>Save draft</button>}
        <button type="button" className="btn" disabled={busy || !form.revisionId} onClick={() => void call({ action: "preview", campaign: form }).then((p) => { setPreview(p); setMsg(null); }, (e) => setMsg({ k: "err", t: (e as Error).message }))}>Preview per recipient</button>
        {form.id && cur?.status === "draft" && data.can.approve && <button type="button" className="btn" disabled={busy || cur.createdBy === data.me} title={cur.createdBy === data.me ? "A second person approves." : undefined} onClick={() => void run({ action: "approve-campaign", id: form.id }, "Campaign approved.")}>Approve</button>}
        {form.id && (cur?.status === "approved" || cur?.status === "paused") && data.can.schedule && <button type="button" className="btn" disabled={busy} onClick={() => void run({ action: cur.status === "paused" ? "resume" : "activate", id: form.id }, "Scheduled.")}>{cur.status === "paused" ? "Resume" : "Activate schedule"}</button>}
        {form.id && cur?.status === "active" && data.can.stop && <button type="button" className="btn" disabled={busy} onClick={() => void run({ action: "pause", id: form.id }, "Paused.")}>Pause</button>}
        {form.id && cur && !["stopped", "draft"].includes(cur.status) && data.can.stop && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => { if (window.confirm("Stop this campaign? Queued messages are cancelled.")) void run({ action: "stop", id: form.id }, "Stopped."); }}>Stop</button>}
      </div>
      {msg && <p role={msg.k === "err" ? "alert" : "status"} className={msg.k === "err" ? "comm-err" : "comm-ok"}>{msg.t}</p>}
      {preview && <section aria-label="Preview per recipient" className="comm-preview">
        <p className="small">Next sends: {preview.slots.length ? preview.slots.map((s) => new Date(s).toLocaleString("en-GB", { timeZone: lim.tz })).join(" · ") : "none in the next year"} · Estimated cost USD {preview.cost.usd} per run {preview.cost.withinCap ? "" : "(over the cap)"}</p>
        {preview.channelWarning && <p className="comm-err" role="alert">{preview.channelWarning}</p>}
        {preview.problems.map((p) => <p key={p} className="comm-err">{p}</p>)}
        {preview.perRecipient.map((r) => <article key={r.contactId} className="comm-rec">
          <h3>{r.name} <span className="muted small">{r.address || "no address"}</span> {!r.consent && <span className="status status-red">no consent → skipped</span>}</h3>
          {r.missing.map((m) => <p key={m.field} className="comm-err small">Missing <code>{m.field}</code>: {m.message}</p>)}
          {r.fileError && <p className="comm-err small">{r.fileError}</p>}
          {r.rendered.subject && <p><b>{r.rendered.subject}</b></p>}
          <pre className="comm-bubble">{r.rendered.body}{r.rendered.footer ? "\n\n" + r.rendered.footer : ""}</pre>
          <p className="muted small">Files: {r.files.join(", ") || "none"}</p>
        </article>)}
      </section>}
    </section>
  </div>;
}

function Contacts({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const [c, setC] = useState({ id: "", name: "", email: "", phone: "", attrs: "" });
  const [cs, setCs] = useState({ contactId: "", channel: "email" as Channel, purpose: "", source: "", evidence: "" });
  const [msg, setMsg] = useState<{ k: "ok" | "err"; t: string } | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [bulk, setBulk] = useState({ channel: "whatsapp" as Channel, purpose: "imds-followup", source: "", evidence: "" });
  const [busy, setBusy] = useState(false);
  async function run(body: Record<string, unknown>, ok: string | ((j: Record<string, unknown>) => string)) { if (busy) return; setBusy(true); try { const j = await call(body); setMsg({ k: "ok", t: typeof ok === "string" ? ok : ok(j) }); await reload(); } catch (e) { setMsg({ k: "err", t: (e as Error).message }); } finally { setBusy(false); } }
  return <section className="simple-card comm-pad" aria-label="Contacts and consent">
    <p className="muted small">Consent is recorded per channel and purpose, with its source and evidence. Membership of a WhatsApp group or community is not consent. Revoked consent stops queued messages before they leave.</p>
    {data.can.consent && <div className="comm-row comm-actions">
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run({ action: "import-imds" }, (j) => `${j.suppliers} IMDS supplier(s) with outstanding parts imported · ${j.withNumber} with a WhatsApp number${(j.noNumber as string[])?.length ? " · no number: " + (j.noNumber as string[]).slice(0, 5).join(", ") + ((j.noNumber as string[]).length > 5 ? "…" : "") : ""}. Record consent next.`)}>Import IMDS suppliers from Tracker + Directory</button>
      <span className="muted small">Refreshed again automatically before every IMDS campaign run.</span>
    </div>}
    {data.can.consent && sel.length > 0 && <fieldset className="comm-fs"><legend>Record consent for {sel.length} selected</legend>
      <div className="comm-grid">
        <label className="comm-f">Channel<select className="select-field" value={bulk.channel} onChange={(e) => setBulk({ ...bulk, channel: e.target.value as Channel })}><option value="whatsapp">WhatsApp</option><option value="email">E-mail</option></select></label>
        <label className="comm-f">Purpose<input className="field" value={bulk.purpose} onChange={(e) => setBulk({ ...bulk, purpose: e.target.value })}/></label>
        <label className="comm-f">Source<input className="field" value={bulk.source} placeholder="IMDS kick-off meeting" onChange={(e) => setBulk({ ...bulk, source: e.target.value })}/></label>
        <label className="comm-f">Evidence<input className="field" value={bulk.evidence} placeholder="Minutes / supplier reply / signed form" onChange={(e) => setBulk({ ...bulk, evidence: e.target.value })}/></label>
      </div>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run({ action: "bulk-consent", contactIds: sel, ...bulk }, (j) => `Consent recorded for ${j.recorded} contact(s).`).then(() => setSel([]))}>Record consent for {sel.length}</button>
    </fieldset>}
    <div className="table-scroll"><div><table className="register-table"><thead><tr>{data.can.consent && <th scope="col"><input type="checkbox" aria-label="Select all contacts" checked={sel.length > 0 && sel.length === data.contacts.length} onChange={(e) => setSel(e.target.checked ? data.contacts.map((p) => p.id) : [])}/></th>}<th scope="col">Contact</th><th scope="col">E-mail</th><th scope="col">WhatsApp</th><th scope="col">Consent</th></tr></thead><tbody>
      {data.contacts.map((p) => <tr key={p.id}>{data.can.consent && <td><input type="checkbox" aria-label={"Select " + p.name} checked={sel.includes(p.id)} onChange={(e) => setSel((x) => (e.target.checked ? [...x, p.id] : x.filter((y) => y !== p.id)))}/></td>}<th scope="row">{p.name}{p.attributes?.supplier && p.attributes.supplier !== p.name ? <div className="small">{p.attributes.supplier} · {p.attributes.count} part(s)</div> : null}<div className="muted small">{p.id}</div></th><td>{p.email || "—"}</td><td>{p.phone ? "+" + p.phone : "—"}</td>
        <td>{data.consents.filter((x) => x.contact_id === p.id).map((x) => <div key={x.id} className="comm-row small"><span className={"status " + (x.revoked_at ? "status-gray" : "status-green")}>{x.channel} · {x.purpose}{x.revoked_at ? " · revoked" : ""}</span><span className="muted">{x.source}</span>{!x.revoked_at && data.can.consent && <button type="button" className="btn btn-sm" onClick={() => void run({ action: "revoke-consent", consentId: x.id }, "Consent revoked.")}>Revoke</button>}</div>)}</td></tr>)}
    </tbody></table></div></div>
    {data.can.consent && <div className="comm-split2">
      <fieldset className="comm-fs"><legend>Add or update a contact</legend>
        {(["id", "name", "email", "phone"] as const).map((k) => <label key={k} className="comm-f">{({ id: "Id (stable)", name: "Name", email: "E-mail", phone: "WhatsApp (digits, e.g. 62812…)" })[k]}<input className="field" value={c[k]} onChange={(e) => setC({ ...c, [k]: e.target.value })}/></label>)}
        <label className="comm-f">Attributes (key=value per line)<textarea className="textarea-field comm-ta" rows={3} value={c.attrs} onChange={(e) => setC({ ...c, attrs: e.target.value })}/></label>
        <button type="button" className="btn btn-primary" onClick={() => void run({ action: "upsert-contact", contact: { id: c.id, name: c.name, email: c.email || undefined, phone: c.phone.replace(/\D/g, "") || undefined, attributes: Object.fromEntries(c.attrs.split("\n").map((l) => l.split("=")).filter((x) => x[0]?.trim()).map(([k, ...v]) => [k.trim(), v.join("=").trim()])) } }, "Contact saved.")}>Save contact</button>
      </fieldset>
      <fieldset className="comm-fs"><legend>Record consent</legend>
        <label className="comm-f">Contact<select className="select-field" value={cs.contactId} onChange={(e) => setCs({ ...cs, contactId: e.target.value })}><option value="">Choose…</option>{data.contacts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="comm-f">Channel<select className="select-field" value={cs.channel} onChange={(e) => setCs({ ...cs, channel: e.target.value as Channel })}><option value="email">E-mail</option><option value="whatsapp">WhatsApp</option></select></label>
        <label className="comm-f">Purpose<input className="field" value={cs.purpose} onChange={(e) => setCs({ ...cs, purpose: e.target.value })}/></label>
        <label className="comm-f">Source<input className="field" value={cs.source} placeholder="Registration form" onChange={(e) => setCs({ ...cs, source: e.target.value })}/></label>
        <label className="comm-f">Evidence<input className="field" value={cs.evidence} placeholder="Form response #, signed sheet, e-mail reply" onChange={(e) => setCs({ ...cs, evidence: e.target.value })}/></label>
        <button type="button" className="btn btn-primary" onClick={() => void run({ action: "record-consent", ...cs }, "Consent recorded.")}>Record consent</button>
      </fieldset>
    </div>}
    {msg && <p role={msg.k === "err" ? "alert" : "status"} className={msg.k === "err" ? "comm-err" : "comm-ok"}>{msg.t}</p>}
  </section>;
}

function Files({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const [owner, setOwner] = useState(""), [id, setId] = useState(""), [msg, setMsg] = useState<{ k: "ok" | "err"; t: string } | null>(null), [busy, setBusy] = useState(false);
  async function upload(f: File) {
    setBusy(true); setMsg(null);
    try { const fd = new FormData(); fd.set("file", f); if (owner) fd.set("ownerContactId", owner); if (id) fd.set("id", id);
      const r = await fetch("/api/comm", { method: "POST", body: fd, credentials: "same-origin" }); const j = await r.json(); if (!r.ok) throw new Error(j.error); setMsg({ k: "ok", t: `${j.name} saved as ${j.id} v${j.version}.` }); await reload(); }
    catch (e) { setMsg({ k: "err", t: (e as Error).message }); } finally { setBusy(false); }
  }
  return <section className="simple-card comm-pad" aria-label="Files">
    <ul className="muted small">{(Object.keys(data.caps) as Channel[]).map((ch) => <li key={ch}><b>{ch}:</b> {data.caps[ch].note}</li>)}</ul>
    {data.can.compose && <div className="comm-row">
      <label className="comm-f">Personal file for<select className="select-field" value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">Nobody (shared)</option>{data.contacts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="comm-f">New version of<select className="select-field" value={id} onChange={(e) => setId(e.target.value)}><option value="">New file</option>{[...new Set(data.files.map((f) => f.id))].map((x) => <option key={x} value={x}>{data.files.find((f) => f.id === x)?.name} ({x})</option>)}</select></label>
      <label className="comm-f">Upload (PDF, PNG, JPEG, XLSX ≤ 10 MB)<input type="file" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }}/></label>
    </div>}
    {msg && <p role={msg.k === "err" ? "alert" : "status"} className={msg.k === "err" ? "comm-err" : "comm-ok"}>{msg.t}</p>}
    <div className="comm-tbl"><table className="register-table"><thead><tr><th scope="col">File</th><th scope="col">Version</th><th scope="col">Owner</th><th scope="col">Type · size</th><th scope="col">Available</th></tr></thead><tbody>
      {data.files.map((f) => <tr key={f.id + f.version}><th scope="row">{f.name}<div className="muted small">{f.id}</div></th><td>v{f.version}</td><td>{f.owner_contact_id ? data.contacts.find((p) => p.id === f.owner_contact_id)?.name || f.owner_contact_id : "Shared"}</td><td>{f.mime} · {Math.ceil(f.size / 1024)} KB</td>
        <td>{data.can.compose ? <input type="checkbox" aria-label={"Available " + f.name + " v" + f.version} checked={f.available} onChange={(e) => void call({ action: "file-availability", id: f.id, version: f.version, available: e.target.checked }).then(reload, (er) => setMsg({ k: "err", t: (er as Error).message }))}/> : f.available ? "Yes" : "No"}</td></tr>)}
    </tbody></table></div>
  </section>;
}

function Activity({ data }: { data: Data }) {
  const [open, setOpen] = useState("");
  const counts = data.jobs.reduce<Record<string, number>>((m, j) => { m[j.status] = (m[j.status] || 0) + 1; return m; }, {});
  const LABEL: Record<string, string> = { queued: "Queued", claimed: "Processing", handed_off: "Handed to provider", accepted: "Accepted by provider", sent: "Sent", delivered: "Delivered", read: "Read", failed: "Failed", skipped: "Skipped", unknown: "Needs operator (unknown)", cancelled: "Cancelled" };
  return <section className="simple-card comm-pad" aria-label="Activity">
    <div className="comm-row">{Object.entries(counts).map(([k, n]) => <span key={k} className="status status-gray">{LABEL[k] || k}: {n}</span>)}</div>
    <p className="muted small">“Accepted” means the provider took the message; “Delivered” and “Read” only come from signed provider webhooks. Manual WhatsApp drafts are never counted here.</p>
    <div className="comm-tbl"><table className="register-table"><thead><tr><th scope="col">Campaign</th><th scope="col">Contact</th><th scope="col">Status</th><th scope="col">Basis</th><th scope="col">Changed</th></tr></thead><tbody>
      {data.jobs.map((j) => { const last = j.history[j.history.length - 1]; return <tr key={j.id}>
        <td>{data.campaigns.find((c) => c.id === j.campaign_id)?.name || j.campaign_id}</td><td>{data.contacts.find((p) => p.id === j.contact_id)?.name || j.contact_id}</td>
        <td><button type="button" className="text-link" aria-expanded={open === j.id} onClick={() => setOpen(open === j.id ? "" : j.id)}>{LABEL[j.status] || j.status}</button>{j.reason && <div className="muted small">{j.reason}</div>}
          {open === j.id && <ol className="small">{j.history.map((h, i) => <li key={i}>{new Date(h.at).toLocaleString("en-GB")} · {LABEL[h.status] || h.status} · {h.basis}</li>)}</ol>}</td>
        <td className="small">{last?.basis}</td><td>{new Date(j.updated_at).toLocaleString("en-GB")}</td></tr>; })}
    </tbody></table></div>
  </section>;
}

/** Three-step pairing: download the installer (it carries a fresh token), run it, scan the QR shown here. */
function RelaySetup({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const relays = data.provider.relays || [], admin = data.role === "admin";
  const live = relays.find((r) => r.connected), pending = relays.find((r) => !r.connected);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ k: "ok" | "err"; t: string } | null>(null);
  const [files, setFiles] = useState<{ windows: string; unix: string } | null>(null);
  const [svg, setSvg] = useState(""), [watch, setWatch] = useState(false);
  const qr = pending?.qr || null;
  useEffect(() => { let on = true; if (qr) QRCode.toString(qr, { type: "svg", margin: 1, width: 240 }).then((x) => { if (on) setSvg(x); }, () => setSvg("")); return () => { on = false; }; }, [qr]);
  // While pairing, refresh every 4 s (stops after 15 minutes or once connected).
  useEffect(() => { if (!watch || live) return; const t = window.setInterval(() => void reload(), 4000), stop = window.setTimeout(() => setWatch(false), 15 * 60_000); return () => { window.clearInterval(t); window.clearTimeout(stop); }; }, [watch, live, reload]);
  const save = (text: string, name: string) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/octet-stream" })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); };
  const isMac = typeof navigator !== "undefined" && /Mac|Linux/i.test(navigator.userAgent) && !/Windows/i.test(navigator.userAgent);
  async function create() {
    if (busy) return; setBusy(true); setMsg(null);
    try { const j = await call({ action: "create-relay", name: "WA Relay" }); setFiles({ windows: j.windows, unix: j.unix });
      if (isMac) save(j.unix, "setup-imds-wa-relay.sh"); else save(j.windows, "setup-imds-wa-relay.cmd");
      setWatch(true); setMsg({ k: "ok", t: "Installer downloaded. Run it on the PC that will stay on (step 2)." }); await reload(); }
    catch (e) { setMsg({ k: "err", t: (e as Error).message }); } finally { setBusy(false); }
  }
  async function remove(id: string) { if (!window.confirm("Remove this relay? It stops sending and must be set up again.")) return; try { await call({ action: "revoke-relay", id }); await reload(); } catch (e) { setMsg({ k: "err", t: (e as Error).message }); } }
  const step = live ? 4 : qr ? 3 : pending ? 2 : 1;
  return <section className="simple-card comm-pad" aria-label="WhatsApp relay setup">
    <p className="muted small">Free automatic WhatsApp: a small program on a PC that stays on sends the approved, consented messages from a <b>dedicated</b> WhatsApp number (not your personal or the main office number). WhatsApp may restrict numbers that send automatically, so keep the daily limit low.</p>
    <ol className="comm-steps">
      <li className={step > 1 ? "done" : step === 1 ? "now" : ""}><b>Download the installer</b>
        <span>One file with everything it needs. Keep it private: it contains this relay&apos;s key.</span>
        {admin ? <div className="comm-row comm-actions"><button type="button" className="btn btn-primary" disabled={busy} onClick={() => void create()}>{relays.length ? "Set up another PC" : "Set up WhatsApp relay"}</button>
          {files && <><button type="button" className="btn btn-sm" onClick={() => save(files.windows, "setup-imds-wa-relay.cmd")}>Windows file again</button><button type="button" className="btn btn-sm" onClick={() => save(files.unix, "setup-imds-wa-relay.sh")}>macOS / Linux file</button></>}</div>
          : <span className="muted small">An admin sets this up.</span>}</li>
      <li className={step > 2 ? "done" : step === 2 ? "now" : ""}><b>Run it on the PC</b>
        <span>Windows: double-click <code>setup-imds-wa-relay.cmd</code>. If Windows warns, choose <i>More info → Run anyway</i>. It installs everything (about 2 minutes) and starts automatically every time the PC logs on. macOS/Linux: <code>bash setup-imds-wa-relay.sh</code>.</span></li>
      <li className={step > 3 ? "done" : step === 3 ? "now" : ""}><b>Scan the QR with the WhatsApp phone</b>
        <span>WhatsApp → Linked devices → Link a device. The QR appears here within a minute of step 2.</span>
        {step === 3 && svg && <div className="comm-qr" role="img" aria-label="WhatsApp pairing QR code" dangerouslySetInnerHTML={{ __html: svg }}/>}
        {step === 2 && <p className="muted small" role="status">Waiting for the PC…</p>}</li>
      <li className={live ? "done now" : ""}><b>Connected</b>
        <span>{live ? `Sending from ${live.number || "your number"} · ${live.sentToday}/${live.dailyCap || "?"} today · last seen ${live.lastSeen ? new Date(live.lastSeen).toLocaleTimeString("en-GB") : "—"}` : "Then import suppliers, record consent and activate a campaign (tabs on the right)."}</span></li>
    </ol>
    {msg && <p role={msg.k === "err" ? "alert" : "status"} className={msg.k === "err" ? "comm-err" : "comm-ok"}>{msg.t}</p>}
    {relays.length > 0 && <div className="comm-tbl"><table className="register-table"><thead><tr><th scope="col">Relay</th><th scope="col">Status</th><th scope="col">Today</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead><tbody>
      {relays.map((r) => <tr key={r.id}><th scope="row">{r.name}<div className="muted small">set up {new Date(r.createdAt).toLocaleDateString("en-GB")}{r.version ? " · v" + r.version : ""}</div></th>
        <td><span className={"status " + (r.connected ? "status-green" : "status-amber")}>{r.connected ? "Connected " + r.number : r.lastSeen ? "Not connected" : "Waiting for the PC"}</span></td>
        <td>{r.sentToday}/{r.dailyCap || "—"}</td><td>{admin && <button type="button" className="btn btn-sm" onClick={() => void remove(r.id)}>Remove</button>}</td></tr>)}
    </tbody></table></div>}
  </section>;
}
