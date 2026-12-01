"use client";
// Import list: drop an Excel / CSV file (or paste rows copied from Excel or an e-mail) and the recipients are read
// from it. Columns are recognised automatically and can be corrected; rows that only name a supplier are matched to
// the contacts the app already knows (IMDS PIC / engineer first). Nothing is sent from here: it only fills the list.
import { useEffect, useMemo, useState } from "react";
import { FileSpreadsheet, X } from "lucide-react";
import type { QuickRecipient } from "@/lib/comm/quick";
import type { Channel } from "@/lib/outreach/templates";
import { applyEdits, detectColumns, findHeader, parseText, planImport, sendable, toRows, type Column, type Known, type Planned, type Role } from "@/lib/outreach/import-list";
import { knownContacts } from "./recipient-picker";

const ROLES: [Role, string][] = [["company", "Supplier / company"], ["name", "Name"], ["position", "Position"], ["phone", "WhatsApp / phone"], ["email", "E-mail"],
  ["name2", "Backup: name / position"], ["phone2", "Backup: WhatsApp / phone"], ["email2", "Backup: e-mail"], ["field", "Extra {field}"], ["skip", "Ignore"]];
const shown = (channel: Channel, a: string) => (a ? (channel === "email" ? a : "+" + a) : "—");

/** Rows grouped under their supplier, in list order. */
function bySupplier(plan: Planned[]): [string, Planned[]][] {
  const m = new Map<string, Planned[]>();
  for (const p of plan) { const k = p.company || "(no supplier)"; m.set(k, [...(m.get(k) || []), p]); }
  return [...m];
}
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
  const [fromDb, setFromDb] = useState(true), [everyone, setEveryone] = useState(false), [backups, setBackups] = useState(true), [known, setKnown] = useState<Known[] | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({}), [confirmed, setConfirmed] = useState<Set<string>>(new Set()), [onlyIssues, setOnlyIssues] = useState(false);
  useEffect(() => { if (!open || known) return; let on = true; knownContacts(channel).then((k) => { if (on) setKnown(k); }, () => { if (on) setKnown([]); }); return () => { on = false; }; }, [open, known, channel]);

  const rows = useMemo(() => sheets[sheet]?.rows || [], [sheets, sheet]);
  const header = useMemo(() => findHeader(rows), [rows]);
  const columns = useMemo(() => cols || (rows.length ? detectColumns(rows, header) : []), [cols, rows, header]);
  const people = useMemo(() => (rows.length ? toRows(rows, header, columns) : []), [rows, header, columns]);
  const base = useMemo(() => planImport(people, channel, known || [], { fromDatabase: fromDb, everyone, backups }), [people, channel, known, fromDb, everyone, backups]);
  const plan = useMemo(() => applyEdits(base, channel, edits, confirmed), [base, channel, edits, confirmed]);
  const ok = useMemo(() => sendable(plan), [plan]);
  const hasBackup = people.some((p) => p.backup);
  const n = (f: (p: Planned) => boolean) => plan.filter(f).length;
  const counts = { suppliers: new Set(plan.filter((p) => p.address).map((p) => p.company)).size, main: n((p) => p.who === "main" && p.status === "ready"), backup: n((p) => p.who === "backup"), matched: n((p) => p.status === "matched"),
    fixed: n((p) => p.check === "fixed"), check: n((p) => p.status !== "missing" && (p.check === "check" || p.check === "bad")), missing: n((p) => p.status === "missing") };
  const issue = (p: Planned) => p.status === "missing" || p.check !== "ok";
  const groups = bySupplier(onlyIssues ? plan.filter(issue) : plan);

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
    setOpen(false); setSheets([]); setPaste(""); setCols(null); setEdits({}); setConfirmed(new Set());
  }
  const setRole = (i: number, role: Role) => setCols(columns.map((c) => (c.index === i ? { ...c, role } : c)));

  return <>
    <button type="button" className="ob-btn ob-btn-manual" aria-expanded={open} onClick={() => setOpen((v) => !v)}><FileSpreadsheet size={14} aria-hidden="true"/>Import list (Excel / CSV)</button>
    {open && <div className="ob-picker-box ob-import" role="dialog" aria-label="Import a list">
      <div className="ob-picker-head"><b>Import a list</b><button type="button" className="btn btn-sm" aria-label="Close" onClick={() => setOpen(false)}><X size={14} aria-hidden="true"/></button></div>
      <p className="ob-hint">Any table works: a supplier list, a contact sheet, an export. Columns are recognised by their title (Nama, Supplier, PIC, No HP / WA, Email, Jabatan…) or by what they hold. A list with only supplier names is fine: the contacts come from the database.</p>
      <div className="ob-import-in">
        <label className="ob-drop ob-import-file" data-dropzone="" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }} onDrop={(e) => { e.preventDefault(); void load(e.dataTransfer.files[0]); }}>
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
          {hasBackup && <label className="ob-checks"><input type="checkbox" checked={backups} onChange={(e) => setBackups(e.target.checked)}/> Backup contacts too (their own name / position)</label>}
        </div>
        <p className="ob-import-sum" role="status"><b>{counts.suppliers} supplier{counts.suppliers === 1 ? "" : "s"}</b> · <b className="ob-ok">{counts.main} from the list</b>{counts.backup ? <> · <b className="ob-ok">{counts.backup} backup</b></> : null} · <b className="ob-ok">{counts.matched} from the database</b>
          {counts.fixed ? <> · <b className="ob-ok">{counts.fixed} {channel === "email" ? "e-mail" : "number"}{counts.fixed === 1 ? "" : "s"} fixed</b></> : null}
          {counts.check ? <> · <b className="ob-warn">{counts.check} to check</b></> : null}{counts.missing ? <> · <b className="ob-warn">{counts.missing} not found</b></> : null}{!known ? " · loading the database…" : ""}</p>
        {(counts.check > 0 || counts.fixed > 0 || counts.missing > 0) && <label className="ob-checks"><input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)}/> Show only fixed / to check / not found</label>}
        <div className="table-scroll ob-table ob-import-table"><table className="register-table"><thead><tr><th>Row</th><th>Recipient</th><th>{channel === "email" ? "E-mail" : "WhatsApp"}</th><th>Check</th></tr></thead>
          {groups.map(([company, list]) => <tbody key={company}><tr className="ob-import-group"><th colSpan={4} scope="rowgroup">{company} <span className="ob-hint">· {list.filter((p) => p.address).length} recipient{list.filter((p) => p.address).length === 1 ? "" : "s"}</span></th></tr>
            {list.slice(0, 400).map((p) => <tr key={p.key} className={p.status === "missing" ? "ob-row-missing" : undefined}>
              <td>{p.line}</td>
              <td><b>{p.name || "—"}</b>{p.position ? <span className="ob-hint"> · {p.position}</span> : null}<br/><span className="ob-hint">{p.status === "missing" ? p.how : p.who === "database" ? "database · " + p.how : p.how}</span></td>
              <td className="mono">{p.status === "missing" ? "—" : p.check === "check" || p.check === "bad" || edits[p.key] !== undefined
                ? <input className="input-field ob-import-fix" aria-label={`Number for ${p.name} (row ${p.line})`} value={edits[p.key] ?? (p.address ? shown(channel, p.address) : p.raw)} onChange={(e) => setEdits({ ...edits, [p.key]: e.target.value })}/>
                : shown(channel, p.address)}</td>
              <td>{p.status === "missing" ? <span className="ob-warn">Not found</span>
                : p.check === "ok" ? <span className="ob-ok">OK{p.note ? <span className="ob-hint"> · {p.note}</span> : null}
                  {confirmed.has(p.key) && edits[p.key] === undefined && <label className="ob-checks"><input type="checkbox" checked onChange={() => { const c = new Set(confirmed); c.delete(p.key); setConfirmed(c); }}/> Number is right</label>}</span>
                : p.check === "fixed" ? <span className="ob-ok">Fixed<span className="ob-hint"> · {p.note}</span></span>
                : <span className="ob-warn">{p.check === "bad" ? "Wrong" : "Check"}<span className="ob-hint"> · {p.note}</span>
                  {p.check === "check" && <label className="ob-checks"><input type="checkbox" checked={confirmed.has(p.key)} onChange={(e) => { const c = new Set(confirmed); if (e.target.checked) c.add(p.key); else c.delete(p.key); setConfirmed(c); }}/> Number is right</label>}</span>}</td></tr>)}</tbody>)}
        </table></div>
        <div className="ob-row ob-picker-foot"><button type="button" className="ob-btn ob-btn-now" disabled={!ok.length} onClick={add}>Add {ok.length} recipient{ok.length === 1 ? "" : "s"}</button>
          {(counts.missing > 0 || counts.check > 0) && <span className="ob-hint">{counts.check > 0 ? `${counts.check} ${channel === "email" ? "e-mail(s)" : "number(s)"} wait for a check (correct it or tick “Number is right”). ` : ""}{counts.missing > 0 ? "Rows not found are left out." : ""}</span>}</div>
      </>}
    </div>}
  </>;
}
