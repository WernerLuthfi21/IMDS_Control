"use client";
// Tracker scope of Follow-up & Campaigns: the Tracker's own data and engines (queues, composer, scheduled e-mails with
// PDF / Excel, WhatsApp blast) placed in the shared layout. Used by the Tracker's Follow-up view and by /follow-up.
import { useCallback, useEffect, useState } from "react";
import { TrackerComposer, type Account } from "@/components/tracker/tracker-composer";
import { TrackerWhatsApp } from "@/components/tracker/tracker-whatsapp";
import { TrackerQueues } from "@/components/tracker/tracker-queues";
import { DEFAULT_CONFIG, KIND_LABEL, KINDS, PLACEHOLDERS as FC_PLACEHOLDERS, sanitizeConfig, type FollowupConfig, type Kind } from "@/lib/followup/center";
import type { Directory } from "@/lib/followup/directory";
import type { LibraryFile } from "@/lib/followup/library";
import type { TrackerDueDates, TrackerModel, TrackerPart } from "@/lib/tracker/shared-master";
import { DEFAULT_TEMPLATES, PLACEHOLDERS } from "@/lib/outreach/templates";
import { AutoSend, Automations } from "./auto-send";
import { TrackerAutomations } from "./tracker-automations";
import { TrackerRules } from "./tracker-rules";
import { useOutreachTemplates } from "./kit";
import { teamOf } from "@/lib/followup/team";
import { useComm, WaSender } from "./senders";
import { TemplateStudio, type Item } from "./template-studio";
import type { Mode, Section } from "./outreach-hub";

type FileInfo = Omit<LibraryFile, "base64">;
export type TrackerProps = { initialSupplier?: string; modelScope: string; parts: TrackerPart[]; models: TrackerModel[]; due: TrackerDueDates; fixture: boolean; compose: (company: string) => string; supplierPdf: (company: string) => Promise<{ name: string; base64: string }> };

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
  if (section === "email" && mode === "manual") return <TrackerComposer parts={props.parts} models={props.models} due={props.due} config={cfg} dir={t.dir} files={t.files} account={t.account} fixture={props.fixture} supplierPdf={props.supplierPdf} reviewHref={props.compose} modelScope={props.modelScope} initialSupplier={props.initialSupplier}/>;
  if (section === "email") return <TrackerAutomations config={cfg} canEdit={t.canEdit} save={t.save} fixture={props.fixture} files={t.files} setFiles={t.setFiles} models={props.models}/>;
  if (section === "whatsapp" && mode === "manual") return <TrackerWhatsApp parts={props.parts} models={props.models} dir={t.dir} fixture={props.fixture} team={teamOf(cfg)}/>;
  if (section === "whatsapp") return <TrackerWaAuto props={props} dir={t.dir}/>;
  // Templates: Tracker e-mail templates (followup_config, used by Compose and the scheduled e-mails) + Tracker WhatsApp.
  const items: Item[] = [...cfg.templates.map((x) => ({ id: "fc:" + x.id, channel: "email" as const, name: x.name, subject: x.subject, body: x.body, group: KIND_LABEL[x.kind], builtIn: DEFAULT_CONFIG.templates.some((d) => d.id === x.id) })),
    ...tpl.list.filter((x) => x.scope === "tracker" && x.channel === "whatsapp")];
  async function saveAll(list: Item[]) {
    const kindOf = (it: Item) => cfg.templates.find((x) => "fc:" + x.id === it.id)?.kind || (KINDS.find((k) => KIND_LABEL[k] === it.group) as Kind) || "followup";
    const email = list.filter((x) => x.channel === "email").map((x) => ({ id: x.id.replace(/^fc:/, ""), kind: kindOf(x), name: x.name, subject: x.subject, body: x.body }));
    await t.save({ ...cfg, templates: email });
    await tpl.save([...tpl.list.filter((x) => !(x.scope === "tracker" && x.channel === "whatsapp")), ...list.filter((x) => x.channel === "whatsapp").map((x) => ({ ...x, scope: "tracker" as const, channel: "whatsapp" as const }))]);
  }
  const studio = <TemplateStudio items={items} save={saveAll} canEdit={t.canEdit} newId={(c) => (c === "email" ? "fc:t-" : "tracker-wa-") + Math.random().toString(36).slice(2, 9)}
    fields={(c) => c === "email" ? FC_PLACEHOLDERS.map((p) => { const k = p.slice(1, -1); return { key: k, label: k, sample: FC_SAMPLE[k] || k }; }) : PLACEHOLDERS.tracker}
    defaults={(id) => { const d = DEFAULT_CONFIG.templates.find((x) => "fc:" + x.id === id); if (d) return { id, channel: "email", name: d.name, subject: d.subject, body: d.body }; const w = DEFAULT_TEMPLATES.find((x) => x.id === id); return w && { ...w }; }}/>;
  return <TrackerTemplates studio={studio} config={cfg} canEdit={t.canEdit} save={t.save} allowed={t.account.senders?.map((s) => (s.email || "").toLowerCase()).filter(Boolean)}/>;
}

