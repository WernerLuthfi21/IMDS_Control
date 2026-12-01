"use client";
// Shared building blocks of Follow-up & Campaigns: the same pieces in Tracker, Judgement and Custom, so every
// screen looks and works the same way. Only the defaults (templates, recipients, attachments) differ per scope.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CalendarClock, FlaskConical, Paperclip, Rocket, Upload, X } from "lucide-react";
import { DEFAULT_TEMPLATES, fill, PLACEHOLDERS, sanitizeTemplates, type Channel, type OutreachTemplate, type Scope } from "@/lib/outreach/templates";

export type Note = { k: "ok" | "err" | "info"; t: string } | null;
export function NoteLine({ note }: { note: Note }) {
  if (!note) return null;
  return <p role={note.k === "err" ? "alert" : "status"} className={"ob-note ob-note-" + note.k}>{note.t}</p>;
}

export async function commCall<T = Record<string, unknown>>(body: unknown): Promise<T> {
  const res = await fetch("/api/comm", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || "HTTP " + res.status);
  return j as T;
}

/* ---------- Drag & drop files ---------- */
export const ACCEPT = ".pdf,.png,.jpg,.jpeg,.xlsx";
const OK_TYPE = /\.(pdf|png|jpe?g|xlsx)$/i;
export function DropZone({ files, onChange, max = 5, maxMb = 10, hint }: { files: File[]; onChange: (f: File[]) => void; max?: number; maxMb?: number; hint?: string }) {
  const [over, setOver] = useState(false), [err, setErr] = useState("");
  const input = useRef<HTMLInputElement>(null), id = useId();
  function add(list: FileList | File[] | null) {
    if (!list) return;
    const picked = Array.from(list), bad = picked.filter((f) => !OK_TYPE.test(f.name) || f.size > maxMb * 1048576);
    const good = picked.filter((f) => !bad.includes(f)), next = [...files, ...good.filter((g) => !files.some((f) => f.name === g.name && f.size === g.size))].slice(0, max);
    setErr(bad.length ? `Not added: ${bad.map((f) => f.name).join(", ")} (PDF, PNG, JPG or XLSX up to ${maxMb} MB).` : next.length < files.length + good.length ? `At most ${max} files.` : "");
    onChange(next);
  }
  return <div className="ob-drop-wrap">
    <div className={"ob-drop" + (over ? " over" : "")} role="button" tabIndex={0} aria-describedby={id} data-dropzone=""
      onClick={() => input.current?.click()} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.current?.click(); } }}
      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setOver(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }} onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}>
      <Upload size={16} aria-hidden="true"/><span><b>Drop files here</b> or click to choose</span>
      <input ref={input} type="file" multiple accept={ACCEPT} hidden aria-label="Attach files" onChange={(e) => { add(e.target.files); e.target.value = ""; }}/>
    </div>
    <span id={id} className="ob-hint">{hint || `PDF, PNG, JPG, XLSX · up to ${max} files, ${maxMb} MB each`}</span>
    {files.length > 0 && <ul className="ob-files" aria-label="Attached files">{files.map((f, i) => <li key={f.name + i}><Paperclip size={12} aria-hidden="true"/><span>{f.name}</span><small>{Math.max(1, Math.round(f.size / 1024))} KB</small>
      <button type="button" aria-label={"Remove " + f.name} onClick={() => onChange(files.filter((_, j) => j !== i))}><X size={12}/></button></li>)}</ul>}
    {err && <p className="ob-note ob-note-err" role="alert">{err}</p>}
  </div>;
}

export const toBase64 = (f: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => no(new Error("Could not read " + f.name)); r.readAsDataURL(f); });

