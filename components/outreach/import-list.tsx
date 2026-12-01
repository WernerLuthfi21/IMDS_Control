"use client";
// Import list: drop an Excel / CSV file (or paste rows copied from Excel or an e-mail) and the recipients are read
// from it. Columns are recognised automatically and can be corrected; rows that only name a supplier are matched to
// the contacts the app already knows (IMDS PIC / engineer first). Nothing is sent from here: it only fills the list.
import { useEffect, useMemo, useState } from "react";
import { FileSpreadsheet, X } from "lucide-react";
import type { QuickRecipient } from "@/lib/comm/quick";
import type { Channel } from "@/lib/outreach/templates";
import { detectColumns, findHeader, parseText, planImport, toRows, type Column, type Known, type Role } from "@/lib/outreach/import-list";
import { knownContacts } from "./recipient-picker";

const ROLES: [Role, string][] = [["name", "Name"], ["company", "Supplier / company"], ["phone", "WhatsApp / phone"], ["email", "E-mail"], ["position", "Position"], ["field", "Extra {field}"], ["skip", "Ignore"]];
type Sheet = { name: string; rows: string[][] };

async function readFile(f: File): Promise<Sheet[]> {
  if (/\.(csv|txt|tsv)$/i.test(f.name) || f.type.startsWith("text/")) return [{ name: f.name, rows: parseText(await f.text()) }];
  if (!/\.xlsx$/i.test(f.name)) throw new Error("Use an .xlsx, .csv or .txt file (an old .xls: save it as .xlsx first), or paste the rows.");
  const [{ Workbook }, { trackerCell }] = await Promise.all([import("exceljs"), import("@/lib/tracker/shared-master")]);
  const book = new Workbook();
  await book.xlsx.load(await f.arrayBuffer());
  return book.worksheets.map((ws) => {
    const rows: string[][] = [];
    const last = Math.min(3000, ws.actualRowCount ? ws.rowCount : 0);
    for (let n = 1; n <= last; n++) {
      const row = ws.getRow(n);
      rows.push(Array.from({ length: Math.min(row.cellCount, 80) }, (_, c) => { const cell = row.getCell(c + 1); return cell.isMerged && cell.master.address !== cell.address ? "" : trackerCell(cell.value); }));
    }
    return { name: ws.name, rows: rows.filter((r) => r.some(Boolean)) };
  }).filter((s) => s.rows.length);
}

