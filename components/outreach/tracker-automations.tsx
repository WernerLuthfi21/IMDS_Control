"use client";
// Tracker · Email · Automate — everything the Tracker's "Automatic" view does, in the shared layout:
// readiness, automation cards (switch on/off, skip next run, preview, send now, delete), the editor (name & type,
// when, which parts, message, recipients & files, reminder to the TMMIN PIC), preview of every e-mail with an Outlook
// draft download, standard files and the run history. Sends through Power Automate (202 = handed off).
import { useCallback, useEffect, useState } from "react";
import { confirmAction } from "@/components/ui/confirm-dialog";
import { KIND_NAMES, newAutomation, type Automation } from "@/lib/followup/schedule";
import type { FollowupConfig } from "@/lib/followup/center";
import type { LibraryFile } from "@/lib/followup/library";
import type { TrackerModel } from "@/lib/tracker/shared-master";
import { DropZone, NoteLine, toBase64, type Note } from "./kit";

type FileInfo = Omit<LibraryFile, "base64">;
type Saved = Automation & { describe?: string; next?: string[]; noticeAt?: string | null; noticeTo?: string[]; nextSlot?: string };
type Plan = { supplier: string; code?: string; parts: number; to: string[]; cc: string[]; toFrom?: string; subject: string; body?: string; attachments: string[]; skip?: string; status?: string; error?: string; info?: string };
type RunResult = { planned: Plan[]; sent?: number; failed?: number; skipped?: number; from?: string; note?: string; runAt?: string };
type Info = { automations: Saved[]; templates: { id: string; kind: string; name: string }[]; team: { name: string; email: string }[]; library: FileInfo[]; ready: { cron: boolean; serviceKey: boolean; flow: boolean }; runs: Record<string, unknown>[]; canRun: boolean };

const DAYS: [number, string][] = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]];
const LEADS = [1, 2, 4, 12, 24, 48, 72];
const when = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Jakarta" }).format(new Date(iso)) + " WIB";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

