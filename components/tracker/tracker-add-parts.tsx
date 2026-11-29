"use client";
import { useEffect, useRef, useState } from "react";
import type { TrackerModel } from "@/lib/tracker/shared-master";

type Row = { line: number; partNo: string; partName: string; model: string; status: string; plan: string | null; filled: string[]; errors: string[]; warnings: string[] };
type Preview = { rows: Row[]; columns: { header: boolean } & Record<string, number | boolean>; supplier?: { vendorCode?: string; email?: string } };

/**
 * "+ Add part numbers" (legacy addPartsFlow): paste rows → the server recognises the columns and fills supplier,
 * vendor code, PIC e-mail, model, status and plan date → the person checks Ready / Check / Not added → only the
 * clean rows are added (existing /api/imds-master/parts/add, preview then commit).
 */
export function TrackerAddParts({ company, models, close }: { company: string; models: TrackerModel[]; fixture: boolean; close: (added: number) => void }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  const [model, setModel] = useState(models[0]?.key || "");
  const [status, setStatus] = useState("NOT SUBMITTED YET");
  const [prev, setPrev] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { dlg.current?.showModal(); }, []);
  async function call(mode: "preview" | "commit") {
    if (busy) return;
    setBusy(true); setErr("");
    try {
      const res = await fetch("/api/imds-master/parts/add", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode, text, company, model, status }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { if (j.rows) setPrev(j); throw new Error(j.error || "HTTP " + res.status); }
      if (mode === "preview") setPrev(j); else { dlg.current?.close(); close(Number(j.added) || 0); }
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  const ready = prev ? prev.rows.filter((r) => !r.errors.length) : [];
  return <dialog ref={dlg} className="trk-action-dialog trk-add-dialog" aria-labelledby="trk-add-title" onCancel={(e) => { if (busy) e.preventDefault(); }} onClose={() => close(0)}>
    <h2 id="trk-add-title">Add part numbers · {company}</h2>
    {!prev ? <>
      <p className="trk-muted">Paste rows from Excel, an e-mail or a list. Any column order, with or without a header; only the part number is required.</p>
      <label>Rows<textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} autoFocus spellCheck={false} placeholder={"P/No.\tPart Name\tModel\tPlan\n12345-AB678\tBRACKET\t737D\t15/12/2026"} /></label>
      <div className="trk-row">
        <label>Model when the row has none<select value={model} onChange={(e) => setModel(e.target.value)}>{models.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select></label>
        <label>Status<select value={status} onChange={(e) => setStatus(e.target.value)}>{["NOT SUBMITTED YET", "WORKING", "ACCEPTED", "REJECTED"].map((s) => <option key={s}>{s}</option>)}</select></label>
      </div>
    </> : <>
      <p className="trk-muted">{ready.length} ready · {prev.rows.length - ready.length} not added{prev.supplier?.vendorCode ? " · vendor code " + prev.supplier.vendorCode : ""}. <button type="button" className="trk-link" onClick={() => setPrev(null)}>← Change the pasted rows</button></p>
      <div className="trk-table-wrap trk-add-rows"><table className="trk-table"><thead><tr><th scope="col">Result</th><th scope="col">Part</th><th scope="col">Model</th><th scope="col">Plan</th><th scope="col">Notes</th></tr></thead><tbody>
        {prev.rows.map((r) => <tr key={r.line}><td><span className={"trk-badge " + (r.errors.length ? "trk-st-missing" : r.warnings.length ? "trk-st-process" : "trk-st-complete")}>{r.errors.length ? "Not added" : r.warnings.length ? "Check" : "Ready"}</span></td>
          <th scope="row"><b className="trk-mono">{r.partNo || "—"}</b><small>{r.partName}</small></th><td>{r.model}</td><td>{r.plan || "—"}</td>
          <td><small>{[...r.errors, ...r.warnings, ...r.filled].join(" · ")}</small></td></tr>)}
      </tbody></table></div>
    </>}
    {err && <p role="alert">{err}</p>}
    <div className="trk-row">
      <button type="button" className="btn" disabled={busy} onClick={() => dlg.current?.close()}>Cancel</button>
      {!prev ? <button type="button" className="btn btn-primary" disabled={busy || !text.trim()} onClick={() => void call("preview")}>{busy ? "Checking…" : "Check the rows"}</button>
        : <button type="button" className="btn btn-primary" disabled={busy || !ready.length} onClick={() => void call("commit")}>{busy ? "Adding…" : `Add ${ready.length} part number${ready.length === 1 ? "" : "s"}`}</button>}
    </div>
  </dialog>;
}