export function ImportList({ channel, onAdd }: { channel: Channel; onAdd: (list: QuickRecipient[]) => void }) {
  const [open, setOpen] = useState(false), [sheets, setSheets] = useState<Sheet[]>([]), [sheet, setSheet] = useState(0), [paste, setPaste] = useState("");
  const [cols, setCols] = useState<Column[] | null>(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false), [fileName, setFileName] = useState("");
  const [fromDb, setFromDb] = useState(true), [everyone, setEveryone] = useState(false), [known, setKnown] = useState<Known[] | null>(null);
  useEffect(() => { if (!open || known) return; let on = true; knownContacts(channel).then((k) => { if (on) setKnown(k); }, () => { if (on) setKnown([]); }); return () => { on = false; }; }, [open, known, channel]);

  const rows = useMemo(() => sheets[sheet]?.rows || [], [sheets, sheet]);
  const header = useMemo(() => findHeader(rows), [rows]);
  const columns = useMemo(() => cols || (rows.length ? detectColumns(rows, header) : []), [cols, rows, header]);
  const people = useMemo(() => (rows.length ? toRows(rows, header, columns) : []), [rows, header, columns]);
  const plan = useMemo(() => planImport(people, channel, known || [], { fromDatabase: fromDb, everyone }), [people, channel, known, fromDb, everyone]);
  const ok = plan.filter((p) => p.address), counts = { ready: plan.filter((p) => p.status === "ready").length, matched: plan.filter((p) => p.status === "matched").length, missing: plan.filter((p) => p.status === "missing").length };

  async function load(f: File | undefined) {
    if (!f) return;
    setBusy(true); setErr(""); setCols(null); setSheet(0);
    try { const s = await readFile(f); if (!s.length) throw new Error("The file has no rows."); setSheets(s); setFileName(f.name); }
    catch (e) { setErr((e as Error).message); setSheets([]); } finally { setBusy(false); }
  }
  function usePaste() { setCols(null); setSheet(0); setFileName("Pasted rows"); setSheets(paste.trim() ? [{ name: "Pasted", rows: parseText(paste) }] : []); }
  function add() {
    const seen = new Set<string>();
    onAdd(ok.filter((p) => !seen.has(p.address) && seen.add(p.address)).map((p) => ({ name: p.name || p.company || p.address, address: p.address, values: p.values })));
    setOpen(false); setSheets([]); setPaste(""); setCols(null);
  }
  const setRole = (i: number, role: Role) => setCols(columns.map((c) => (c.index === i ? { ...c, role } : c)));

  return <>
    <button type="button" className="ob-btn ob-btn-manual" aria-expanded={open} onClick={() => setOpen((v) => !v)}><FileSpreadsheet size={14} aria-hidden="true"/>Import list (Excel / CSV)</button>
    {open && <div className="ob-picker-box ob-import" role="dialog" aria-label="Import a list">
      <div className="ob-picker-head"><b>Import a list</b><button type="button" className="btn btn-sm" aria-label="Close" onClick={() => setOpen(false)}><X size={14} aria-hidden="true"/></button></div>
      <p className="ob-hint">Any table works: a supplier list, a contact sheet, an export. Columns are recognised by their title (Nama, Supplier, PIC, No HP / WA, Email, Jabatan…) or by what they hold. A list with only supplier names is fine: the contacts come from the database.</p>
      <div className="ob-import-in">
        <label className="ob-drop ob-import-file" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void load(e.dataTransfer.files[0]); }}>
          <input type="file" accept=".xlsx,.csv,.txt,.tsv,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="Import file" onChange={(e) => void load(e.target.files?.[0])}/>
          <span>{busy ? "Reading…" : <><b>Drop an Excel or CSV file</b> or click to choose</>}</span></label>
        <label className="ob-field ob-grow">Or paste rows (from Excel, an e-mail, one supplier per line…)
          <textarea className="textarea-field" rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={"Supplier\tPIC\tNo WA\nPT Contoh Komponen\tRina\t0812 3456 7890\nPT Contoh Baja"}/></label>
        <button type="button" className="btn btn-sm" disabled={!paste.trim()} onClick={usePaste}>Read pasted rows</button>
      </div>
      {err && <p className="ob-note ob-note-err" role="alert">{err}</p>}
      {rows.length > 0 && <>
        <div className="ob-row">
          <span className="ob-hint">{fileName}{sheets.length > 1 ? "" : ` · ${people.length} row(s)`}</span>
          {sheets.length > 1 && <label className="ob-field">Sheet<select className="select-field" value={sheet} onChange={(e) => { setSheet(Number(e.target.value)); setCols(null); }}>{sheets.map((s, i) => <option key={s.name + i} value={i}>{s.name} ({s.rows.length})</option>)}</select></label>}
        </div>
        <div className="ob-import-cols" role="group" aria-label="Columns">{columns.filter((c) => rows.some((r) => r[c.index])).map((c) => <label key={c.index} className="ob-field"><span title={c.title}>{c.title}</span>
          <select className="select-field" aria-label={"Column " + c.title} value={c.role} onChange={(e) => setRole(c.index, e.target.value as Role)}>{ROLES.map(([r, l]) => <option key={r} value={r}>{l}</option>)}</select></label>)}</div>
        <div className="ob-row">
          <label className="ob-checks"><input type="checkbox" checked={fromDb} onChange={(e) => setFromDb(e.target.checked)}/> No {channel === "email" ? "e-mail" : "number"} in a row: use the database contact of that supplier (IMDS PIC / engineer first)</label>
          {fromDb && <label className="ob-checks"><input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)}/> All contacts of that supplier</label>}
        </div>
        <p className="ob-import-sum" role="status"><b className="ob-ok">{counts.ready} from the list</b> · <b className="ob-ok">{counts.matched} from the database</b>{counts.missing ? <> · <b className="ob-warn">{counts.missing} not found</b></> : null}{!known ? " · loading the database…" : ""}</p>
        <div className="table-scroll ob-table ob-import-table"><table className="register-table"><thead><tr><th>Row</th><th>Recipient</th><th>Supplier</th><th>{channel === "email" ? "E-mail" : "WhatsApp"}</th><th>Source</th></tr></thead>
          <tbody>{plan.slice(0, 300).map((p, i) => <tr key={i} className={p.status === "missing" ? "ob-row-missing" : undefined}><td>{p.line}</td><td>{p.name || "—"}</td><td>{p.company || "—"}</td><td className="mono">{p.address ? (channel === "email" ? p.address : "+" + p.address) : "—"}</td>
            <td>{p.status === "ready" ? <span className="ob-ok">From the list</span> : p.status === "matched" ? <span className="ob-ok">{p.how}</span> : <span className="ob-warn">{p.how}</span>}</td></tr>)}</tbody></table></div>
        <div className="ob-row ob-picker-foot"><button type="button" className="ob-btn ob-btn-now" disabled={!ok.length} onClick={add}>Add {ok.length} recipient{ok.length === 1 ? "" : "s"}</button>
          {counts.missing > 0 && <span className="ob-hint">Rows not found are left out; add them by hand or fix the list.</span>}</div>
      </>}
    </div>}
  </>;
}
