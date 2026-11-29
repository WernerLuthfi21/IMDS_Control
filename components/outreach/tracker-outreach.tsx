"use client";
// Tracker scope of Follow-up & Campaigns: the Tracker's own data and engines (queues, composer, scheduled e-mails with
// PDF / Excel, WhatsApp blast) placed in the shared layout. Used by the Tracker's Follow-up view and by /follow-up.
import { useCallback, useEffect, useState } from "react";
import { TrackerComposer, type Account } from "@/components/tracker/tracker-composer";
import { TrackerWhatsApp } from "@/components/tracker/tracker-whatsapp";
import { TrackerQueues } from "@/components/tracker/tracker-queues";
import { confirmAction } from "@/components/ui/confirm-dialog";
import { DEFAULT_CONFIG, KIND_LABEL, KINDS, PLACEHOLDERS as FC_PLACEHOLDERS, sanitizeConfig, type FollowupConfig, type Kind } from "@/lib/followup/center";
import { DAY_NAMES, newAutomation, type Automation } from "@/lib/followup/schedule";
import type { Directory } from "@/lib/followup/directory";
import type { LibraryFile } from "@/lib/followup/library";
import type { TrackerDueDates, TrackerModel, TrackerPart } from "@/lib/tracker/shared-master";
import { DEFAULT_TEMPLATES, PLACEHOLDERS } from "@/lib/outreach/templates";
import { AutoSend } from "./auto-send";
import { DropZone, NoteLine, SendBar, Step, Steps, toBase64, useOutreachTemplates, type Note } from "./kit";
import { EmailSender } from "./senders";
import { TemplateStudio, type Item } from "./template-studio";
import type { Mode, Section } from "./outreach-hub";

type FileInfo = Omit<LibraryFile, "base64">;
export type TrackerProps = { modelScope: string; parts: TrackerPart[]; models: TrackerModel[]; due: TrackerDueDates; fixture: boolean; compose: (company: string) => string; supplierPdf: (company: string) => Promise<{ name: string; base64: string }> };

const FC_SAMPLE: Record<string, string> = { supplier: "PT Contoh Komponen", code: "S1234", count: "4", projects: "D26A", deadlines: "15 Dec 2026", partlist: "1. 90910-AB123 …", models: "D26A", modelshort: "D26A", sender: "Werner", sendername: "Abdullah Luthfi Werner", greeting: "Dear Sir/Madam", date: "1 Dec 2026", updated: "30 Nov 2026", duedate: "15 Dec 2026" };

export function useTrackerFollowup(fixture: boolean) {
  const [settings, setSettings] = useState<{ value: FollowupConfig; version: number } | null>(fixture ? { value: DEFAULT_CONFIG, version: 1 } : null);
  const [canEdit, setCanEdit] = useState(fixture), [files, setFiles] = useState<FileInfo[]>([]), [error, setError] = useState("");
  const [account, setAccount] = useState<Account>(fixture ? { canDraft: true, configured: false, canSend: false, me: "fixture@example.invalid" } : {});
  const [dir, setDir] = useState<Directory | null>(null);
  useEffect(() => {
    if (fixture) return;
    const c = new AbortController();
    const read = async (url: string) => { const r = await fetch(url, { cache: "no-store", signal: c.signal }); if (!r.ok) throw new Error("Could not load follow-up configuration."); return r.json(); };
    Promise.all([read("/api/imds-master/settings?key=followup_config"), read("/api/imds-master/followups"), read("/api/imds-master/attachments")])
      .then(([cfg, acc, lib]) => { setAccount(acc); setSettings({ value: sanitizeConfig(cfg.value), version: cfg.version }); setCanEdit(Boolean(acc.canConfigure) && !cfg.tableMissing); setFiles(lib.files ?? []); })
      .catch((e) => { if (!c.signal.aborted) setError(e.message); });
    return () => c.abort();
  }, [fixture]);
  useEffect(() => {
    const c = new AbortController();
    fetch("/api/imds-master/settings?key=directory", { cache: "no-store", signal: c.signal }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j?.value) setDir(j.value as Directory); }).catch(() => { /* recipients fall back to the master e-mail */ });
    return () => c.abort();
  }, []);
  const save = useCallback(async (value: FollowupConfig) => {
    if (!settings || !canEdit) throw new Error("Workspace configuration access is required.");
    let version = settings.version + 1;
    if (!fixture) {
      const r = await fetch("/api/imds-master/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: "followup_config", value, baseVersion: settings.version }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || "Could not save configuration."); version = j.version;
    }
    setSettings({ value: sanitizeConfig(value), version });
  }, [settings, canEdit, fixture]);
  return { settings, canEdit, files, setFiles, account, dir, error, save };
}