/** Uploads dropped files to the campaign file library (type checked by content on the server). */
export async function uploadFiles(files: File[]) {
  const out = [];
  for (const f of files) {
    const fd = new FormData(); fd.set("file", f);
    const res = await fetch("/api/comm", { method: "POST", credentials: "same-origin", body: fd });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${f.name}: ${j.error || "upload failed"}`);
    out.push(j);
  }
  return out;
}

/* ---------- Steps (one look for every Automate screen) ---------- */
export function Steps({ children, tone }: { children: ReactNode; tone: Channel }) {
  return <ol className={"ob-steps ob-tone-" + tone}>{children}</ol>;
}
export function Step({ n, title, done, aside, children }: { n: number; title: string; done?: boolean; aside?: ReactNode; children: ReactNode }) {
  return <li className={"ob-step" + (done ? " done" : "")}><div className="ob-step-head"><span className="ob-step-n" aria-hidden="true">{done ? "✓" : n}</span><h3>{title}</h3>{aside}</div><div className="ob-step-body">{children}</div></li>;
}

/* ---------- Send bar: test → blast → schedule, three colours, always in this order ---------- */
export type When = { kind: "once"; at: string } | { kind: "recurring"; rrule: { freq: "weekly"; byDay: number[]; hour: number; minute: number } };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function SendBar({ busy, disabled, count, onTest, onNow, onSchedule, testLabel = "Send test to me", allowRecurring = true, scheduleLabel = "Schedule", picker = true }: {
  busy: string; disabled?: boolean; count: number; onTest?: () => void; onNow?: () => void; onSchedule?: (w: When) => void; testLabel?: string; allowRecurring?: boolean; scheduleLabel?: string;
  /** false: the schedule is already set on screen (Tracker automations) and the button saves it directly. */ picker?: boolean;
}) {
  const [open, setOpen] = useState(false), [kind, setKind] = useState<"once" | "weekly">("once");
  const [at, setAt] = useState(() => { const d = new Date(Date.now() + 3600_000); d.setMinutes(0, 0, 0); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); });
  const [days, setDays] = useState<number[]>([1]), [hour, setHour] = useState(9);
  return <div className="ob-sendbar">
    <div className="ob-sendbar-row">
      {onTest && <button type="button" className="ob-btn ob-btn-test" disabled={!!busy || disabled} onClick={onTest}><FlaskConical size={15} aria-hidden="true"/>{busy === "test" ? "Sending test…" : testLabel}</button>}
      {onNow && <button type="button" className="ob-btn ob-btn-now" disabled={!!busy || disabled || !count} onClick={onNow}><Rocket size={15} aria-hidden="true"/>{busy === "now" ? "Sending…" : `Blast now${count ? " · " + count : ""}`}</button>}
      {onSchedule && (picker ? <button type="button" className="ob-btn ob-btn-sched" aria-expanded={open} disabled={!!busy || disabled} onClick={() => setOpen((v) => !v)}><CalendarClock size={15} aria-hidden="true"/>{scheduleLabel}…</button>
        : <button type="button" className="ob-btn ob-btn-sched" disabled={!!busy || disabled} onClick={() => onSchedule({ kind: "once", at: "" })}><CalendarClock size={15} aria-hidden="true"/>{busy === "schedule" ? "Saving…" : scheduleLabel}</button>)}
    </div>
    {open && onSchedule && <div className="ob-sched" role="group" aria-label="When to send">
      {allowRecurring && <div className="ob-seg" role="radiogroup" aria-label="Repeat">
        <button type="button" role="radio" aria-checked={kind === "once"} className={kind === "once" ? "on" : ""} onClick={() => setKind("once")}>Once</button>
        <button type="button" role="radio" aria-checked={kind === "weekly"} className={kind === "weekly" ? "on" : ""} onClick={() => setKind("weekly")}>Every week</button></div>}
      {kind === "once" ? <label className="ob-field">Date and time<input className="field" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)}/></label>
        : <><div className="ob-days" role="group" aria-label="Days">{DAYS.map((d, i) => <button type="button" key={d} aria-pressed={days.includes(i)} className={days.includes(i) ? "on" : ""} onClick={() => setDays((v) => v.includes(i) ? v.filter((x) => x !== i) : [...v, i].sort())}>{d}</button>)}</div>
          <label className="ob-field">Hour (WIB)<select className="select-field" value={hour} onChange={(e) => setHour(Number(e.target.value))}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}</select></label></>}
      <button type="button" className="ob-btn ob-btn-sched" disabled={!!busy || (kind === "weekly" && !days.length)} onClick={() => { onSchedule(kind === "once" ? { kind: "once", at: new Date(at).toISOString() } : { kind: "recurring", rrule: { freq: "weekly", byDay: days, hour, minute: 0 } }); setOpen(false); }}>{busy === "schedule" ? "Saving…" : "Save schedule"}</button>
    </div>}
  </div>;
}

/* ---------- Templates (shared settings key, defaults per scope) ---------- */
export function useOutreachTemplates(fixture = false) {
  const [state, setState] = useState<{ list: OutreachTemplate[]; version: number; canEdit: boolean; error: string }>({ list: DEFAULT_TEMPLATES, version: 0, canEdit: fixture, error: "" });
  useEffect(() => {
    if (fixture) return;
    const c = new AbortController();
    fetch("/api/imds-master/settings?key=outreach_templates", { cache: "no-store", signal: c.signal })
      .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
      .then(({ ok, j }) => { if (!ok) throw new Error(j.error || "Could not load templates."); setState({ list: sanitizeTemplates(j.value).templates, version: j.version || 0, canEdit: !j.tableMissing, error: "" }); })
      .catch((e) => { if (!c.signal.aborted) setState((s) => ({ ...s, error: e.message })); });
    return () => c.abort();
  }, [fixture]);
  const save = useCallback(async (list: OutreachTemplate[]) => {
    const value = { templates: list.map((t) => ({ id: t.id, scope: t.scope, channel: t.channel, name: t.name, subject: t.subject, body: t.body })) };
    if (fixture) { setState((s) => ({ ...s, list: sanitizeTemplates(value).templates })); return; }
    const r = await fetch("/api/imds-master/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: "outreach_templates", value, baseVersion: state.version }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Could not save templates.");
    setState((s) => ({ ...s, list: sanitizeTemplates(value).templates, version: j.version ?? s.version + 1 }));
  }, [fixture, state.version]);
  return { ...state, save };
}

/* ---------- Message: template picker + subject + body + placeholder chips + live preview ---------- */
export type Msg = { templateId: string; subject: string; body: string };
export function MessageEditor({ scope, channel, templates, value, onChange, sample }: { scope: Scope; channel: Channel; templates: OutreachTemplate[]; value: Msg; onChange: (m: Msg) => void; sample?: Record<string, string> }) {
  const mine = templates.filter((t) => t.scope === scope && t.channel === channel), area = useRef<HTMLTextAreaElement>(null), id = useId();
  const vals = { ...Object.fromEntries(PLACEHOLDERS[scope].map((p) => [p.key, p.sample])), ...(sample || {}) };
  function insert(key: string) {
    const el = area.current, tok = "{" + key + "}";
    if (!el) return onChange({ ...value, body: value.body + tok });
    const a = el.selectionStart ?? value.body.length, b = el.selectionEnd ?? a;
    onChange({ ...value, body: value.body.slice(0, a) + tok + value.body.slice(b) });
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + tok.length, a + tok.length); });
  }
  return <div className="ob-msg">
    <div className="ob-msg-edit">
      <label className="ob-field">Template<select className="select-field" value={value.templateId} onChange={(e) => { const t = mine.find((x) => x.id === e.target.value); onChange(t ? { templateId: t.id, subject: t.subject, body: t.body } : { ...value, templateId: "" }); }}>
        {mine.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}<option value="">Blank message</option></select></label>
      {channel === "email" && <label className="ob-field">Subject<input className="field" value={value.subject} onChange={(e) => onChange({ ...value, subject: e.target.value })}/></label>}
      <label className="ob-field" htmlFor={id}>Message</label>
      <textarea id={id} ref={area} className="textarea-field ob-text" rows={channel === "email" ? 9 : 7} value={value.body} onChange={(e) => onChange({ ...value, body: e.target.value })}/>
      <div className="ob-chips" aria-label="Insert a field">{PLACEHOLDERS[scope].map((p) => <button type="button" key={p.key} onClick={() => insert(p.key)} title={"Insert {" + p.key + "}"}>+ {p.label}</button>)}</div>
    </div>
    <div className={"ob-preview ob-preview-" + channel} aria-label="Preview">
      <span className="ob-hint">Preview{sample ? " · first recipient" : " · sample values"}</span>
      {channel === "email" && <b>{fill(value.subject, vals) || "(no subject)"}</b>}
      <p>{fill(value.body, vals) || "Write a message…"}</p>
    </div>
  </div>;
}
export function firstTemplate(templates: OutreachTemplate[], scope: Scope, channel: Channel): Msg {
  const t = templates.find((x) => x.scope === scope && x.channel === channel);
  return t ? { templateId: t.id, subject: t.subject, body: t.body } : { templateId: "", subject: "", body: "" };
}
