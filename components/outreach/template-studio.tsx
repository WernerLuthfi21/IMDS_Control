"use client";
// Templates: the same simple editor in Tracker, Judgement and Custom. Left: the list (E-mail / WhatsApp). Right: name,
// subject, message, click-to-insert fields and a live preview. Built-in templates can be edited and reset.
import { useMemo, useRef, useState } from "react";
import { Copy, Mail, MessageCircle, Plus, RotateCcw, Trash2 } from "lucide-react";
import { fill, type Channel } from "@/lib/outreach/templates";
import { NoteLine, type Note } from "./kit";

export type Item = { id: string; channel: Channel; name: string; subject: string; body: string; builtIn?: boolean; group?: string };
type Field = { key: string; label: string; sample: string };

export function TemplateStudio({ items, save, canEdit, fields, defaults, channels = ["email", "whatsapp"], newId }: {
  items: Item[]; save: (items: Item[]) => Promise<void>; canEdit: boolean; fields: (c: Channel, it?: Item) => Field[];
  defaults?: (id: string) => Item | undefined; channels?: Channel[]; newId: (c: Channel) => string;
}) {
  const [channel, setChannel] = useState<Channel>(channels[0]);
  const [drafts, setDrafts] = useState<Record<string, Item>>({}), [added, setAdded] = useState<Item[]>([]), [removed, setRemoved] = useState<string[]>([]);
  const all = useMemo(() => [...items.filter((t) => !removed.includes(t.id)).map((t) => drafts[t.id] || t), ...added.map((t) => drafts[t.id] || t)], [items, drafts, added, removed]);
  const shown = all.filter((t) => t.channel === channel);
  const [id, setId] = useState(""), cur = shown.find((t) => t.id === id) || shown[0];
  const [busy, setBusy] = useState(false), [note, setNote] = useState<Note>(null), area = useRef<HTMLTextAreaElement>(null);
  const dirty = Object.keys(drafts).length > 0 || added.length > 0 || removed.length > 0;
  const patch = (p: Partial<Item>) => { if (cur) { setDrafts((d) => ({ ...d, [cur.id]: { ...cur, ...p } })); setNote(null); } };
  function add(copy?: Item) {
    const t: Item = { id: newId(channel), channel, name: copy ? copy.name + " (copy)" : "New template", subject: copy?.subject || "", body: copy?.body || "", group: copy?.group };
    setAdded((a) => [...a, t]); setId(t.id);
  }
  function insert(key: string) {
    if (!cur) return; const el = area.current, tok = "{" + key + "}", a = el?.selectionStart ?? cur.body.length, b = el?.selectionEnd ?? a;
    patch({ body: cur.body.slice(0, a) + tok + cur.body.slice(b) });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(a + tok.length, a + tok.length); });
  }
  async function store() {
    setBusy(true);
    try { await save(all); setDrafts({}); setAdded([]); setRemoved([]); setNote({ k: "ok", t: "Templates saved." }); }
    catch (e) { setNote({ k: "err", t: (e as Error).message }); } finally { setBusy(false); }
  }
  const f = cur ? fields(channel, cur) : [], vals = Object.fromEntries(f.map((x) => [x.key, x.sample]));
  return <div className="ob-tpl">
    <aside className="ob-tpl-list" aria-label="Templates">
      <div className="ob-seg" role="radiogroup" aria-label="Channel">{channels.map((c) => <button key={c} type="button" role="radio" aria-checked={channel === c} className={channel === c ? "on" : ""} onClick={() => { setChannel(c); setId(""); }}>
        {c === "email" ? <Mail size={13} aria-hidden="true"/> : <MessageCircle size={13} aria-hidden="true"/>}{c === "email" ? "E-mail" : "WhatsApp"}</button>)}</div>
      <ul>{shown.map((t) => <li key={t.id}><button type="button" className={t.id === cur?.id ? "on" : ""} aria-current={t.id === cur?.id} onClick={() => setId(t.id)}>
        <b>{t.name}</b><small>{t.group ? t.group + " · " : ""}{t.builtIn ? "default" : "yours"}{drafts[t.id] ? " · edited" : ""}</small></button></li>)}</ul>
      {canEdit && <button type="button" className="btn btn-sm" onClick={() => add()}><Plus size={13} aria-hidden="true"/>New template</button>}
    </aside>
    {cur ? <div className="ob-tpl-edit">
      <label className="ob-field">Name<input className="field" value={cur.name} readOnly={!canEdit} onChange={(e) => patch({ name: e.target.value })}/></label>
      {channel === "email" && <label className="ob-field">Subject<input className="field" value={cur.subject} readOnly={!canEdit} onChange={(e) => patch({ subject: e.target.value })}/></label>}
      <label className="ob-field">Message<textarea ref={area} className="textarea-field ob-text" rows={10} value={cur.body} readOnly={!canEdit} onChange={(e) => patch({ body: e.target.value })}/></label>
      {canEdit && <div className="ob-chips" aria-label="Insert a field">{f.map((p) => <button type="button" key={p.key} onClick={() => insert(p.key)}>+ {p.label}</button>)}</div>}
      <div className={"ob-preview ob-preview-" + channel} aria-label="Preview"><span className="ob-hint">Preview · sample values</span>{channel === "email" && <b>{fill(cur.subject, vals)}</b>}<p>{fill(cur.body, vals)}</p></div>
      {canEdit && <div className="ob-row">
        <button type="button" className="btn btn-primary" disabled={busy || !dirty} onClick={() => void store()}>{busy ? "Saving…" : "Save templates"}</button>
        <button type="button" className="btn btn-sm" onClick={() => add(cur)}><Copy size={13} aria-hidden="true"/>Duplicate</button>
        {cur.builtIn && defaults?.(cur.id) && <button type="button" className="btn btn-sm" onClick={() => { const d = defaults(cur.id)!; patch({ name: d.name, subject: d.subject, body: d.body }); }}><RotateCcw size={13} aria-hidden="true"/>Reset to default</button>}
        {!cur.builtIn && <button type="button" className="btn btn-sm" onClick={() => { if (added.some((a) => a.id === cur.id)) setAdded((a) => a.filter((x) => x.id !== cur.id)); else setRemoved((r) => [...r, cur.id]); setId(""); }}><Trash2 size={13} aria-hidden="true"/>Delete</button>}
      </div>}
      {!canEdit && <p className="ob-hint">Read only: an admin or preparer edits templates.</p>}
      <NoteLine note={note}/>
    </div> : <p className="ob-hint">No {channel === "email" ? "e-mail" : "WhatsApp"} template yet.</p>}
  </div>;
}