export function TrackerAutomations({ config, canEdit, save, fixture, files, setFiles, models }: {
  config: FollowupConfig; canEdit: boolean; save: (c: FollowupConfig) => Promise<void>; fixture: boolean; files: FileInfo[]; setFiles: (f: FileInfo[]) => void; models: TrackerModel[];
}) {
  const [info, setInfo] = useState<Info | null>(null), [draft, setDraft] = useState<Automation | null>(null);
  const [plan, setPlan] = useState<{ title: string; r: RunResult; i: number; a: Automation } | null>(null), [busy, setBusy] = useState(""), [note, setNote] = useState<Note>(null), [drop, setDrop] = useState<File[]>([]);
  // Test: where it goes (remembered on this PC) and which supplier's e-mail is used.
  const [testTo, setTestTo] = useState(() => { try { return localStorage.getItem("imds-trk-test-to") || ""; } catch { return ""; } }), [testSup, setTestSup] = useState("");
  useEffect(() => { try { localStorage.setItem("imds-trk-test-to", testTo); } catch { /* private mode */ } }, [testTo]);
  const load = useCallback(async () => {
    if (fixture) { setInfo({ automations: config.automations.map((a) => ({ ...a, describe: `Every ${a.days.map((d) => DAYS.find((x) => x[0] === d)?.[1]).join(", ")} · ${String(a.hour).padStart(2, "0")}:00 WIB`, next: [] })), templates: config.templates, team: [{ name: "Fixture", email: "fixture@example.invalid" }], library: files, ready: { cron: false, serviceKey: false, flow: false }, runs: [], canRun: true }); return; }
    try { const r = await fetch("/api/imds-master/followups/schedule", { cache: "no-store" }); const j = await r.json(); if (!r.ok) throw new Error(j.error || "HTTP " + r.status); setInfo(j); }
    catch (e) { setNote({ k: "err", t: (e as Error).message }); }
  }, [fixture, config.automations, config.templates, files]);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);
  const post = async (body: unknown) => { const r = await fetch("/api/imds-master/followups/schedule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "HTTP " + r.status); return j; };
  const mutate = async (fn: (l: Automation[]) => Automation[], msg: string) => { await save({ ...config, automations: fn(config.automations.slice()) }); await load(); setNote({ k: "ok", t: msg }); };
  const blank = (): Automation => ({ ...newAutomation("a" + Date.now().toString(36), today()), sender: info?.team[0]?.name || "" });
  const patch = (p: Partial<Automation>) => setDraft((d) => (d ? { ...d, ...p } : d));
  async function act(kind: string, fn: () => Promise<void>) { if (busy) return; setBusy(kind); setNote(null); try { await fn(); } catch (e) { setNote({ k: "err", t: (e as Error).message }); } finally { setBusy(""); } }
  const preview = (a: Automation, title = "Preview of the next run — nothing is sent") => act("preview", async () => { const r = await post({ action: "preview", automation: a }); setPlan({ title, r, i: Math.max(0, r.planned.findIndex((p: Plan) => !p.skip)), a }); });
  async function library(file?: File, remove?: FileInfo) {
    await act("files", async () => {
      if (fixture) { setFiles(file ? [...files, { id: "f" + files.length, name: file.name, contentType: file.type, size: file.size, by: "Fixture", at: new Date().toISOString() }] : files.filter((f) => f.id !== remove?.id)); return; }
      const base = "/api/imds-master/attachments";
      const res = file ? await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: file.name, contentType: file.type, base64: await toBase64(file) }) }) : await fetch(base + "?id=" + encodeURIComponent(remove!.id), { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json()).error || "Could not change the file library.");
      setFiles((await (await fetch(base, { cache: "no-store" })).json()).files ?? []);
      setNote({ k: "ok", t: file ? `${file.name} added to the standard files.` : "File removed." });
    });
  }
  const ready = info?.ready, list = info?.automations || [], team = info?.team || [];
  const fileName = (id: string) => files.find((f) => f.id === id)?.name || "(removed file)";
  const cur = plan?.r.planned[plan.i];

  return <div className="ob-auto">
    <div className="ob-ready" role="status">
      {([["cron", "Scheduler", "CRON_SECRET in Vercel"], ["serviceKey", "Server access to the master", "SUPABASE_SERVICE_ROLE_KEY in Vercel"], ["flow", "Power Automate e-mail flow", "POWER_AUTOMATE_EMAIL_URL + POWER_AUTOMATE_SECRET"]] as const).map(([k, label, fix]) =>
        <span key={k} className={"ob-tick " + (ready?.[k] ? "ok" : "no")}>{ready?.[k] ? "✓" : "✕"} {label}{!ready?.[k] && ready && <small> — {fix}</small>}</span>)}
      {canEdit && <button type="button" className="ob-btn ob-btn-sched ob-push" onClick={() => { setDraft(blank()); setPlan(null); }}>+ New automation</button>}
    </div>
    <NoteLine note={note}/>

    {draft && <section className="ob-editor" aria-label="Automation editor">
      <header><h3>{list.some((x) => x.id === draft.id) ? "Edit automation" : "New automation"}</h3><span className="ob-hint">Nothing is sent while you edit. Save keeps it; switch it on when the preview looks right.</span></header>
      <div className="ob-mh"><i>1</i>Name and type</div>
      <div className="ob-grid">
        <label className="ob-field">Name<input className="field" value={draft.name} maxLength={80} onChange={(e) => patch({ name: e.target.value })}/></label>
        <label className="ob-field">What to send<select className="select-field" value={draft.kind} onChange={(e) => patch({ kind: e.target.value as Automation["kind"], templateId: "" })}>{Object.entries(KIND_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="ob-switch"><input type="checkbox" checked={draft.enabled} onChange={(e) => patch({ enabled: e.target.checked })}/> <b>Switched on</b></label>
      </div>
      <div className="ob-mh"><i>2</i>When</div>
      <div className="ob-grid">
        <label className="ob-field">How often<select className="select-field" value={draft.frequency} onChange={(e) => patch({ frequency: e.target.value as Automation["frequency"] })}><option value="weekly">Every week</option><option value="biweekly">Every 2 weeks</option><option value="monthly">Every month</option></select></label>
        <div className="ob-field">Day(s)<div className="ob-days" role="group" aria-label="Days">{DAYS.map(([n, d]) => <button type="button" key={n} aria-pressed={draft.days.includes(n)} className={draft.days.includes(n) ? "on" : ""} onClick={() => patch({ days: draft.days.includes(n) ? draft.days.filter((x) => x !== n) : [...draft.days, n].sort() })}>{d}</button>)}</div></div>
        <label className="ob-field">Time (WIB)<select className="select-field" value={draft.hour} onChange={(e) => patch({ hour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00 – {String(h).padStart(2, "0")}:59</option>)}</select></label>
        {draft.frequency === "biweekly" && <label className="ob-field">First sending week (any date in it)<input className="field" type="date" value={draft.anchor} onChange={(e) => patch({ anchor: e.target.value })}/></label>}
        {draft.frequency === "monthly" && <label className="ob-field">Week of the month<select className="select-field" value={draft.monthWeek} onChange={(e) => patch({ monthWeek: Number(e.target.value) })}>{["First", "Second", "Third", "Fourth", "Last"].map((w, i) => <option key={w} value={i + 1}>{w} week</option>)}</select></label>}
      </div>
      <div className="ob-mh"><i>3</i>Which parts</div>
      <div className="ob-grid">
        <div className="ob-field">Models (none = all)<div className="ob-days" role="group" aria-label="Models">{models.filter((m) => m.key !== "UNASSIGNED").map((m) => <button type="button" key={m.key} aria-pressed={draft.models.includes(m.key)} className={draft.models.includes(m.key) ? "on" : ""} onClick={() => patch({ models: draft.models.includes(m.key) ? draft.models.filter((x) => x !== m.key) : [...draft.models, m.key] })}>{m.label}</button>)}{!models.length && <span className="ob-hint">Models appear once the master is loaded.</span>}</div></div>
        <div className="ob-checks ob-col">
          <label><input type="checkbox" checked={draft.includeWorking} onChange={(e) => patch({ includeWorking: e.target.checked })}/> Also parts under TMMIN judgement (Working)</label>
          <label><input type="checkbox" checked={draft.onlyPastDue} onChange={(e) => patch({ onlyPastDue: e.target.checked })}/> Only suppliers with a part past its target date</label>
          {draft.kind !== "recap" && <label className="ob-field">At most, suppliers per run<input className="field" type="number" min={1} max={300} value={draft.maxSuppliers} onChange={(e) => patch({ maxSuppliers: Math.max(1, Math.min(300, e.target.valueAsNumber || 60)) })}/></label>}
        </div>
      </div>
      <div className="ob-mh"><i>4</i>Message</div>
      <div className="ob-grid">
        <label className="ob-field">Template<select className="select-field" value={draft.templateId} onChange={(e) => patch({ templateId: e.target.value })}><option value="">Default {draft.kind === "recap" ? "status recap" : draft.kind} template</option>{config.templates.filter((t) => t.kind === draft.kind).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="ob-field">Sender (sign-off)<select className="select-field" value={draft.sender} onChange={(e) => patch({ sender: e.target.value })}>{team.map((t) => <option key={t.name} value={t.name}>{t.name} · {t.email}</option>)}</select></label>
      </div>
      <div className="ob-mh"><i>5</i>Recipients and files</div>
      <div className="ob-grid">
        <div className="ob-checks ob-col"><b className="ob-sub">CC</b>
          {([["mid", "Middle management"], ["top", "Top management"], ["dir", "Directors"], ["buyer", "PUD buyer"]] as const).map(([k, l]) => <label key={k}><input type="checkbox" checked={draft.cc[k]} onChange={(e) => patch({ cc: { ...draft.cc, [k]: e.target.checked } })}/> {l}</label>)}
          <label><input type="checkbox" checked={draft.fallbackMid} onChange={(e) => patch({ fallbackMid: e.target.checked })}/> No IMDS PIC e-mail → send to middle management</label>
        </div>
        {draft.kind === "recap" ? <p className="ob-hint">Summary to all suppliers: the executive summary PDF, drawn at sending time from the live master (same layout as Reports → Executive summary PDF).</p> :
          <div className="ob-checks ob-col"><b className="ob-sub">Files</b>
            <label><input type="checkbox" checked={draft.attachments.pdf} onChange={(e) => patch({ attachments: { ...draft.attachments, pdf: e.target.checked } })}/> PDF recap of the supplier’s parts</label>
            <label><input type="checkbox" checked={draft.attachments.xlsx} onChange={(e) => patch({ attachments: { ...draft.attachments, xlsx: e.target.checked } })}/> Excel list (supplier fills the plan date)</label>
            {files.map((f) => <label key={f.id}><input type="checkbox" checked={draft.attachments.library.includes(f.id)} onChange={(e) => patch({ attachments: { ...draft.attachments, library: e.target.checked ? [...draft.attachments.library, f.id] : draft.attachments.library.filter((x) => x !== f.id) } })}/> {f.name}</label>)}
          </div>}
      </div>
      <div className="ob-mh"><i>6</i>Reminder to the TMMIN PIC before sending</div>
      <div className="ob-grid">
        <label className="ob-switch"><input type="checkbox" checked={draft.notify.enabled} onChange={(e) => patch({ notify: { ...draft.notify, enabled: e.target.checked } })}/> <b>Send a reminder first</b></label>
        <label className="ob-field">How long before<select className="select-field" value={draft.notify.leadHours} onChange={(e) => patch({ notify: { ...draft.notify, leadHours: Number(e.target.value) } })}>{LEADS.map((h) => <option key={h} value={h}>{h < 24 ? `${h} hour${h > 1 ? "s" : ""}` : `${h / 24} day${h > 24 ? "s" : ""}`} before</option>)}</select></label>
        <label className="ob-field">Reminder to (separate with ;)<input className="field" value={draft.notify.to.join("; ")} placeholder={(team.find((t) => t.name === draft.sender)?.email || "") + " (the sender)"} onChange={(e) => patch({ notify: { ...draft.notify, to: e.target.value.split(/[;,\s]+/).map((x) => x.trim()).filter(Boolean) } })}/></label>
      </div>
      <div className="ob-mh"><i>7</i>Test before switching on</div>
      <div className="ob-grid">
        <label className="ob-field">Send the test to (separate with ;)<input className="field" inputMode="email" value={testTo} placeholder="your own e-mail — or any address" onChange={(e) => setTestTo(e.target.value)}/>
          <small className="ob-hint">Empty = your own account e-mail. Up to 5 addresses. The supplier never receives a test.</small></label>
        <label className="ob-field">With the e-mail of<select className="select-field" value={testSup} onChange={(e) => setTestSup(e.target.value)}>
          <option value="">The first supplier of this run</option>
          {(plan?.r.planned || []).filter((p) => !p.skip).map((p) => <option key={p.supplier} value={p.supplier}>{p.supplier} · {p.parts} part(s)</option>)}</select>
          <small className="ob-hint">{plan ? "From the preview below." : "Press “Preview this run” to choose a supplier."}</small></label>
      </div>
      <div className="ob-bar">
        <button type="button" className="ob-btn ob-btn-now" disabled={!!busy || !draft.days.length || !canEdit} onClick={() => void act("save", async () => { const d = { ...draft, notify: { ...draft.notify, to: draft.notify.to.filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)) } }; await mutate((l) => { const i = l.findIndex((x) => x.id === d.id); if (i >= 0) l[i] = d; else l.push(d); return l; }, d.enabled ? `Saved and switched on — ${d.name}` : `Saved (switched off) — ${d.name}`); setDraft(null); })}>{busy === "save" ? "Saving…" : "Save"}</button>
        <button type="button" className="btn" disabled={!!busy} onClick={() => void preview(draft)}>{busy === "preview" ? "Building preview…" : "Preview this run"}</button>
        <button type="button" className="ob-btn ob-btn-test" disabled={!!busy} onClick={() => void act("test", async () => {
          const to = testTo.split(/[;,\s]+/).filter(Boolean);
          const j = await post({ action: "sample-to-me", automation: draft, to, supplier: testSup || undefined });
          setNote({ k: j.ok ? "ok" : "err", t: j.ok ? `Test e-mail of ${j.supplier} sent to ${j.to} (from ${j.from}) with ${j.attachments?.length ? j.attachments.join(", ") : "no files"}. ${j.note || ""}` : j.error });
        })}>{busy === "test" ? "Sending test…" : "Send test"}</button>
        <button type="button" className="btn" disabled={!!busy || !draft.notify.enabled} onClick={() => void act("notice", async () => { const n = await post({ action: "notice-test", automation: draft }); setNote({ k: "ok", t: "Reminder handed off to " + n.to.join(", ") + "." }); })}>Send the reminder now (test)</button>
        <button type="button" className="btn btn-sm ob-push" onClick={() => setDraft(null)}>Close</button>
      </div>
    </section>}

    {plan && <section className="ob-plan-box" aria-label="Run preview">
      <header><div><h3>{plan.title}</h3><span className="ob-hint"><b>{plan.r.planned.filter((p) => !p.skip).length}</b> e-mail(s){plan.r.planned.some((p) => p.skip) ? ` · ${plan.r.planned.filter((p) => p.skip).length} skipped` : ""}{plan.r.runAt ? " · runs " + when(plan.r.runAt) : ""}{plan.r.from ? " · from " + plan.r.from : ""}</span>{plan.r.note && <p className="ob-note ob-note-info">{plan.r.note}</p>}</div>
        <button type="button" className="btn btn-sm" onClick={() => setPlan(null)}>Close preview</button></header>
      {plan.r.planned.length ? <div className="ob-plan-split">
        <ul className="ob-plan-list" role="listbox" aria-label="E-mails in this run">{plan.r.planned.map((p, i) => <li key={p.supplier + i}><button type="button" role="option" aria-selected={i === plan.i} onClick={() => setPlan({ ...plan, i })}>
          <b>{p.supplier}</b><span className={"ob-st " + (p.skip ? "held" : p.status === "FAILED" ? "err" : p.status ? "ok" : "go")}>{p.skip ? "Skipped" : p.status === "FAILED" ? "Failed" : p.status === "HANDED_OFF" ? "Handed off" : p.status === "SENT" ? "Sent" : "Will send"}</span>
          <small>{p.parts} part(s){p.to.length ? " · " + p.to[0] + (p.to.length > 1 ? " +" + (p.to.length - 1) : "") : ""}</small></button></li>)}</ul>
        {cur && <div className="ob-plan-detail" aria-live="polite">
          <dl><dt>To</dt><dd>{cur.to.join("; ") || "—"}{cur.toFrom === "mid" && <span className="status status-amber">no IMDS PIC → middle management</span>}</dd><dt>CC</dt><dd>{cur.cc.join("; ") || "—"}</dd><dt>Subject</dt><dd>{cur.subject}</dd><dt>Files</dt><dd>{cur.attachments.join(", ") || "none"}</dd></dl>
          {cur.info && <p className="ob-hint">{cur.info}</p>}
          {cur.skip && <p className="ob-note ob-note-err">Not sent: {cur.skip}</p>}{cur.error && <p className="ob-note ob-note-err">{cur.error}</p>}
          {cur.body && <div className="ob-preview"><p>{cur.body}</p></div>}
          {cur.body && !cur.skip && !fixture && <button type="button" className="ob-btn ob-btn-manual" onClick={() => void act("draft", async () => {
            const r = await post({ action: "draft", automation: plan.a, supplier: cur.supplier });
            const bin = atob(r.eml), bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0)), a = document.createElement("a");
            a.href = URL.createObjectURL(new Blob([bytes], { type: "message/rfc822" })); a.download = r.fileName; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
            setNote({ k: "ok", t: `Downloaded ${r.fileName} with ${r.attachments.map((x: { name: string }) => x.name).join(", ") || "no files"}. Nothing was sent.` });
          })}>Download as Outlook draft (with the real files)</button>}
        </div>}
      </div> : <p className="ob-hint">No supplier has outstanding parts for these settings.</p>}
    </section>}

    <section className="ob-cards" aria-label="Your automations">
      {!list.length ? <div className="ob-empty"><b>No automation yet.</b><span className="ob-hint">For example a weekly follow-up every Monday 09:00 WIB, or a monthly summary PDF to all suppliers.</span></div> :
        list.map((a) => <article key={a.id} className={"ob-card" + (a.enabled ? " on" : "")}>
          <div className="ob-card-h"><span className={"status " + (a.enabled ? "status-green" : "status-gray")}>{a.enabled ? "On" : "Off"}</span><b>{a.name}</b><span className="ob-hint">{KIND_NAMES[a.kind]}</span></div>
          <div className="ob-card-b">
            <span>🗓 {a.describe}</span>
            <span>{a.enabled && a.next?.length ? <>Next: <b>{when(a.next[0])}</b>{a.skip && <span className="status status-amber">skipping {a.skip.replace("@", " ")}:00</span>}</> : <span className="ob-hint">Not scheduled (switched off)</span>}</span>
            <span>{a.notify.enabled ? `🔔 Reminder ${a.notify.leadHours} h before${a.noticeAt ? " (" + when(a.noticeAt) + ")" : ""}${a.noticeTo?.length ? " to " + a.noticeTo.join(", ") : ""}` : <span className="ob-warn">No reminder before sending</span>}</span>
            <span className="ob-hint">Files: {a.kind === "recap" ? "Executive summary PDF" : [a.attachments.pdf ? "PDF" : "", a.attachments.xlsx ? "Excel" : "", ...a.attachments.library.map(fileName)].filter(Boolean).join(" + ") || "none"}</span>
          </div>
          <div className="ob-card-a">
            <button type="button" className="btn btn-sm" onClick={() => { setDraft(structuredClone(a)); setPlan(null); }}>Edit</button>
            <button type="button" className="btn btn-sm" onClick={() => void preview(a)}>Preview</button>
            {info?.canRun && canEdit && <>
              <button type="button" className="btn btn-sm" onClick={() => void act("toggle", () => mutate((l) => l.map((x) => (x.id === a.id ? { ...x, enabled: !a.enabled } : x)), a.enabled ? "Switched off" : "Switched on — " + (a.describe || a.name)))}>{a.enabled ? "Switch off" : "Switch on"}</button>
              {a.enabled && !!a.next?.length && <button type="button" className="btn btn-sm" onClick={() => void act("skip", () => mutate((l) => l.map((x) => (x.id === a.id ? { ...x, skip: a.skip ? "" : a.nextSlot || "" } : x)), a.skip ? "The next run will send again" : "The next run (" + when(a.next![0]) + ") will be skipped"))}>{a.skip ? "Undo skip" : "Skip next run"}</button>}
              <button type="button" className="ob-btn ob-btn-now ob-sm" onClick={() => void act("run", async () => {
                if (!(await confirmAction({ title: `Send “${a.name}” now?`, body: "Live e-mails go to the suppliers in its preview through Power Automate. A hand-off is not proof of delivery.", confirmLabel: "Send now" }))) return;
                const r = await post({ action: "run-now", id: a.id }); setPlan({ title: "Sent now · " + a.name, r, i: 0, a }); setNote({ k: r.failed ? "err" : "ok", t: `${r.sent} handed off, ${r.failed} failed, ${r.skipped} skipped.` }); await load();
              })}>Send now…</button>
              <button type="button" className="btn btn-sm ob-danger" onClick={() => void act("delete", async () => { if (await confirmAction({ title: `Delete “${a.name}”?`, body: "Nothing is sent by it any more; the history stays.", confirmLabel: "Delete" })) await mutate((l) => l.filter((x) => x.id !== a.id), "Automation deleted"); })}>Delete</button>
            </>}
          </div>
        </article>)}
    </section>

    <details className="ob-details" open>
      <summary><b>Standard files</b> <span className="ob-hint">— your own files, attached unchanged (e.g. IMDS Supplier Check Form)</span></summary>
      <ul className="ob-lib">{files.map((f) => <li key={f.id}><span><b>{f.name}</b><small>{Math.max(1, Math.round(f.size / 1024))} KB{f.at ? " · " + new Date(f.at).toLocaleDateString("en-GB") : ""}</small></span>
        {!fixture && <a className="btn btn-sm" href={"/api/imds-master/attachments?id=" + encodeURIComponent(f.id)}>Download</a>}
        {canEdit && <button type="button" className="btn btn-sm ob-danger" onClick={() => void library(undefined, f)}>Remove</button>}</li>)}
        {!files.length && <li className="ob-hint">No standard files yet.</li>}</ul>
      {canEdit && <DropZone files={drop} maxMb={3} hint="Attached exactly as uploaded · max 3 MB each" onChange={(next) => { const added = next.filter((f) => !drop.includes(f)); setDrop([]); added.forEach((f) => void library(f)); }}/>}
    </details>

    <section className="ob-history" aria-label="History"><h3>History</h3>
      <div className="table-scroll ob-table"><table className="register-table"><thead><tr><th scope="col">When</th><th scope="col">Automation</th><th scope="col">What</th><th scope="col">Handed off</th><th scope="col">Failed</th><th scope="col">Skipped</th><th scope="col">Note</th></tr></thead>
        <tbody>{(info?.runs || []).map((r, i) => <tr key={i}><td>{when(String(r.at))}</td><td>{String(r.name || r.automation || "—")}</td><td>{r.kind === "notice" ? `${r.test ? "Test reminder" : "Reminder"} → ${((r.to as string[]) || []).join(", ")}` : r.manual ? "Send now" : "Scheduled run"}</td>
          <td>{r.kind === "notice" ? (r.ok ? "✓" : "—") : Number(r.sent || 0)}</td><td>{Number(r.failed || 0) ? <b className="ob-warn">{String(r.failed)}</b> : 0}</td><td>{Number(r.skipped || 0)}</td><td>{String(r.error || r.note || "")}{Number(r.failed || 0) > 0 && Array.isArray(r.suppliers) && <details className="ob-fails"><summary>Why it failed</summary><ul>
            {(r.suppliers as { s: string; st: string; e: string | null }[]).filter((x) => x.st === "FAILED" || (x.e && x.st !== "SENT" && x.st !== "SKIPPED")).slice(0, 30).map((x) => <li key={x.s}><b>{x.s}</b>: {x.e || "no reason given"}</li>)}</ul></details>}</td></tr>)}
          {!info?.runs?.length && <tr><td colSpan={7}>Nothing has run yet.</td></tr>}</tbody></table></div>
    </section>
  </div>;
}
