"use client";

import { useMemo, useRef, useState } from "react";
import { MANUAL_STATUSES, type Action } from "@/lib/imds-master/part-log";
import {
  classifyTrackerStatus,
  dateLabel,
  generalStatuses,
  normalizePartSearch,
  partStatuses,
  type PartStatus,
  type TrackerDueDates,
  type TrackerModel,
  type TrackerPart,
  type TrackerSupplier,
} from "@/lib/tracker/shared-master";
import type { MasterContact } from "./use-shared-master";
import { ModelChips, SubmissionBar } from "./tracker-progress";
import { TrackerPartActions, type PartActionsHandle } from "./tracker-part-actions";
import { Menu, type MenuItem } from "./row-menu";
import { TrackerAddParts } from "./tracker-add-parts";

type Props = {
  supplier: TrackerSupplier;
  parts: TrackerPart[];
  models: TrackerModel[];
  contacts: MasterContact[];
  due: TrackerDueDates;
  canEdit: boolean;
  fixture: boolean;
  onSaved: () => void;
  close: () => void;
  pdf: (supplier: string) => Promise<void>;
  reminder: string;
  clarification: string;
};

const GLYPH: Record<PartStatus, string> = { complete: "✓", process: "◐", missing: "✕", rejected: "⊘", review: "?", stop: "■" };
const iso = (d: Date | null) => (d ? new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : "");
const manual = (p: TrackerPart) => Array.isArray(p.source.manual_overrides) && (p.source.manual_overrides as unknown[]).map(String).includes("imds_status");

/** Where a part's target date comes from: the supplier × model due date, the model deadline, or this part only. */
function dateSource(p: TrackerPart, due: TrackerDueDates, models: TrackerModel[]) {
  const d = iso(p.targetDate);
  if (!d) return "No date";
  if (due.suppliers[p.company + "|" + p.model] === d) return "Supplier due";
  if ((models.find((m) => m.key === p.model)?.deadlineIso || due.models[p.model]) === d) return "Model deadline";
  return "This part only";
}

async function partOps(body: Record<string, unknown>) {
  const res = await fetch("/api/imds-master/part-ops", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "The shared master could not be updated (HTTP " + res.status + ").");
  return data as { updated?: number; note?: string; powerAutomate?: { configured?: boolean } };
}

/**
 * The supplier drawer of the legacy Tracker, native: part search (dash-insensitive), status menu per part
 * (Not Submitted Yet / Working / Accepted / Rejected, manual override + "Follow the workbook again"), one Actions
 * menu per part, bulk actions for the selection, supplier due dates per model with "Apply to all", Supplier PDF,
 * Export Excel and Add part numbers. Every write goes through the existing APIs with all master IDs of a
 * consolidated part; success is shown only after the server confirms.
 */
