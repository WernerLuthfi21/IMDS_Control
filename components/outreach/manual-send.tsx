"use client";
// Manual (free, no setup): the app prepares each message, you press Send yourself.
// E-mail → an Outlook draft (.eml with the files attached) per recipient; WhatsApp → the chat opens with the text filled in.
import { useMemo, useState } from "react";
import { Copy, ExternalLink, FileDown, Mail, MessageCircle } from "lucide-react";
import { applyFix, bakeFills, precheck, withFills, type FieldFill } from "@/lib/outreach/precheck";
import { FieldsBox } from "./fields";
import { PrecheckBox } from "./delivery";
import { buildEml } from "@/lib/followup/eml";
import { parseRecipients, type QuickRecipient } from "@/lib/comm/quick";
import { fill, type Channel, type OutreachTemplate, type Scope } from "@/lib/outreach/templates";
import { RecipientPicker } from "./recipient-picker";
import { DropZone, firstTemplate, MessageEditor, NoteLine, Step, Steps, toBase64, type Msg, type Note } from "./kit";

const save = (text: string, name: string) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "message/rfc822" })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); };
const uniq = (l: QuickRecipient[]) => { const s = new Set<string>(); return l.filter((r) => { const k = r.address + "|" + (r.values?.itemId || ""); if (s.has(k)) return false; s.add(k); return true; }); };
const key = (r: QuickRecipient) => r.address + "|" + (r.values?.itemId || "");
const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 40) || "draft";

