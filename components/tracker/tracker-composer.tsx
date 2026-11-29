"use client";

import { useRef, useState } from "react";
import type { FollowupConfig } from "@/lib/followup/center";
import { resolveContacts, type Directory } from "@/lib/followup/directory";
import { renderSupplierEmail, TEAM } from "@/lib/followup/render";
import { isSupplierAction, type TrackerDueDates, type TrackerModel, type TrackerPart } from "@/lib/tracker/shared-master";

export type Account = { configured?: boolean; canSend?: boolean; canDraft?: boolean; me?: string; senders?: { name: string; email?: string }[]; lastSent?: Record<string, string>; gapHours?: number };
type FileInfo = { id: string; name: string; size: number };
type Mode = "test" | "draft" | "live";
type Result = { kind: "ok" | "err" | "info"; text: string; detail?: string };

const EMAIL = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;
const splitMails = (v: string) => v.split(/[;,\s]+/).map((x) => x.trim()).filter((x) => EMAIL.test(x));
function dedupe(list: string[], skip: string[] = []) {
  const seen = new Set(skip.map((e) => e.toLowerCase())), out: string[] = [];
  for (const e of list) { const k = e.trim().toLowerCase(); if (k && !seen.has(k)) { seen.add(k); out.push(e.trim()); } }
  return out;
}
const toBase64 = (buf: ArrayBuffer) => { let s = ""; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };

/**
 * Native supplier e-mail composer (legacy "Compose email", one supplier at a time): recipients from the Directory
 * (IMDS PIC → middle-management fallback → master e-mail), CC by role, PUD buyer, "Always CC" contacts, extra CC,
 * supplier PDF drawn by the Tracker, Excel and library files, editable subject / body. Sends through the existing
 * /api/imds-master/followups contract: Test to myself, Outlook draft (.eml) or Send (Power Automate hand-off; HTTP
 * 202 is "handed off", not delivered). Changing supplier, template, sender or scope starts from that draft's own
 * edits, so nothing written for one supplier is carried to another.
 */