export function TrackerOutreach({ section, mode, props }: { section: Section; mode: Mode; props: TrackerProps }) {
  const t = useTrackerFollowup(props.fixture), tpl = useOutreachTemplates(props.fixture);
  if (t.error) return <p role="alert" className="ob-note ob-note-err">{t.error}</p>;
  if (!t.settings) return <p role="status" className="ob-hint">Loading follow-up settings…</p>;
  const cfg = t.settings.value;
  if (section === "who") return <TrackerQueues parts={props.parts} models={props.models} due={props.due} fixture={props.fixture} compose={props.compose} modelScope={props.modelScope}/>;
  if (section === "email" && mode === "manual") return <TrackerComposer parts={props.parts} models={props.models} due={props.due} config={cfg} dir={t.dir} files={t.files} account={t.account} fixture={props.fixture} supplierPdf={props.supplierPdf} reviewHref={props.compose} modelScope={props.modelScope}/>;
  if (section === "email") return <TrackerEmailAuto config={cfg} canEdit={t.canEdit} save={t.save} fixture={props.fixture} files={t.files} setFiles={t.setFiles}/>;
  if (section === "whatsapp" && mode === "manual") return <TrackerWhatsApp parts={props.parts} models={props.models} dir={t.dir} fixture={props.fixture}/>;
  if (section === "whatsapp") return <AutoSend scope="tracker" channel="whatsapp" templates={tpl.list} fixture={props.fixture}
    audience={{ kind: "imds", label: "Every supplier with open parts (not submitted or rejected) that has a WhatsApp number in the Directory. Each supplier gets their own part list; a weekly schedule refreshes it before every run." }}/>;
  // Templates: Tracker e-mail templates (followup_config, used by Compose and the scheduled e-mails) + Tracker WhatsApp.
  const items: Item[] = [...cfg.templates.map((x) => ({ id: "fc:" + x.id, channel: "email" as const, name: x.name, subject: x.subject, body: x.body, group: KIND_LABEL[x.kind], builtIn: DEFAULT_CONFIG.templates.some((d) => d.id === x.id) })),
    ...tpl.list.filter((x) => x.scope === "tracker" && x.channel === "whatsapp")];
  async function saveAll(list: Item[]) {
    const kindOf = (it: Item) => cfg.templates.find((x) => "fc:" + x.id === it.id)?.kind || (KINDS.find((k) => KIND_LABEL[k] === it.group) as Kind) || "followup";
    const email = list.filter((x) => x.channel === "email").map((x) => ({ id: x.id.replace(/^fc:/, ""), kind: kindOf(x), name: x.name, subject: x.subject, body: x.body }));
    await t.save({ ...cfg, templates: email });
    await tpl.save([...tpl.list.filter((x) => !(x.scope === "tracker" && x.channel === "whatsapp")), ...list.filter((x) => x.channel === "whatsapp").map((x) => ({ ...x, scope: "tracker" as const, channel: "whatsapp" as const }))]);
  }
  return <TemplateStudio items={items} save={saveAll} canEdit={t.canEdit} newId={(c) => (c === "email" ? "fc:t-" : "tracker-wa-") + Math.random().toString(36).slice(2, 9)}
    fields={(c) => c === "email" ? FC_PLACEHOLDERS.map((p) => { const k = p.slice(1, -1); return { key: k, label: k, sample: FC_SAMPLE[k] || k }; }) : PLACEHOLDERS.tracker}
    defaults={(id) => { const d = DEFAULT_CONFIG.templates.find((x) => "fc:" + x.id === id); if (d) return { id, channel: "email", name: d.name, subject: d.subject, body: d.body }; const w = DEFAULT_TEMPLATES.find((x) => x.id === id); return w && { ...w }; }}/>;
}