export function TrackerSupplierDrawer({ supplier, parts, models, contacts, due, canEdit, fixture, onSaved, close, pdf, reminder, clarification }: Props) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<PartStatus | "">("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null);
  const actionsRef = useRef<PartActionsHandle>(null);
  const [dueDraft, setDueDraft] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const live = useRef(false);
  const contact = contacts.find((c) => c.company.toUpperCase() === supplier.company.toUpperCase());

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/\s+/g, ""), n = normalizePartSearch(q);
    return supplier.parts.filter((p) => (!status || p.status === status) &&
      (!t || (p.partNo + p.partName).toLowerCase().replace(/\s+/g, "").includes(t) || (n.length >= 3 && normalizePartSearch(p.partNo).includes(n))));
  }, [supplier.parts, q, status]);
  const sel = supplier.parts.filter((p) => picked.includes(p.masterId));
  const allOn = rows.length > 0 && rows.every((p) => picked.includes(p.masterId));
  const say = (kind: "ok" | "err" | "info", text: string) => setNote({ kind, text });
  const open = (action: Action, list: TrackerPart[]) => actionsRef.current?.open(action, list);

  async function run(label: string, body: Record<string, unknown>, ok: string) {
    if (live.current) return;
    live.current = true; setBusy(label); setNote(null);
    try {
      const r = await partOps(body);
      say(r.updated ? "ok" : "info", r.updated ? ok + (r.powerAutomate?.configured === false ? " · Excel sync is not set up" : "") : r.note || "Nothing to change.");
      setPicked([]);
      onSaved();
    } catch (e) { say("err", (e instanceof Error ? e.message : String(e)) + " Nothing was changed for the failed parts; try again."); }
    finally { live.current = false; setBusy(""); }
  }
  const ids = (list: TrackerPart[]) => [...new Set(list.flatMap((p) => p.sourceIds))];
  function setStatusFor(list: TrackerPart[], raw: string) {
    const todo = list.filter((p) => p.status !== "review" && p.status !== "stop" && p.statusRaw.toUpperCase() !== raw);
    const label = partStatuses[classifyTrackerStatus(raw)].label;
    if (!todo.length) { say("info", "Already " + label + "."); return; }
    if (todo.length > 20 && !window.confirm(`Set ${todo.length} parts to ${label}? Each keeps it until changed here or "Follow the workbook again".`)) return;
    void run("status", { action: "set-status", ids: ids(todo), status: raw }, `${todo.length === 1 ? todo[0].partNo : todo.length + " parts"} → ${label}`);
  }
  function statusItems(list: TrackerPart[]): MenuItem[] {
    const cur = list.length === 1 ? list[0].status : null;
    const items: MenuItem[] = MANUAL_STATUSES.map((raw) => {
      const k = classifyTrackerStatus(raw);
      return { label: k === "complete" ? "Accepted (Submitted)" : partStatuses[k].label, glyph: GLYPH[k], tone: "trk-st-" + k, current: cur === k, run: () => setStatusFor(list, raw) };
    });
    if (list.some(manual)) items.push({ sep: true }, { label: "Follow the workbook again", sub: "The next import sets the status", glyph: "↺", run: () => void run("status", { action: "follow-workbook", ids: ids(list.filter(manual)) }, "The status follows the workbook again from the next import") });
    return items;
  }
  const actionItems = (p: TrackerPart): MenuItem[] => [
    { label: "Change part number…", sub: "New suffix, ECI", glyph: "✎", disabled: p.sourceIds.length !== 1, run: () => open("renumber", [p]) },
    { label: "Set target date…", glyph: "▦", run: () => open("set-target", [p]) },
    { label: "Move to another supplier or model…", glyph: "⇄", run: () => open("reassign", [p]) },
    { sep: true },
    { label: "Move to Check", sub: "Not theirs or wrong model", glyph: "?", tone: "trk-st-review", run: () => open("to-check", [p]) },
    { label: "Stop run…", sub: "No longer running", glyph: "■", danger: true, run: () => open("stop-run", [p]) },
  ];

  async function saveDue(model: string, apply: boolean) {
    const key = supplier.company + "|" + model, value = Object.hasOwn(dueDraft, key) ? dueDraft[key] : (due.suppliers[key] || "");
    const target = value || models.find((m) => m.key === model)?.deadlineIso || due.models[model] || "";
    const list = supplier.parts.filter((p) => p.model === model);
    if (live.current) return;
    live.current = true; setBusy("due"); setNote(null);
    try {
      if (Object.hasOwn(dueDraft, key) && dueDraft[key] !== (due.suppliers[key] || "")) {
        const suppliers = { ...due.suppliers }; if (value) suppliers[key] = value; else delete suppliers[key];
        const res = await fetch("/api/imds-master/settings", { method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: "due_dates", baseVersion: due.version, value: { models: due.models, suppliers } }) });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(res.status === 409 ? "Someone else changed the due dates. The latest dates are loaded; check and save again." : j.error || "The due date could not be saved.");
      }
      if (apply && target && list.length) await partOps({ action: "set-target", ids: ids(list), date: target });
      setDueDraft((d) => { const n = { ...d }; delete n[key]; return n; });
      say("ok", apply ? `Target date ${dateLabel(new Date(target + "T00:00:00"))} applied to ${list.length} part(s)` : "Supplier due date saved for the whole team.");
    } catch (e) { say("err", e instanceof Error ? e.message : String(e)); }
    finally { live.current = false; setBusy(""); onSaved(); }
  }

  async function excel() {
    if (busy) return; setBusy("xlsx");
    try {
      const { supplierXlsx } = await import("@/lib/tracker/supplier-xlsx");
      const f = await supplierXlsx(supplier.company, supplier.parts, models);
      if (!f.count) { say("info", "This supplier has no parts to export."); return; }
      const a = document.createElement("a"); a.href = URL.createObjectURL(f.blob); a.download = f.name; document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      say("ok", "Excel downloaded · " + f.name);
    } catch (e) { say("err", "The Excel file could not be made: " + (e instanceof Error ? e.message : String(e))); }
    finally { setBusy(""); }
  }
  async function makePdf() {
    if (busy) return; setBusy("pdf");
    try { await pdf(supplier.company); say("ok", "Supplier PDF downloaded."); }
    catch (e) { say("err", "The PDF could not be made: " + (e instanceof Error ? e.message : String(e))); }
    finally { setBusy(""); }
  }

  return (
    <>
      <div className="trk-drawer-head">
        <div>
          <h2 id="trk-supplier-title">{supplier.company}</h2>
          <p className="trk-muted">{supplier.parts[0]?.vendorCode ? supplier.parts[0].vendorCode + " · " : ""}{contact?.pic ? "PIC · " + contact.pic : "No PIC e-mail in the contact list"}</p>
        </div>
        <button type="button" className="btn" onClick={close} aria-label="Close supplier">Close</button>
      </div>
      <ModelChips keys={supplier.models} models={models} />
      <SubmissionBar counts={supplier.counts} label={supplier.company} />

      {canEdit && (
        <section className="trk-due" aria-label="Due dates for this supplier">
          <h3>Due dates for this supplier <span className="trk-muted">Leave empty to use the model deadline. Saved for the whole team.</span></h3>
          {supplier.models.map((m) => {
            const model = models.find((x) => x.key === m), key = supplier.company + "|" + m;
            const value = Object.hasOwn(dueDraft, key) ? dueDraft[key] : (due.suppliers[key] || "");
            const want = value || model?.deadlineIso || due.models[m] || "";
            const list = supplier.parts.filter((p) => p.model === m), differ = want ? list.filter((p) => iso(p.targetDate) !== want).length : 0;
            return <div className="trk-due-row" key={m}>
              <span className="trk-due-model">{model?.label || m}<small className="trk-muted">Model: {model?.deadlineIso || due.models[m] ? dateLabel(new Date((model?.deadlineIso || due.models[m]) + "T00:00:00")) : "no deadline"}</small></span>
              <input type="date" value={value} aria-label={"Supplier due date for " + (model?.label || m)} onChange={(e) => setDueDraft((d) => ({ ...d, [key]: e.target.value }))} />
              {Object.hasOwn(dueDraft, key) && dueDraft[key] !== (due.suppliers[key] || "") && <button type="button" className="btn" disabled={!!busy} onClick={() => void saveDue(m, false)}>Save</button>}
              <button type="button" className="btn" disabled={!!busy || !want || !list.length} onClick={() => void saveDue(m, true)}>
                Apply to all {list.length} part{list.length === 1 ? "" : "s"}{differ ? <span className="trk-pill-warn">{differ} differ</span> : null}
              </button>
            </div>;
          })}
        </section>
      )}

      <div className="trk-row trk-drawer-tools">
        <a className="btn btn-primary" href={reminder}>Send reminder</a>
        <button type="button" className="btn" disabled={!!busy} onClick={() => void makePdf()}>{busy === "pdf" ? "Making PDF…" : "Supplier PDF"}</button>
        <button type="button" className="btn" disabled={!!busy} onClick={() => void excel()}>{busy === "xlsx" ? "Making Excel…" : "Export Excel"}</button>
        <a className="btn" href={clarification} title="Supplier clarification workbook (still in the existing Tracker)">Clarification file ↗</a>
      </div>

      <div className="trk-row trk-drawer-filter">
        <div className="trk-chips" role="group" aria-label="Part status">
          <button type="button" className="trk-chip" aria-pressed={!status} onClick={() => setStatus("")}>All <b>{supplier.parts.length}</b></button>
          {generalStatuses.map((k) => <button type="button" key={k} className="trk-chip" aria-pressed={status === k} onClick={() => setStatus(status === k ? "" : k)}>{partStatuses[k].label} <b>{supplier.counts[k]}</b></button>)}
        </div>
      </div>
      <div className="trk-row trk-drawer-search">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a part number or name" aria-label="Find a part number or name" />
        {canEdit && <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>+ Add part numbers</button>}
      </div>

      {canEdit && sel.length > 0 && (
        <div className="trk-selbar" role="region" aria-label="Selected parts">
          <b>{sel.length} selected</b>
          <Menu label={`Set status of ${sel.length} selected parts`} title={`Status of ${sel.length} selected`} button="Set status ▾" items={() => statusItems(sel)} disabled={!!busy} />
          <button type="button" className="btn" onClick={() => open("set-target", sel)}>Target date…</button>
          <button type="button" className="btn" onClick={() => open("to-check", sel)}>Move to Check</button>
          <button type="button" className="btn" onClick={() => open("stop-run", sel)}>Stop run</button>
          <button type="button" className="btn" onClick={() => open("reassign", sel)}>Move…</button>
          <button type="button" className="btn btn-ghost" onClick={() => setPicked([])}>Clear</button>
        </div>
      )}
      {note && <p className={"trk-note trk-note-" + note.kind} role={note.kind === "err" ? "alert" : "status"}>{note.text}</p>}

      <div className="trk-table-wrap">
        <table className="trk-table trk-parts">
          <thead>
            <tr>
              {canEdit && <th scope="col" className="trk-sel"><input type="checkbox" aria-label="Select all shown parts" checked={allOn} onChange={(e) => setPicked((cur) => e.target.checked ? [...new Set([...cur, ...rows.map((p) => p.masterId)])] : cur.filter((id) => !rows.some((p) => p.masterId === id)))} /></th>}
              <th scope="col">Part</th><th scope="col">Model</th><th scope="col">Target date</th><th scope="col">Status</th>{canEdit && <th scope="col"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const on = picked.includes(p.masterId), m = models.find((x) => x.key === p.model);
              return <tr key={p.masterId || p.partNo} className={on ? "trk-picked" : undefined}>
                {canEdit && <td className="trk-sel"><input type="checkbox" aria-label={"Select " + (p.partNo || "part")} checked={on} onChange={(e) => setPicked((cur) => e.target.checked ? [...cur, p.masterId] : cur.filter((id) => id !== p.masterId))} /></td>}
                <th scope="row"><b className="trk-mono">{p.partNo || "—"}</b><small>{p.partName}{p.sourceCount > 1 ? ` · ${p.sourceCount} master rows` : ""}</small></th>
                <td><span className="trk-model-chip" style={{ "--model-accent": m?.color } as React.CSSProperties}>{m?.label || p.model}</span></td>
                <td>{p.targetDate ? dateLabel(p.targetDate) : "—"}<small className="trk-muted">{dateSource(p, due, models)}{p.pastDue ? " · past due" : ""}{p.promiseDate ? " · supplier plan " + p.promiseDate : ""}</small></td>
                <td>
                  {canEdit
                    ? <Menu className="trk-status-pick" label={`Status of ${p.partNo || "part"}: ${partStatuses[p.status].label}. Change status`} title={"Status of " + (p.partNo || "part")}
                        button={<><span className={"trk-badge trk-st-" + p.status}><span aria-hidden="true">{GLYPH[p.status]}</span>{partStatuses[p.status].label}</span><span aria-hidden="true" className="trk-caret">▾</span></>}
                        items={() => statusItems([p])} disabled={!!busy} />
                    : <span className={"trk-badge trk-st-" + p.status}><span aria-hidden="true">{GLYPH[p.status]}</span>{partStatuses[p.status].label}</span>}
                  {manual(p) && <small className="trk-manual" title="Set by hand in the Tracker. The workbook import keeps it until Follow the workbook again.">Set by hand</small>}
                </td>
                {canEdit && <td className="trk-act"><Menu label={"More actions for " + (p.partNo || "part")} title={p.partNo || "Part"} button="Actions ▾" items={() => actionItems(p)} /></td>}
              </tr>;
            })}
            {!rows.length && <tr><td colSpan={canEdit ? 6 : 4}><p role="status">{q ? "No part matches. Clear the search to see every part." : "No parts in this status."}</p></td></tr>}
          </tbody>
        </table>
      </div>

      {canEdit && <TrackerPartActions ref={actionsRef} hideButtons selected={sel} actions={[]} models={models} parts={parts} contacts={contacts} onSaved={() => { setPicked([]); onSaved(); }} />}
      {canEdit && adding && <TrackerAddParts company={supplier.company} models={models.filter((m) => m.key !== "__UNASSIGNED__")} fixture={fixture} close={(added) => { setAdding(false); if (added) { say("ok", `${added} part number(s) added.`); onSaved(); } }} />}
    </>
  );
}
