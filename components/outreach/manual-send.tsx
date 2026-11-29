"use client";
// Manual (free, no setup): the app prepares each message, you press Send yourself.
// E-mail → an Outlook draft (.eml with the files attached) per recipient; WhatsApp → the chat opens with the text filled in.
import { useMemo, useState } from "react";
import { ExternalLink, FileDown, MessageCircle } from "lucide-react";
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
  const [done, setDone] = useState<Record<string, boolean>>({}), [picked, setPicked] = useState<QuickRecipient[]>([]);
  const parsed = useMemo(() => parseRecipients(channel, typed), [channel, typed]);
  const list = uniq([...preset, ...picked, ...parsed.ok]);
  const text = (r: QuickRecipient) => ({ subject: fill(msg.subject, { name: r.name, ...(r.values || {}) }), body: fill(msg.body, { name: r.name, ...(r.values || {}) }) });

  async function draft(r: QuickRecipient) {
    try {
      const t = text(r), attachments = await Promise.all(files.map(async (f) => ({ name: f.name, contentType: f.type || "application/octet-stream", contentBytes: await toBase64(f) })));
      save(buildEml({ to: [r.address], cc: [], subject: t.subject, body: t.body, attachments }), `draft-${slug(r.name)}.eml`);
      if (onDraft) await onDraft(r, t);
      setDone((d) => ({ ...d, [key(r)]: true })); setNote({ k: "ok", t: `Draft for ${r.name} downloaded. Open it: Outlook shows it ready to send, files attached. Nothing was sent.` });
    } catch (e) { setNote({ k: "err", t: (e as Error).message }); }
  }
  const outlookWeb = (r: QuickRecipient) => { const t = text(r); return "https://outlook.office.com/mail/deeplink/compose?" + new URLSearchParams({ to: r.address, subject: t.subject, body: t.body }); };
  const wa = (r: QuickRecipient) => "https://wa.me/" + r.address + "?text=" + encodeURIComponent(text(r).body);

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
      {channel === "email" ? <DropZone files={files} onChange={setFiles} hint="Attached to every Outlook draft · PDF, PNG, JPG, XLSX"/> : <p className="ob-hint">Files cannot be pre-attached to a WhatsApp chat link: attach them in WhatsApp, or use <b>Automate</b>, which sends the files for you.</p>}
    </Step>
    <Step n={3} title={channel === "email" ? "Open drafts and send from Outlook" : "Open each chat and press Send"}>
      {!list.length ? <p className="ob-hint">Add recipients in step 1.</p> : <ul className="ob-queue">{list.map((r) => <li key={key(r)} className={done[key(r)] ? "done" : ""}>
        <span><b>{r.name}</b>{r.values?.partNo && <small>{r.values.partNo}</small>}<small>{channel === "email" ? r.address : "+" + r.address}</small></span>
        {channel === "email" ? <><button type="button" className="ob-btn ob-btn-manual" disabled={!msg.body.trim()} onClick={() => void draft(r)}><FileDown size={14} aria-hidden="true"/>Outlook draft</button>
          <a className="btn btn-sm" href={outlookWeb(r)} target="_blank" rel="noopener noreferrer">Outlook web<ExternalLink size={12} aria-hidden="true"/></a></>
          : <a className="ob-btn ob-btn-manual" href={wa(r)} target="_blank" rel="noopener noreferrer" onClick={() => setDone((d) => ({ ...d, [key(r)]: true }))}><MessageCircle size={14} aria-hidden="true"/>Open WhatsApp</a>}
        {done[key(r)] && <span className="status status-green">opened</span>}
      </li>)}</ul>}
      <NoteLine note={note}/>
    </Step>
  </Steps>;
}
