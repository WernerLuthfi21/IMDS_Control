"use client";
// Automate (one screen for every scope): 1 Sender · 2 Recipients · 3 Message & files · 4 Send (test → blast → schedule).
// Setup and "new automation" are the same flow; saved schedules are listed underneath.
import { useEffect, useMemo, useState } from "react";
import { parseRecipients, purposeOf, type QuickRecipient } from "@/lib/comm/quick";
import type { Channel, OutreachTemplate, Scope } from "@/lib/outreach/templates";
import { commCall, DropZone, firstTemplate, MessageEditor, NoteLine, SendBar, Step, Steps, uploadFiles, type Msg, type Note, type When } from "./kit";
import { RecipientPicker } from "./recipient-picker";
import { EmailSender, useComm, useEmailFlow, WaSender, type CommCampaign, type CommData } from "./senders";

export type Audience = { kind: "imds"; label: string } | { kind: "list"; list: QuickRecipient[]; editable?: boolean; label?: string; picker?: React.ReactNode };
const uniq = (l: QuickRecipient[]) => { const s = new Set<string>(); return l.filter((r) => { const k = r.address + "|" + (r.values?.itemId || ""); if (s.has(k)) return false; s.add(k); return true; }); };
const MY_WA = "imds-outreach-my-wa";
const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function describeWhen(c: CommCampaign) {
  const s = c.schedule;
  if (s.kind === "once") return s.at ? "Once · " + new Date(s.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "Once";
  if (s.kind === "recurring" && s.rrule) return `Every ${(s.rrule.byDay || []).map((d) => DAY[d]).join(", ") || "day"} · ${String(s.rrule.hour).padStart(2, "0")}:00`;
  return s.kind;
}

export function AutoSend({ scope, channel, templates, audience, fixture = false }: { scope: Scope; channel: Channel; templates: OutreachTemplate[]; audience: Audience; fixture?: boolean }) {
  const comm = useComm(fixture), emailOk = useEmailFlow(fixture);
  const [msg, setMsg] = useState<Msg>(() => firstTemplate(templates, scope, channel));
  const [files, setFiles] = useState<File[]>([]), [busy, setBusy] = useState(""), [note, setNote] = useState<Note>(null);
  const [typed, setTyped] = useState(""), [name, setName] = useState(""), [picked, setPicked] = useState<QuickRecipient[]>([]);
  const [myWa, setMyWa] = useState(() => { try { return localStorage.getItem(MY_WA) || ""; } catch { return ""; } });
  useEffect(() => { try { localStorage.setItem(MY_WA, myWa); } catch { /* private mode */ } }, [myWa]);
  const parsed = useMemo(() => parseRecipients(channel, typed), [channel, typed]);
  const list = audience.kind === "list" ? uniq(audience.editable ? [...audience.list, ...picked, ...parsed.ok] : audience.list) : [];
  const count = audience.kind === "imds" ? 1 : list.length;
  const ready = channel === "email" ? emailOk === true : Boolean(comm.data?.provider?.relays?.some((r) => r.connected) || comm.data?.provider?.mode === "cloud");

  async function send(mode: "test" | "now" | "schedule", when?: When) {
    if (busy) return;
    if (mode === "now" && !window.confirm(`Send this ${channel === "email" ? "e-mail" : "WhatsApp message"} now to ${audience.kind === "imds" ? "every supplier with open parts" : list.length + " recipient(s)"}?`)) return;
    setBusy(mode); setNote(null);
    try {
      const up = files.length ? await uploadFiles(files) : [];
      const j = await commCall<{ queued?: number; skipped?: { name: string; reason: string }[]; note?: string; scheduled?: boolean; recipients?: number }>({ action: "quick-send", scope, channel, mode, name: name || undefined, subject: msg.subject, body: msg.body, files: up,
        ...(audience.kind === "imds" ? { audience: "imds" } : { recipients: list }), testTo: channel === "whatsapp" ? myWa : undefined, schedule: when });
      const skipped = j.skipped?.length ? ` Skipped ${j.skipped.length}: ${j.skipped.slice(0, 3).map((s) => s.name + " (" + s.reason + ")").join("; ")}${j.skipped.length > 3 ? "…" : ""}` : "";
      setNote({ k: "ok", t: mode === "schedule" ? `Scheduled for ${j.recipients} recipient(s). It appears under “Your automations”.` : (mode === "test" ? "Test: " : "") + (j.note || `${j.queued} queued.`) + skipped });
      if (mode !== "test") setFiles([]);
      await comm.load();
    } catch (e) { setNote({ k: "err", t: (e as Error).message }); } finally { setBusy(""); }
  }

  return <div className="ob-auto">
    <Steps tone={channel}>
      <Step n={1} title={channel === "email" ? "Sender · Power Automate" : "Sender · your WhatsApp"} done={ready}>
        {channel === "email" ? <EmailSender ok={emailOk}/> : <WaSender data={comm.data} reload={comm.load}/>}
      </Step>
      <Step n={2} title="Recipients" done={count > 0} aside={<span className="ob-count">{audience.kind === "imds" ? "auto" : list.length}</span>}>
        {audience.kind === "imds" ? <p className="ob-hint">{audience.label}</p> : <>
          {audience.picker}
          {audience.label && <p className="ob-hint">{audience.label}</p>}
          {audience.editable && <RecipientPicker channel={channel} value={picked} onChange={setPicked}/>}
          {audience.editable && <label className="ob-field">{channel === "email" ? "E-mail addresses" : "WhatsApp numbers"} · one per line, optionally “Name, address”
            <textarea className="textarea-field" rows={3} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={channel === "email" ? "Rina Wati, rina@supplier.co.id\nandi@supplier.co.id" : "Rina, 0812 3456 7890\n+62 813 1111 2222"}/></label>}
          {parsed.bad.length > 0 && <p className="ob-note ob-note-err">Not understood: {parsed.bad.slice(0, 4).join(", ")}</p>}
        </>}
      </Step>
      <Step n={3} title="Message & files">
        <MessageEditor scope={scope} channel={channel} templates={templates} value={msg} onChange={setMsg} sample={list[0] ? { name: list[0].name, ...(list[0].values || {}) } : undefined}/>
        <DropZone files={files} onChange={setFiles} max={channel === "whatsapp" ? 3 : 5} maxMb={channel === "whatsapp" ? 16 : 10}/>
      </Step>
      <Step n={4} title="Send">
        <div className="ob-row">
          <label className="ob-field ob-grow">Name (optional)<input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder={channel === "email" ? "e.g. Weekly IMDS reminder" : "e.g. Training invitation"}/></label>
          {channel === "whatsapp" ? <label className="ob-field">Your WhatsApp number (for the test)<input className="field" inputMode="tel" value={myWa} onChange={(e) => setMyWa(e.target.value)} placeholder="0812…"/></label>
            : <span className="ob-hint ob-grow">The test goes to your own account e-mail.</span>}
        </div>
        <SendBar busy={busy} disabled={!ready || !msg.body.trim()} count={count} onTest={() => void send("test")} onNow={() => void send("now")} onSchedule={(w) => void send("schedule", w)}/>
        {!ready && <p className="ob-hint">Connect the sender in step 1 first.</p>}
        <NoteLine note={note}/>
      </Step>
    </Steps>
    <Automations data={comm.data} reload={comm.load} scope={scope} channel={channel}/>
  </div>;
}

/** Saved / past sends of this scope and channel with their counts; pause, resume or stop. */
export function Automations({ data, reload, scope, channel }: { data: CommData | null; reload: () => Promise<void>; scope: Scope; channel: Channel }) {
  const [note, setNote] = useState<Note>(null);
  const mine = (data?.campaigns || []).filter((c) => c.channel === channel && (c.purpose === purposeOf(scope, channel) || (scope === "tracker" && c.purpose === "imds-followup")));
  const count = (id: string, set: string[]) => (data?.jobs || []).filter((j) => (j.campaign_id || j.campaignId) === id && set.includes(j.status)).length;
  async function act(action: string, id: string) { try { await commCall({ action, id }); await reload(); } catch (e) { setNote({ k: "err", t: (e as Error).message }); } }
  if (data?.tableMissing) return <p className="ob-note ob-note-err">Run the communication migrations in Supabase first (PANDUAN 6h).</p>;
  return <section className="ob-list" aria-label="Your automations">
    <h3>Your automations <span className="ob-count">{mine.length}</span></h3>
    {!mine.length ? <p className="ob-hint">Nothing sent or scheduled yet. Tests, blasts and schedules appear here.</p> :
      <ul>{mine.slice(0, 30).map((c) => <li key={c.id}>
        <div><b>{c.name}</b><span className="ob-hint">{describeWhen(c)} · {c.audience.contactIds.length} recipient(s)</span></div>
        <span className="ob-tally"><span title="Sent / handed off">✓ {count(c.id, ["accepted", "sent", "delivered", "read"])}</span><span title="Waiting">⏳ {count(c.id, ["queued", "claimed", "handed_off"])}</span><span title="Failed or skipped">✕ {count(c.id, ["failed", "skipped", "unknown", "cancelled"])}</span></span>
        <span className={"status " + (c.status === "active" ? "status-green" : c.status === "paused" ? "status-amber" : "status-gray")}>{c.status === "completed" ? "done" : c.status}</span>
        {c.status === "active" && c.schedule.kind !== "once" && <button type="button" className="btn btn-sm" onClick={() => void act("pause", c.id)}>Pause</button>}
        {c.status === "paused" && <button type="button" className="btn btn-sm" onClick={() => void act("resume", c.id)}>Resume</button>}
        {(c.status === "active" || c.status === "paused") && <button type="button" className="btn btn-sm" onClick={() => void act("stop", c.id)}>Stop</button>}
      </li>)}</ul>}
    <NoteLine note={note}/>
  </section>;
}