/** Templates · Recipients & files · Signature & layout — like the Tracker's "Templates & rules". */
function TrackerTemplates({ studio, config, canEdit, save, allowed }: { studio: React.ReactNode; config: FollowupConfig; canEdit: boolean; save: (c: FollowupConfig) => Promise<void>; allowed?: string[] }) {
  const [part, setPart] = useState<"templates" | "recipients" | "signature">("templates");
  return <div className="ob-tpl-wrap">
    <div className="ob-seg" role="radiogroup" aria-label="Templates and rules">{([["templates", "Edit templates"], ["recipients", "Recipients & files"], ["signature", "Signature & layout"]] as const).map(([k, l]) =>
      <button key={k} type="button" role="radio" aria-checked={part === k} className={part === k ? "on" : ""} onClick={() => setPart(k)}>{l}</button>)}</div>
    {part === "templates" ? studio : <TrackerRules key={part} part={part} config={config} canEdit={canEdit} save={save} allowed={allowed}/>}
  </div>;
}

/** WhatsApp → Automate: sender status (WA Relay) on top, then the same blast screen as Manual, sent by the relay. */
function TrackerWaAuto({ props, dir }: { props: TrackerProps; dir: Directory | null }) {
  const comm = useComm(props.fixture), ready = Boolean(comm.data?.provider?.relays?.some((r) => r.connected)), tpl = useOutreachTemplates(props.fixture);
  const [how, setHow] = useState<"blast" | "auto">("blast");
  return <div className="ob-auto">
    <div className="ob-seg ob-seg-wrap" role="radiogroup" aria-label="WhatsApp automate">
      <button type="button" role="radio" aria-checked={how === "blast"} className={how === "blast" ? "on" : ""} onClick={() => setHow("blast")}>Blast a selection now</button>
      <button type="button" role="radio" aria-checked={how === "auto"} className={how === "auto" ? "on" : ""} onClick={() => setHow("auto")}>Automation — schedule with live data</button>
    </div>
    {how === "auto" ? <AutoSend scope="tracker" channel="whatsapp" templates={tpl.list} fixture={props.fixture}
      audience={{ kind: "live", source: "imds", label: "Suppliers with open parts (not submitted yet or rejected), read from the shared master and the Directory. Each gets their own part list; the list and the parts are refreshed before every run." }}/> : <>
      <section className="ob-step" aria-label="WhatsApp sender"><div className="ob-step-head"><span className="ob-step-n" aria-hidden="true">{ready ? "✓" : 1}</span><h3>Sender · your WhatsApp</h3></div><WaSender data={comm.data} reload={comm.load}/></section>
      <TrackerWhatsApp parts={props.parts} models={props.models} dir={dir} fixture={props.fixture} auto relayReady={ready} onSent={() => void comm.load()}/>
      <Automations data={comm.data} reload={comm.load} scope="tracker" channel="whatsapp"/>
    </>}
  </div>;
}