export function ManualSend({ scope, channel, templates, preset = [], presetLabel, onDraft }: { scope: Scope; channel: Channel; templates: OutreachTemplate[]; preset?: QuickRecipient[]; presetLabel?: string;
  /** Called after a draft is prepared (Judgement records it as a supplier follow-up). */ onDraft?: (r: QuickRecipient, text: { subject: string; body: string }) => Promise<void> }) {
  const [msg, setMsg] = useState<Msg>(() => firstTemplate(templates, scope, channel));
  const [typed, setTyped] = useState(""), [files, setFiles] = useState<File[]>([]), [note, setNote] = useState<Note>(null);
  /** opened = the draft/chat was opened; sent / not = what the user answered to "Did you press Send?". */
  const [done, setDone] = useState<Record<string, "opened" | "sent" | "not">>({}), [picked, setPicked] = useState<QuickRecipient[]>([]);
  const [blankMissing, setBlankMissing] = useState(false), [fills, setFills] = useState<FieldFill>({});
  const parsed = useMemo(() => parseRecipients(channel, typed), [channel, typed]);
  const base = uniq([...preset, ...picked, ...parsed.ok]), list = withFills(base, fills);
  const out = { subject: bakeFills(msg.subject, fills), body: bakeFills(msg.body, fills) };
  const check = precheck({ scope, channel, subject: out.subject, body: out.body, recipients: list, badLines: parsed.bad });
  const plain = precheck({ scope, channel, subject: msg.subject, body: msg.body, recipients: list });
  const lacking = new Set(blankMissing ? [] : check.missing.flatMap((m) => m.names));
  const vals = (r: QuickRecipient) => { const v: Record<string, string> = { name: r.name, ...(r.values || {}) }; if (blankMissing) for (const m of check.missing) if (!v[m.key]) v[m.key] = ""; return v; };
  const text = (r: QuickRecipient) => ({ subject: fill(out.subject, vals(r)), body: fill(out.body, vals(r)) });
  const mark = (r: QuickRecipient, v: "opened" | "sent" | "not") => setDone((d) => ({ ...d, [key(r)]: v }));
  const sent = list.filter((r) => done[key(r)] === "sent").length;
  async function copy(r: QuickRecipient) {
    const t = text(r);
    try { await navigator.clipboard.writeText(channel === "email" ? t.subject + "\n\n" + t.body : t.body); setNote({ k: "ok", t: `Message for ${r.name} copied.` }); }
    catch { setNote({ k: "err", t: "Copy is blocked by this browser. Select the preview text and copy it." }); }
  }

  async function draft(r: QuickRecipient) {
    try {
      const t = text(r), attachments = await Promise.all(files.map(async (f) => ({ name: f.name, contentType: f.type || "application/octet-stream", contentBytes: await toBase64(f) })));
      save(buildEml({ to: [r.address], cc: [], subject: t.subject, body: t.body, attachments }), `draft-${slug(r.name)}.eml`);
      if (onDraft) await onDraft(r, t);
      mark(r, "opened"); setNote({ k: "ok", t: `Draft for ${r.name} downloaded. Open it: Outlook shows it ready to send, files attached. Nothing was sent.` });
    } catch (e) { setNote({ k: "err", t: (e as Error).message }); }
  }
  const outlookWeb = (r: QuickRecipient) => { const t = text(r); return "https://outlook.office.com/mail/deeplink/compose?" + new URLSearchParams({ to: r.address, subject: t.subject, body: t.body }); };
  // wa.me opens the WhatsApp app on iPhone / Android and WhatsApp Web / Desktop on a computer.
  const wa = (r: QuickRecipient) => "https://wa.me/" + r.address + "?text=" + encodeURIComponent(text(r).body);
  // mailto: opens the phone's mail app (Outlook, Gmail, Mail) with the text filled in; files are attached there.
  const mailto = (r: QuickRecipient) => { const t = text(r); return "mailto:" + encodeURIComponent(r.address) + "?subject=" + encodeURIComponent(t.subject) + "&body=" + encodeURIComponent(t.body); };

  return <Steps tone={channel}>
    <Step n={1} title="Recipients" done={list.length > 0} aside={<span className="ob-count">{list.length}</span>}>
      {presetLabel && <p className="ob-hint">{presetLabel}</p>}
      <RecipientPicker channel={channel} value={picked} onChange={setPicked}/>
      <label className="ob-field">{channel === "email" ? "E-mail addresses" : "WhatsApp numbers"} · one per line, optionally “Name, address”
        <textarea className="textarea-field" rows={3} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={channel === "email" ? "Rina Wati, rina@supplier.co.id" : "Rina, 0812 3456 7890"}/></label>
      {parsed.bad.length > 0 && <p className="ob-note ob-note-err">Not understood: {parsed.bad.slice(0, 4).join(", ")}</p>}
    </Step>
    <Step n={2} title="Message & files">
      <MessageEditor scope={scope} channel={channel} templates={templates} value={msg} onChange={setMsg} sample={list[0] ? { name: list[0].name, ...(list[0].values || {}) } : undefined}/>
      <FieldsBox scope={scope} used={plain.used} recipients={base} fills={fills} onChange={setFills}/>
      {channel === "email" ? <DropZone files={files} onChange={setFiles} hint="Attached to every Outlook draft · PDF, PNG, JPG, XLSX"/> : <p className="ob-hint">Files cannot be pre-attached to a WhatsApp chat link: attach them in WhatsApp, or use <b>Automate</b>, which sends the files for you.</p>}
    </Step>
    <Step n={3} title={channel === "email" ? "Open drafts and send from Outlook" : "Open each chat and press Send"} aside={list.length ? <span className="ob-count">{sent}/{list.length} sent</span> : undefined}>
      <PrecheckBox result={check} onFix={(f) => setMsg({ ...msg, subject: applyFix(msg.subject, f), body: applyFix(msg.body, f) })} blankMissing={blankMissing} setBlankMissing={setBlankMissing}/>
      {!list.length ? <p className="ob-hint">Add recipients in step 1.</p> : <ul className="ob-queue">{list.map((r) => { const k = key(r), st = done[k], off = check.blocking || lacking.has(r.name);
        return <li key={k} className={st === "sent" ? "done" : st === "not" ? "not" : ""}>
        <span><b>{r.name}</b>{r.values?.partNo && <small>{r.values.partNo}</small>}<small>{channel === "email" ? r.address : "+" + r.address}</small>{lacking.has(r.name) && <small className="ob-warn">Skipped: a value is missing</small>}</span>
        <span className="ob-queue-acts">{channel === "email" ? <><button type="button" className="ob-btn ob-btn-manual" disabled={off} onClick={() => void draft(r)}><FileDown size={14} aria-hidden="true"/>Outlook draft</button>
          <a className="btn btn-sm" aria-disabled={off} href={off ? undefined : outlookWeb(r)} target="_blank" rel="noopener noreferrer" onClick={() => !off && mark(r, "opened")}>Outlook web<ExternalLink size={12} aria-hidden="true"/></a>
          <a className="btn btn-sm ob-phone-only" aria-disabled={off} href={off ? undefined : mailto(r)} onClick={() => !off && mark(r, "opened")}><Mail size={12} aria-hidden="true"/>Mail app</a></>
          : <a className="ob-btn ob-btn-manual" aria-disabled={off} href={off ? undefined : wa(r)} target="_blank" rel="noopener noreferrer" onClick={() => !off && mark(r, "opened")}><MessageCircle size={14} aria-hidden="true"/>Open WhatsApp</a>}
          <button type="button" className="btn btn-sm" disabled={off} onClick={() => void copy(r)} aria-label={"Copy message for " + r.name}><Copy size={12} aria-hidden="true"/>Copy</button></span>
        {st === "opened" && <span className="ob-confirm" role="group" aria-label={"Did you press Send for " + r.name + "?"}><small>Did you press Send?</small>
          <button type="button" className="ob-btn ob-btn-now ob-sm" onClick={() => mark(r, "sent")}>Yes, sent</button>
          <button type="button" className="btn btn-sm" onClick={() => mark(r, "not")}>Not sent</button></span>}
        {st === "sent" && <span className="status status-green">✓ Sent</span>}
        {st === "not" && <span className="status status-amber">Not sent · open again</span>}
      </li>; })}</ul>}
      {sent > 0 && <p className="ob-note ob-note-ok" role="status">✓ {sent} of {list.length} sent{sent === list.length ? " · all done" : ""}.</p>}
      <NoteLine note={note}/>
    </Step>
  </Steps>;
}