export function TrackerComposer({ parts, models, due, config, dir, files, account, fixture, supplierPdf, reviewHref, modelScope }: {
  parts: TrackerPart[]; models: TrackerModel[]; due: TrackerDueDates; config: FollowupConfig; dir: Directory | null; files: FileInfo[];
  account: Account; fixture: boolean; supplierPdf: (company: string) => Promise<{ name: string; base64: string }>;
  /** The existing composer (kept until parity is signed off): link for a supplier and the model scope to carry. */
  reviewHref: (company: string) => string; modelScope: string;
}) {
  const [picked, setPicked] = useState("");
  const [working, setWorking] = useState(false);
  const [templateId, setTemplateId] = useState("");
  const senders = account.senders?.length ? account.senders.map((s) => s.name) : Object.keys(TEAM);
  const [sender, setSender] = useState("");
  const [roles, setRoles] = useState(config.ccRoles);
  const [extra, setExtra] = useState("");
  const [att, setAtt] = useState({ pdf: config.attachments.pdf, xlsx: config.attachments.xlsx, lib: [] as string[] });
  const [edits, setEdits] = useState<Record<string, { subject?: string; body?: string }>>({});
  const [mode, setMode] = useState<Mode>("test");
  const [testTo, setTestTo] = useState(account.me || "");
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const confirmDlg = useRef<HTMLDialogElement>(null);
  const inflight = useRef(false);

  const eligible = parts.filter((p) => isSupplierAction(p.status) || (working && p.status === "process"));
  const names = [...new Set(eligible.map((p) => p.company))].sort();
  const company = names.includes(picked) ? picked : names[0] || "";
  const scope = eligible.filter((p) => p.company === company);
  const template = config.templates.find((t) => t.id === templateId && t.kind !== "recap") ?? config.templates.find((t) => t.id === config.defaults.followup);
  const from = sender || senders[0] || "";
  const preview = template && scope.length ? renderSupplierEmail({
    template, config, kind: template.kind, supplier: company, code: scope[0].vendorCode, due, sender: from,
    parts: scope.map((p) => ({ partNo: p.partNo, partName: p.partName, model: p.model, status: p.status, target: String(p.source.submission_plan || "").slice(0, 10) || null })),
    modelOrder: models.map((m) => m.key), now: new Date(),
  }) : null;
  const ids = [...new Set(scope.flatMap((p) => p.sourceIds))].sort();
  const key = JSON.stringify([company, template?.id, from, ids]);
  const edit = edits[key] ?? {};
  const subject = edit.subject ?? preview?.subject ?? "", body = edit.body ?? preview?.body ?? "";

  const rec = (() => {
    const c = resolveContacts(dir || {}, company, { vendorCode: scope[0]?.vendorCode, masterEmail: String(scope[0]?.source.main_pic_email || ""), fallbackMid: config.fallbackMid !== false });
    const me = account.senders?.find((s) => s.name === from)?.email || TEAM[from] || "";
    let cc = [...config.requiredCc, ...Object.values(TEAM), ...c.ccAlways];
    if (roles.mid) cc = cc.concat(c.mid); if (roles.top) cc = cc.concat(c.top); if (roles.dir) cc = cc.concat(c.dir); if (roles.buyer && c.buyer) cc = cc.concat(c.buyer.emails);
    cc = cc.concat(splitMails(extra));
    return { ...c, cc: dedupe(cc, [...c.to, me]) };
  })();
  const last = account.lastSent?.[company];
  const badExtra = extra.split(/[;,\s]+/).filter((x) => x.trim() && !EMAIL.test(x.trim()));

  function handoff(event: React.MouseEvent<HTMLAnchorElement>) {
    try {
      sessionStorage.setItem("imds-tracker-compose-handoff", JSON.stringify({ company, kind: template?.kind, template: template?.id, sender: from, working, models: modelScope ? [modelScope] : [], ids: scope.map((p) => p.masterId).filter(Boolean).sort(), edits: edit }));
    } catch {
      event.preventDefault();
      setResult({ kind: "err", text: "The browser could not carry this draft into the existing composer. Copy your edits first." });
    }
  }
  function changeDraft(field: "subject" | "body", value: string) { setEdits((l) => ({ ...l, [key]: { ...l[key], [field]: value } })); }
  const canLive = Boolean(account.configured && account.canSend);
  const blocked = !company ? "No supplier has parts in this scope." : !rec.to.length && mode !== "test" ? "No recipient: add an IMDS PIC or middle-management e-mail for this supplier in Directory." : !subject.trim() || !body.trim() ? "Subject and message are required." : badExtra.length ? "Extra CC is not a valid e-mail: " + badExtra.join(", ") : mode === "test" && !EMAIL.test(testTo) ? "Enter your e-mail for the test." : mode === "live" && !canLive ? "Sending is not set up or your role cannot send. Use Outlook draft." : "";

  async function dispatch() {
    if (inflight.current || blocked) return;
    inflight.current = true; setBusy(true); setResult(null);
    try {
      const pdf = att.pdf ? await supplierPdf(company) : undefined;
      const res = await fetch("/api/imds-master/followups", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: template?.kind || "followup", supplierCode: scope[0]?.vendorCode || "", supplierName: company, to: rec.to, cc: rec.cc, subject, messageBody: body, sender: from,
          force: mode === "live" ? force : undefined, partIds: ids, attachments: { pdf: att.pdf, xlsx: att.xlsx, library: att.lib }, supplierPdf: pdf,
          test: mode === "test" || undefined, testTo: mode === "test" ? testTo : undefined, mode: mode === "draft" ? "draft" : "send" }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "HTTP " + res.status);
      if (j.draft) {
        const bin = atob(j.eml), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([bytes], { type: "message/rfc822" })); a.download = j.fileName || "IMDS_draft.eml"; document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
        setResult({ kind: "ok", text: "Outlook draft downloaded. Open it, check it and press Send in Outlook.", detail: (j.attachments || []).join(", ") });
      } else {
        setResult({ kind: "ok", text: (j.test ? "Test " : "") + (j.handedOff ? "handed off to the flow (HTTP 202). Check the flow run history for the actual send." : "accepted by the flow."), detail: "To " + (j.to || []).join("; ") + (j.attachments?.length ? " · " + j.attachments.join(", ") : "") });
      }
    } catch (e) { setResult({ kind: "err", text: (e instanceof Error ? e.message : String(e)) + " Your draft is kept; nothing else changed." }); }
    finally { inflight.current = false; setBusy(false); confirmDlg.current?.close(); }
  }

  return <section className="trk-panel trk-compose" aria-label="Compose e-mail">
    <div className="trk-compose-grid">
      <div className="trk-compose-set">
        <label>Supplier<select value={company} onChange={(e) => { setPicked(e.target.value); setResult(null); }}>{names.map((n) => <option key={n}>{n}</option>)}</select></label>
        <label className="trk-check"><input type="checkbox" checked={working} onChange={(e) => setWorking(e.target.checked)} /> Include working parts</label>
        <label>Template<select value={template?.id ?? ""} onChange={(e) => setTemplateId(e.target.value)}>{config.templates.filter((t) => t.kind !== "recap").map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label>Sender<select value={from} onChange={(e) => setSender(e.target.value)}>{senders.map((n) => <option key={n}>{n}</option>)}</select></label>
        <fieldset className="trk-fieldset"><legend>CC</legend>
          {([["mid", "Middle management"], ["top", "Top management"], ["dir", "Director"], ["buyer", "PUD buyer"]] as const).map(([k, l]) =>
            <label key={k} className="trk-check"><input type="checkbox" checked={roles[k]} onChange={(e) => setRoles((r) => ({ ...r, [k]: e.target.checked }))} /> {l}</label>)}
          <label>Extra CC (separate with ;)<input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="name@company.com" aria-invalid={badExtra.length > 0} /></label>
        </fieldset>
        <fieldset className="trk-fieldset"><legend>Attachments</legend>
          <label className="trk-check"><input type="checkbox" checked={att.pdf} onChange={(e) => setAtt((a) => ({ ...a, pdf: e.target.checked }))} /> Supplier PDF (as the Supplier PDF button)</label>
          <label className="trk-check"><input type="checkbox" checked={att.xlsx} onChange={(e) => setAtt((a) => ({ ...a, xlsx: e.target.checked }))} /> Part list Excel</label>
          {files.map((f) => <label key={f.id} className="trk-check"><input type="checkbox" checked={att.lib.includes(f.id)} onChange={(e) => setAtt((a) => ({ ...a, lib: e.target.checked ? [...a.lib, f.id] : a.lib.filter((x) => x !== f.id) }))} /> {f.name} <span className="trk-muted">{Math.ceil(f.size / 1024)} KB</span></label>)}
        </fieldset>
      </div>
      <div className="trk-compose-preview">
        <dl className="trk-recipients">
          <dt>To</dt><dd>{rec.to.length ? rec.to.join("; ") : <span className="trk-bad">No recipient — add one in Directory</span>}{rec.toFrom === "mid" && <span className="trk-pill-warn">via middle management</span>}{rec.toFrom === "master" && <span className="trk-pill-warn">from the master sheet</span>}</dd>
          <dt>CC</dt><dd>{rec.cc.length ? rec.cc.join("; ") : "—"}</dd>
          <dt>Parts</dt><dd>{scope.length} part(s) · {ids.length} master row(s){last ? " · last e-mail " + new Date(last).toLocaleDateString("en-GB") : ""}</dd>
        </dl>
        <h2>Message preview</h2>
        <label>Draft subject<input value={subject} onChange={(e) => changeDraft("subject", e.target.value)} /></label>
        <label>Draft body<textarea rows={14} value={body} onChange={(e) => changeDraft("body", e.target.value)} /></label>
        {(edit.subject != null || edit.body != null) && <button type="button" className="trk-link" onClick={() => setEdits((l) => { const n = { ...l }; delete n[key]; return n; })}>Undo my edits</button>}
      </div>
    </div>
    <div className="trk-compose-send">
      <div className="trk-chips" role="radiogroup" aria-label="How should it go out">
        {([["test", "Test to myself"], ["draft", "Outlook draft"], ["live", "Send to supplier"]] as const).map(([m, l]) =>
          <button key={m} type="button" role="radio" aria-checked={mode === m} className="trk-chip" onClick={() => setMode(m)} disabled={m === "live" && !canLive}>{l}</button>)}
      </div>
      {mode === "test" && <label>Send the test to<input value={testTo} onChange={(e) => setTestTo(e.target.value)} /></label>}
      {mode === "live" && <label className="trk-check"><input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> Send even if e-mailed within {account.gapHours ?? 0} hours</label>}
      {blocked && <p className="trk-muted" role="status">{blocked}</p>}
      <button type="button" className="btn btn-primary" disabled={busy || Boolean(blocked)} onClick={() => (mode === "live" ? confirmDlg.current?.showModal() : void dispatch())}>
        {busy ? "Working…" : mode === "test" ? "Send test" : mode === "draft" ? "Download Outlook draft" : "Review and send"}
      </button>
      {company && <a className="btn" onClick={handoff} href={reviewHref(company).replace("action=reminder", "action=review-draft")}>Open existing composer for {company}</a>}
      {result && <p className={"trk-note trk-note-" + result.kind} role={result.kind === "err" ? "alert" : "status"}>{result.text}{result.detail && <small> {result.detail}</small>}</p>}
    </div>
    <dialog ref={confirmDlg} className="trk-action-dialog" aria-labelledby="trk-send-title" onCancel={(e) => { if (busy) e.preventDefault(); }}>
      <h2 id="trk-send-title">Send to {company}?</h2>
      <dl className="trk-recipients"><dt>To</dt><dd>{rec.to.join("; ")}</dd><dt>CC</dt><dd>{rec.cc.join("; ") || "—"}</dd><dt>Subject</dt><dd>{subject}</dd>
        <dt>Files</dt><dd>{[att.pdf && "Supplier PDF", att.xlsx && "Part list Excel", ...files.filter((f) => att.lib.includes(f.id)).map((f) => f.name)].filter(Boolean).join(", ") || "None"}</dd></dl>
      <p className="trk-muted">Power Automate sends it from {from || "the flow's mailbox"}. The Tracker records the hand-off; the flow run history shows the actual send.</p>
      <div className="trk-row"><button type="button" className="btn" disabled={busy} onClick={() => confirmDlg.current?.close()}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy} onClick={() => void dispatch()}>{busy ? "Sending…" : "Send"}</button></div>
    </dialog>
  </section>;
}

export const pdfToBase64 = toBase64;