type Ready = { cron: boolean; serviceKey: boolean; flow: boolean };
type Planned = { supplier: string; to: string[]; subject: string; attachments: string[]; skip?: string };
type SavedAuto = Automation & { describe?: string; next?: string[] };

/** Tracker e-mail → Automate: per-supplier e-mails with the supplier PDF / Excel list / standard files, through Power Automate. */
function TrackerEmailAuto({ config, canEdit, save, fixture, files, setFiles }: { config: FollowupConfig; canEdit: boolean; save: (c: FollowupConfig) => Promise<void>; fixture: boolean; files: FileInfo[]; setFiles: (f: FileInfo[]) => void }) {
  const [info, setInfo] = useState<{ ready: Ready; automations: SavedAuto[]; canRun: boolean } | null>(fixture ? { ready: { cron: false, serviceKey: false, flow: false }, automations: config.automations, canRun: true } : null);
  const [a, setA] = useState<Automation>(() => ({ ...newAutomation(typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : "a-" + Date.now(), new Date().toISOString().slice(0, 10)), enabled: true }));
  const [busy, setBusy] = useState(""), [note, setNote] = useState<Note>(null), [plan, setPlan] = useState<Planned[] | null>(null), [drop, setDrop] = useState<File[]>([]);
  const load = useCallback(async () => {
    if (fixture) { setInfo((i) => i && { ...i, automations: config.automations }); return; }
    try { const r = await fetch("/api/imds-master/followups/schedule", { cache: "no-store" }); const j = await r.json(); if (r.ok) setInfo(j); else setNote({ k: "err", t: j.error }); } catch (e) { setNote({ k: "err", t: (e as Error).message }); }
  }, [fixture, config.automations]);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);
  const patch = (p: Partial<Automation>) => setA((x) => ({ ...x, ...p }));
  const post = async (body: unknown) => { const r = await fetch("/api/imds-master/followups/schedule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "HTTP " + r.status); return j; };
  async function store(enabled: boolean) {
    const next = { ...a, enabled };
    const list = config.automations.some((x) => x.id === next.id) ? config.automations.map((x) => (x.id === next.id ? next : x)) : [...config.automations, next];
    await save({ ...config, automations: list }); setA(next); await load();
  }
  async function run(kind: "preview" | "test" | "now" | "schedule") {
    if (busy) return; setBusy(kind === "preview" ? "preview" : kind); setNote(null);
    try {
      if (kind === "preview") { const j = await post({ action: "preview", automation: a }); setPlan(j.planned); setNote({ k: "info", t: `${j.planned.filter((p: Planned) => !p.skip).length} e-mail(s) would go out on ${new Date(j.runAt).toLocaleString("en-GB")}. Nothing was sent.` }); }
      else if (kind === "test") { const j = await post({ action: "sample-to-me", automation: a }); setNote({ k: j.ok ? "ok" : "err", t: j.ok ? `Test sent to ${j.to} (e-mail of ${j.supplier}, real attachments). ${j.note || ""}` : j.error }); }
      else if (kind === "schedule") { await store(true); setNote({ k: "ok", t: `Saved “${a.name}”. It runs automatically (cron) and reminds the PIC before each run.` }); }
      else {
        if (!(await confirmAction({ title: "Send these e-mails now?", body: "Each supplier gets their e-mail through the Power Automate flow now. A hand-off is not proof of delivery.", confirmLabel: "Blast now" }))) return;
        await store(a.enabled); const j = await post({ action: "run-now", id: a.id });
        setNote({ k: j.failed ? "err" : "ok", t: `${j.sent} handed off, ${j.failed} failed, ${j.skipped} skipped.` });
      }
    } catch (e) { setNote({ k: "err", t: (e as Error).message }); } finally { setBusy(""); }
  }
  async function library(file?: File, remove?: FileInfo) {
    try {
      if (fixture) { setFiles(file ? [...files, { id: "f" + files.length, name: file.name, contentType: file.type, size: file.size, by: "Fixture", at: new Date().toISOString() }] : files.filter((f) => f.id !== remove?.id)); return; }
      const base = "/api/imds-master/attachments";
      const res = file ? await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: file.name, contentType: file.type, base64: await toBase64(file) }) }) : await fetch(base + "?id=" + encodeURIComponent(remove!.id), { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json()).error || "Could not change the file library.");
      setFiles((await (await fetch(base, { cache: "no-store" })).json()).files ?? []);
    } catch (e) { setNote({ k: "err", t: (e as Error).message }); }
  }
  const ready = info?.ready;
  const tpls = config.templates.filter((x) => x.kind === a.kind);
  return <div className="ob-auto">
    <Steps tone="email">
      <Step n={1} title="Sender · Power Automate" done={ready?.flow}>
        <EmailSender ok={ready ? ready.flow : null}/>
        {ready && (!ready.cron || !ready.serviceKey) && <p className="ob-hint">Schedules also need <code>CRON_SECRET</code> and <code>SUPABASE_SERVICE_ROLE_KEY</code> in Vercel; Blast now and tests work without them.</p>}
      </Step>
      <Step n={2} title="Recipients" done>
        <p className="ob-hint">One e-mail per supplier with open parts, to the IMDS PIC from the Directory (middle management when there is no PIC).</p>
        <div className="ob-row ob-checks">
          <label><input type="checkbox" checked={a.includeWorking} onChange={(e) => patch({ includeWorking: e.target.checked })}/> Include parts in progress</label>
          <label><input type="checkbox" checked={a.onlyPastDue} onChange={(e) => patch({ onlyPastDue: e.target.checked })}/> Only past due</label>
          <label><input type="checkbox" checked={a.cc.buyer} onChange={(e) => patch({ cc: { ...a.cc, buyer: e.target.checked } })}/> CC PUD buyer</label>
          <label><input type="checkbox" checked={a.cc.mid} onChange={(e) => patch({ cc: { ...a.cc, mid: e.target.checked } })}/> CC middle management</label>
        </div>
      </Step>
      <Step n={3} title="Message & files">
        <div className="ob-row">
          <label className="ob-field">Type<select className="select-field" value={a.kind} onChange={(e) => patch({ kind: e.target.value as Automation["kind"], templateId: "" })}>{KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></label>
          <label className="ob-field ob-grow">Template<select className="select-field" value={a.templateId} onChange={(e) => patch({ templateId: e.target.value })}><option value="">Default template</option>{tpls.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        </div>
        <p className="ob-hint">Edit the wording in <b>Templates</b>. Files attached to every e-mail:</p>
        <div className="ob-row ob-checks">
          <label><input type="checkbox" checked={a.attachments.pdf} onChange={(e) => patch({ attachments: { ...a.attachments, pdf: e.target.checked } })}/> Supplier PDF (their parts)</label>
          <label><input type="checkbox" checked={a.attachments.xlsx} onChange={(e) => patch({ attachments: { ...a.attachments, xlsx: e.target.checked } })}/> Excel part list</label>
          {files.map((f) => <label key={f.id}><input type="checkbox" checked={a.attachments.library.includes(f.id)} onChange={(e) => patch({ attachments: { ...a.attachments, library: e.target.checked ? [...a.attachments.library, f.id] : a.attachments.library.filter((x) => x !== f.id) } })}/> {f.name}
            {canEdit && <button type="button" className="ob-x" aria-label={"Remove " + f.name + " from the library"} onClick={() => void library(undefined, f)}>×</button>}</label>)}
        </div>
        {canEdit && <DropZone files={drop} hint="Standard files (e.g. IMDS guideline) are kept in the shared library · max 3 MB each" maxMb={3} onChange={(next) => { const added = next.filter((f) => !drop.includes(f)); setDrop([]); added.forEach((f) => void library(f)); }}/>}
      </Step>
      <Step n={4} title="Send">
        <div className="ob-row">
          <label className="ob-field ob-grow">Name<input className="field" value={a.name} onChange={(e) => patch({ name: e.target.value })}/></label>
          <label className="ob-field">Repeat<select className="select-field" value={a.frequency} onChange={(e) => patch({ frequency: e.target.value as Automation["frequency"] })}><option value="weekly">Every week</option><option value="biweekly">Every 2 weeks</option><option value="monthly">Once a month</option></select></label>
          <label className="ob-field">Hour (WIB)<select className="select-field" value={a.hour} onChange={(e) => patch({ hour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}</select></label>
        </div>
        <div className="ob-days" role="group" aria-label="Days">{DAY_NAMES.map((d, i) => <button type="button" key={d} aria-pressed={a.days.includes(i)} className={a.days.includes(i) ? "on" : ""} onClick={() => patch({ days: a.days.includes(i) ? a.days.filter((x) => x !== i) : [...a.days, i].sort() })}>{d}</button>)}</div>
        <div className="ob-row"><button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void run("preview")}>{busy === "preview" ? "Checking…" : "Preview who gets what"}</button></div>
        <SendBar busy={busy} disabled={!canEdit || !a.days.length} count={plan ? plan.filter((p) => !p.skip).length || 1 : 1} onTest={() => void run("test")} onNow={() => void run("now")} onSchedule={() => void run("schedule")} picker={false} scheduleLabel="Save as schedule"/>
        {!canEdit && <p className="ob-hint">An admin or preparer runs Tracker automations.</p>}
        <NoteLine note={note}/>
        {plan && <ul className="ob-plan" aria-label="Preview">{plan.slice(0, 40).map((p) => <li key={p.supplier} className={p.skip ? "skip" : ""}><b>{p.supplier}</b><span>{p.skip ? "skipped: " + p.skip : p.to.join(", ") + " · " + (p.attachments.join(", ") || "no files")}</span></li>)}</ul>}
      </Step>
    </Steps>
    <section className="ob-list" aria-label="Your automations"><h3>Your automations <span className="ob-count">{(info?.automations || config.automations).length}</span></h3>
      {!(info?.automations || config.automations).length ? <p className="ob-hint">No schedule yet. Fill the steps above and press Save as schedule.</p> :
        <ul>{(info?.automations || config.automations).map((x: SavedAuto) => <li key={x.id}><div><b>{x.name}</b><span className="ob-hint">{x.describe || ""}{x.next?.[0] ? " · next " + new Date(x.next[0]).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : ""}</span></div>
          <span className={"status " + (x.enabled ? "status-green" : "status-gray")}>{x.enabled ? "on" : "paused"}</span>
          {canEdit && <><button type="button" className="btn btn-sm" onClick={() => setA(structuredClone(x))}>Edit</button>
            <button type="button" className="btn btn-sm" onClick={() => void save({ ...config, automations: config.automations.map((y) => (y.id === x.id ? { ...y, enabled: !y.enabled } : y)) }).then(load)}>{x.enabled ? "Pause" : "Resume"}</button>
            <button type="button" className="btn btn-sm" onClick={() => void confirmAction({ title: "Delete " + x.name + "?", body: "The schedule stops; sent e-mails stay in the log.", confirmLabel: "Delete" }).then(async (ok) => { if (ok) { await save({ ...config, automations: config.automations.filter((y) => y.id !== x.id) }); await load(); } })}>Delete</button></>}
        </li>)}</ul>}
    </section>
  </div>;
}
