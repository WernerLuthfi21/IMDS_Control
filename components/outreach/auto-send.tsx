"use client";
// Automate — one builder for every scope and both channels:
//   1 Sender (who sends + anti-ban settings) · 2 Recipients (ready from the database, or typed / picked) ·
//   3 Message & files · 4 When (now / once / daily / weekly / every 2 weeks / monthly at an exact time) ·
//   5 Safety (daily limit, skip recently messaged, sending hours) · 6 Review → Send test to me · Blast now / Save automation.
// Saved automations are listed underneath with their next runs; Edit loads one back into the builder.
import { NEVER_CONFIRMED } from "@/lib/comm/relay-queue";
import { useCallback, useEffect, useMemo, useState } from "react";
import { parseRecipients, purposeOf, type QuickRecipient } from "@/lib/comm/quick";
import { slotsBetween } from "@/lib/comm/schedule";
import type { Limits, Schedule } from "@/lib/comm/types";
import { fill, type Channel, type OutreachTemplate, type Scope } from "@/lib/outreach/templates";
import { commCall, DropZone, firstTemplate, MessageEditor, NoteLine, Step, Steps, uploadFiles, type Msg, type Note } from "./kit";
import { RecipientPicker } from "./recipient-picker";
import { Delivery, PrecheckBox } from "./delivery";
import { applyFix, bakeFills, fallbackValues, precheck, withFills, type FieldFill } from "@/lib/outreach/precheck";
import { FieldsBox } from "./fields";
import { confirmAction } from "@/components/ui/confirm-dialog";
import { EmailSender, useComm, useEmailFlow, WaSender, type CommCampaign, type CommData } from "./senders";

export type Audience =
  | { kind: "live"; source: "imds" | "judgement"; label: string }
  | { kind: "list"; list: QuickRecipient[]; editable?: boolean; label?: string };
type Live = { id: string; name: string; email: string | null; phone: string | null; values: Record<string, string> };
type When = { mode: "now" | "once" | "repeat"; at: string; freq: "daily" | "weekly" | "biweekly" | "monthly"; days: number[]; time: string; anchor: string; monthBy: "week" | "day"; monthWeek: number; monthDay: number };
type Safety = { dailyCap: number; cooldownDays: number; anyTime: boolean; from: string; to: string; urgent: boolean };

const uniq = (l: QuickRecipient[]) => { const s = new Set<string>(); return l.filter((r) => { const k = r.address + "|" + (r.values?.itemId || ""); if (s.has(k)) return false; s.add(k); return true; }); };
const MY_WA = "imds-outreach-my-wa";
const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], ORDER = [1, 2, 3, 4, 5, 6, 0];
const WEEK = ["first", "second", "third", "fourth", "last"];
const TZ_LIMITS: Limits = { tz: "Asia/Jakarta", quiet: null, skipDates: [], dailyCap: 1e6, perContactPerDay: 1e6, cooldownHours: 0, maxBatch: 1e6, costCapUsd: 0, unitCostUsd: 0 };
const isFuture = (local: string) => Date.parse(local) > Date.now();
const pad = (n: number) => String(n).padStart(2, "0");
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const todayIso = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const wib = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Jakarta" }).format(new Date(iso)) + " WIB";

export function scheduleOf(w: When): Schedule | null {
  if (w.mode === "now") return null;
  if (w.mode === "once") return { kind: "once", at: new Date(w.at).toISOString() };
  const [h, m] = w.time.split(":").map(Number);
  return { kind: "recurring", rrule: { freq: w.freq, byDay: w.freq === "monthly" && w.monthBy === "day" ? [] : [...w.days].sort(), hour: h || 0, minute: m || 0,
    ...(w.freq === "biweekly" ? { anchor: w.anchor } : {}), ...(w.freq === "monthly" ? (w.monthBy === "day" ? { monthDay: w.monthDay } : { monthWeek: w.monthWeek }) : {}) } };
}
export const nextRuns = (s: Schedule | null, n = 3) => (s ? slotsBetween(s, new Date(), new Date(Date.now() + 70 * 86400_000), TZ_LIMITS).slice(0, n) : []);
export function describeSchedule(s: Schedule): string {
  if (s.kind === "once") return "Once · " + wib(s.at);
  if (s.kind !== "recurring") return s.kind;
  const r = s.rrule, t = `${pad(r.hour)}:${pad(r.minute)} WIB`, days = ORDER.filter((d) => (r.byDay || []).includes(d)).map((d) => DAY[d]).join(", ");
  if (r.freq === "daily") return (days && (r.byDay || []).length < 7 ? `Every ${days}` : "Every day") + " · " + t;
  if (r.freq === "weekly") return `Every ${days} · ${t}`;
  if (r.freq === "biweekly") return `Every 2 weeks on ${days} · ${t}`;
  return r.monthDay ? `Monthly on day ${r.monthDay} · ${t}` : `Monthly, ${WEEK[(r.monthWeek || 1) - 1]} ${days} · ${t}`;
}
export function describeWhen(c: CommCampaign) { return describeSchedule(c.schedule); }

const defaultWhen = (): When => ({ mode: "now", at: localInput(new Date(Date.now() + 3600_000)).slice(0, 14) + "00", freq: "weekly", days: [1], time: "09:00", anchor: todayIso(), monthBy: "week", monthWeek: 1, monthDay: 1 });
const defaultSafety = (channel: Channel): Safety => ({ dailyCap: channel === "whatsapp" ? 40 : 100, cooldownDays: 3, anyTime: false, from: "08:00", to: "17:00", urgent: true });

export function AutoSend({ scope, channel, templates, audience, fixture = false }: { scope: Scope; channel: Channel; templates: OutreachTemplate[]; audience: Audience; fixture?: boolean }) {
  const comm = useComm(fixture), emailOk = useEmailFlow(fixture);
  const [msg, setMsg] = useState<Msg>(() => firstTemplate(templates, scope, channel));
  const [files, setFiles] = useState<File[]>([]), [busy, setBusy] = useState(""), [note, setNote] = useState<Note>(null);
  const [typed, setTyped] = useState(""), [name, setName] = useState(""), [picked, setPicked] = useState<QuickRecipient[]>([]);
  const [when, setWhen] = useState<When>(defaultWhen), [safety, setSafety] = useState<Safety>(() => defaultSafety(channel));
  const [sender, setSender] = useState(""), [editing, setEditing] = useState<CommCampaign | null>(null);
  const [live, setLive] = useState<Live[] | null>(null), [liveErr, setLiveErr] = useState(""), [untick, setUntick] = useState<string[]>([]), [fixed, setFixed] = useState(false);
  const [myWa, setMyWa] = useState(() => { try { return localStorage.getItem(MY_WA) || ""; } catch { return ""; } });
  useEffect(() => { try { localStorage.setItem(MY_WA, myWa); } catch { /* private mode */ } }, [myWa]);
  const parsed = useMemo(() => parseRecipients(channel, typed), [channel, typed]);
  const [fills, setFills] = useState<FieldFill>({});
  const [blankMissing, setBlankMissing] = useState(false), [lastSend, setLastSend] = useState<{ ids: string[]; skipped: { name: string; reason: string }[] } | null>(null);

  const source = audience.kind === "live" ? audience.source : null;
  const loadLive = useCallback(async () => {
    if (!source) return;
    setLiveErr("");
    try { const j = await commCall<{ contacts: Live[] }>({ action: "audience-preview", source }); setLive(j.contacts); }
    catch (e) { setLive([]); setLiveErr((e as Error).message); }
  }, [source]);
  useEffect(() => { const t = setTimeout(() => void loadLive(), 0); return () => clearTimeout(t); }, [loadLive]);

  const addr = (l: Live) => (channel === "email" ? l.email : l.phone) || "";
  const liveTicked = (live || []).filter((l) => addr(l) && !untick.includes(l.id));
  const useLive = audience.kind === "live" && !fixed && !untick.length;
  const base: QuickRecipient[] = audience.kind === "live" ? liveTicked.map((l) => ({ name: l.name, address: addr(l), values: l.values }))
    : uniq(audience.editable ? [...audience.list, ...picked, ...parsed.ok] : audience.list);
  const list = withFills(base, fills);
  const out = { subject: bakeFills(msg.subject, fills), body: bakeFills(msg.body, fills) };
  const count = list.length;
  const ready = channel === "email" ? emailOk === true : Boolean(comm.data?.provider?.relays?.some((r) => r.connected) || comm.data?.provider?.mode === "cloud");
  const schedule = scheduleOf(when), runs = nextRuns(schedule);
  const relayHours = comm.data?.provider?.relays?.find((r) => r.connected)?.settings?.hours;
  const kept = editing?.sharedFiles || [];
  const check = precheck({ scope, channel, subject: out.subject, body: out.body, recipients: list, badLines: parsed.bad });
  const plain = precheck({ scope, channel, subject: msg.subject, body: msg.body, recipients: list });
  const relay = comm.data?.provider?.relays?.find((r) => r.connected);

  async function send(mode: "test" | "now" | "schedule") {
    if (busy) return;
    if (mode === "schedule" && when.mode === "once" && !isFuture(when.at)) { setNote({ k: "err", t: "Pick a date and time in the future." }); return; }
    if (mode !== "test") {
      // Say exactly what will happen before anything is committed: who, how many, from where, when, and the first message.
      const first = list[0], v = { name: first?.name || "", ...(first?.values || {}) }, n = list.length;
      const from = channel === "email" ? (sender ? "from " + sender : "from the flow’s mailbox") + " via Power Automate" : relay?.number ? "from WhatsApp " + relay.number : "from the linked WhatsApp";
      const whenTxt = mode === "now" ? (channel === "whatsapp" && !safety.urgent && relayHours ? `now (within ${relayHours.from}–${relayHours.to} WIB)` : "now") : schedule ? describeSchedule(schedule) + (runs[0] ? ", first " + wib(runs[0]) : "") : "";
      const ok = await confirmAction({
        title: mode === "now" ? `Send ${n} ${channel === "email" ? "e-mail" : "WhatsApp message"}${n === 1 ? "" : "s"} ${channel === "email" ? "" : ""}now?` : editing ? "Save the changes?" : "Save this automation?",
        body: `${channel === "email" ? "E-mail" : "Sent"} ${from}, ${whenTxt}${audience.kind === "live" && useLive ? ", to the live list (refreshed before each run)" : ""}. ${nFiles ? nFiles + " file(s) attached. " : ""}${check.missing.length && !blankMissing ? "Recipients without a value are skipped. " : ""}First message (to ${first?.name || "—"}):`,
        preview: (channel === "email" ? "Subject: " + fill(out.subject, v) + "\n\n" : "") + fill(out.body, v),
        items: list.slice(0, 6).map((r) => r.name + " · " + (channel === "email" ? r.address : "+" + r.address)).concat(n > 6 ? [`…and ${n - 6} more`] : []),
        confirmLabel: mode === "now" ? `Send ${n} now` : editing ? "Save changes" : "Save automation" });
      if (!ok) return;
    }
    setBusy(mode); setNote(null);
    try {
      const up = files.length ? await uploadFiles(files) : [];
      const j = await commCall<{ campaignId?: string; queued?: number; skipped?: { name: string; reason: string }[]; note?: string; scheduled?: boolean; recipients?: number; live?: boolean }>({ action: "quick-send", scope, channel, mode, blankMissing, defaults: fallbackValues(fills),
        name: name || undefined, subject: out.subject, body: out.body, files: [...kept, ...up], sender: sender || undefined,
        ...(audience.kind === "live" ? { source: audience.source, live: useLive, recipients: useLive ? undefined : list } : { recipients: list }),
        testTo: channel === "whatsapp" ? myWa : undefined, schedule: mode === "schedule" ? schedule : undefined, urgent: mode === "now" ? safety.urgent : false,
        safety: { dailyCap: safety.dailyCap, cooldownDays: safety.cooldownDays, hours: safety.anyTime ? null : { from: safety.from, to: safety.to } }, replaces: mode !== "test" && editing ? editing.id : undefined });
      const skipped = j.skipped?.length ? ` Skipped ${j.skipped.length}: ${j.skipped.slice(0, 3).map((s) => s.name + " (" + s.reason + ")").join("; ")}${j.skipped.length > 3 ? "…" : ""}` : "";
      setNote({ k: "ok", t: mode === "schedule" ? `Automation saved${editing ? " (replaces the old one)" : ""}: ${schedule ? describeSchedule(schedule) : ""} · ${j.live ? "live list from the database" : j.recipients + " recipient(s)"}. Next: ${runs[0] ? wib(runs[0]) : "—"}.` : (mode === "test" ? "Test: " : "") + (j.note || `${j.queued} queued.`) + skipped });
      if (mode !== "test") { setFiles([]); setEditing(null); }
      if (mode !== "schedule" && j.campaignId) setLastSend({ ids: [j.campaignId], skipped: j.skipped || [] });
      await comm.load();
    } catch (e) { setNote({ k: "err", t: (e as Error).message }); } finally { setBusy(""); }
  }

  /** "Not on WhatsApp" / wrong address → correct it in the delivery list and resend just that one, right away. */
  async function resend(rName: string, address: string) {
    const orig = list.find((r) => r.name === rName);
    try {
      const j = await commCall<{ campaignId?: string; skipped?: { name: string; reason: string }[] }>({ action: "quick-send", scope, channel, mode: "now", urgent: true, blankMissing, defaults: fallbackValues(fills), name: (name || "Resend") + " · " + rName, subject: out.subject, body: out.body, files: kept,
        recipients: [{ name: rName, address, values: orig?.values || {} }], safety: { dailyCap: safety.dailyCap, cooldownDays: 0, hours: null } });
      if (j.campaignId) setLastSend((l) => ({ ids: [...(l?.ids || []), j.campaignId!], skipped: [...(l?.skipped || []), ...(j.skipped || [])] }));
      setNote({ k: "ok", t: `Resent to ${rName} (${address}).` });
    } catch (e) { setNote({ k: "err", t: (e as Error).message }); }
  }

  function edit(c: CommCampaign, copy = false) {
    const rev = comm.data?.revisions?.find((r) => r.id === c.revisionId);
    if (rev) {
      const ct = rev.content;
      setMsg({ templateId: "", subject: ct.channel === "email" ? ct.subject : "", body: ct.channel === "email" ? ct.body : ct.body.replace(/\{\{(\d+)\}\}/g, (m, n: string) => (ct.params[Number(n) - 1] ? "{" + ct.params[Number(n) - 1] + "}" : m)) });
    }
    const s = c.schedule, base = defaultWhen();
    if (s.kind === "once") setWhen({ ...base, mode: copy ? "now" : "once", at: localInput(new Date(s.at)) });
    else if (s.kind === "recurring") setWhen({ ...base, mode: "repeat", freq: s.rrule.freq, days: s.rrule.byDay || [], time: `${pad(s.rrule.hour)}:${pad(s.rrule.minute)}`, anchor: s.rrule.anchor || base.anchor, monthBy: s.rrule.monthDay ? "day" : "week", monthWeek: s.rrule.monthWeek || 1, monthDay: s.rrule.monthDay || 1 });
    const l = c.limits;
    if (l) setSafety({ dailyCap: l.dailyCap, cooldownDays: Math.round(l.cooldownHours / 24), anyTime: !l.quiet, from: l.quiet?.to || "08:00", to: l.quiet?.from || "17:00", urgent: c.values?.__urgent === "1" });
    setSender(c.sender || ""); setName(copy ? c.name.replace(/^Test · /, "") + " (copy)" : c.name); setEditing(copy ? null : c);
    setNote({ k: "info", t: copy ? "Copied into the builder. Change what you need, then send or save." : `Editing “${c.name}”. Saving replaces it (the old one stops).` });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const nFiles = files.length + kept.length;
  const summary = `${channel === "email" ? "E-mail" : "WhatsApp"} “${(fill(msg.subject || msg.body.split("\n")[0], {}) || "message").slice(0, 60)}” to ${audience.kind === "live" && useLive ? `everyone on the ${audience.source === "imds" ? "IMDS outstanding" : "Judgement follow-up"} list (${count} now, refreshed each run)` : count + " recipient(s)"}${channel === "email" && sender ? " from " + sender : ""} · ${when.mode === "now" ? "now" + (safety.urgent && channel === "whatsapp" ? " (right away, any hour)" : "") : schedule ? describeSchedule(schedule) : ""} · max ${safety.dailyCap}/day${safety.cooldownDays ? ` · skip anyone messaged in the last ${safety.cooldownDays} day(s)` : ""}${safety.anyTime ? "" : ` · only ${safety.from}–${safety.to}`}${nFiles ? ` · ${nFiles} file(s)` : ""}.`;
  const daysMissing = when.mode === "repeat" && when.freq !== "daily" && !(when.freq === "monthly" && when.monthBy === "day") && !when.days.length;

  return <div className="ob-auto">
    {editing && <div className="ob-editing" role="status">Editing <b>{editing.name}</b> <button type="button" className="btn btn-sm" onClick={() => { setEditing(null); setNote(null); }}>Cancel edit</button></div>}
    <Steps tone={channel}>
      <Step n={1} title={channel === "email" ? "Sender · Power Automate" : "Sender · your WhatsApp"} done={ready}>
        {channel === "email" ? <>
          <EmailSender ok={emailOk}/>
          <label className="ob-field ob-narrow">Send from<select className="select-field" value={sender} onChange={(e) => setSender(e.target.value)}>
            <option value="">The flow’s own mailbox</option>{(comm.data?.senders || []).map((s) => <option key={s.email} value={s.email}>{s.name} · {s.email}</option>)}</select>
            <small className="ob-hint">Mailboxes allowed in FOLLOWUP_SENDERS (Vercel).</small></label>
        </> : <WaSender data={comm.data} reload={comm.load}/>}
      </Step>
      <Step n={2} title="Recipients" done={count > 0} aside={<span className="ob-count">{count}</span>}>
        {audience.kind === "live" ? <LiveList audience={audience} channel={channel} live={live} err={liveErr} addr={addr} untick={untick} setUntick={setUntick} fixed={fixed || untick.length > 0} setFixed={setFixed} reload={loadLive}/> : <>
          {audience.label && <p className="ob-hint">{audience.label}</p>}
          {audience.editable && <RecipientPicker channel={channel} value={picked} onChange={setPicked}/>}
          {audience.editable && <label className="ob-field">{channel === "email" ? "E-mail addresses" : "WhatsApp numbers"} · one per line, optionally “Name, address”
            <textarea className="textarea-field" rows={3} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={channel === "email" ? "Rina Wati, rina@supplier.co.id\nandi@supplier.co.id" : "Rina, 0812 3456 7890\n+62 813 1111 2222"}/></label>}
          {parsed.bad.length > 0 && <p className="ob-note ob-note-err">Not understood: {parsed.bad.slice(0, 4).join(", ")}</p>}
        </>}
      </Step>
      <Step n={3} title="Message & files">
        <MessageEditor scope={scope} channel={channel} templates={templates} value={msg} onChange={setMsg} sample={list[0] ? { name: list[0].name, ...(list[0].values || {}), ...Object.fromEntries(Object.entries(fills).filter(([, f]) => f.all && f.text.trim()).map(([k, f]) => [k, f.text])) } : undefined}/>
        <FieldsBox scope={scope} used={plain.used} recipients={base} fills={fills} onChange={setFills}/>
        {kept.length > 0 && <p className="ob-hint">Kept from the saved automation: {kept.map((f) => f.name).join(", ")}</p>}
        <DropZone files={files} onChange={setFiles} max={channel === "whatsapp" ? 3 : 5} maxMb={channel === "whatsapp" ? 16 : 10}/>
      </Step>
      <Step n={4} title="When">
        <WhenPicker when={when} setWhen={setWhen} runs={runs}/>
      </Step>
      <Step n={5} title="Safety (anti-spam / anti-ban)">
        <details className="ob-more">
          <summary>Max {safety.dailyCap} per day · {safety.cooldownDays ? `skip anyone messaged in the last ${safety.cooldownDays} day(s)` : "never skip"} · {safety.anyTime ? "any time" : `${safety.from}–${safety.to} WIB`}{when.mode === "now" && channel === "whatsapp" && safety.urgent ? " · right away" : ""} <span className="ob-more-edit">Change</span></summary>
        <div className="ob-grid">
          <label className="ob-field">Max messages per day (this automation)<input className="field" type="number" min={1} max={2000} value={safety.dailyCap} onChange={(e) => setSafety({ ...safety, dailyCap: e.target.valueAsNumber || 1 })}/>
            <small className={"ob-hint" + (safety.dailyCap > (channel === "whatsapp" ? 40 : 100) ? " ob-warn" : "")}>Recommended {channel === "whatsapp" ? "40 for WhatsApp" : "up to 100 for e-mail"}. The rest goes the next day.</small></label>
          <label className="ob-field">Skip anyone messaged in the last … days<input className="field" type="number" min={0} max={60} value={safety.cooldownDays} onChange={(e) => setSafety({ ...safety, cooldownDays: Math.max(0, e.target.valueAsNumber || 0) })}/><small className="ob-hint">0 = never skip. E-mail and WhatsApp count together.</small></label>
          <div className="ob-field">Only send between (WIB)
            <span className="ob-row"><input className="field ob-num" type="time" value={safety.from} disabled={safety.anyTime} onChange={(e) => setSafety({ ...safety, from: e.target.value })} aria-label="Send from"/>and<input className="field ob-num" type="time" value={safety.to} disabled={safety.anyTime} onChange={(e) => setSafety({ ...safety, to: e.target.value })} aria-label="Send until"/></span>
            <label className="ob-checks"><input type="checkbox" checked={safety.anyTime} onChange={(e) => setSafety({ ...safety, anyTime: e.target.checked })}/> Any time</label></div>
        </div>
        {when.mode === "now" && channel === "whatsapp" && <label className="ob-checks ob-urgent"><input type="checkbox" checked={safety.urgent} onChange={(e) => setSafety({ ...safety, urgent: e.target.checked })}/> <span><b>Send right away</b>, even outside the sender’s hours{relayHours ? ` (${relayHours.from}–${relayHours.to})` : ""} — e.g. to test tonight. Off = it waits for the sending hours.</span></label>}
        {channel === "whatsapp" && <p className="ob-hint">Always on as well: one message at a time with a random pause (Sender settings), the number is checked on WhatsApp first, files after the text, STOP replies are never messaged again.</p>}
        </details>
      </Step>
      <Step n={6} title="Review and send">
        <p className="ob-summary">{summary}</p>
        <div className="ob-row">
          <label className="ob-field ob-grow">Name<input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder={channel === "email" ? "e.g. Weekly IMDS reminder" : "e.g. Training invitation"}/></label>
          {channel === "whatsapp" ? <label className="ob-field">Your WhatsApp number (for the test)<input className="field" inputMode="tel" value={myWa} onChange={(e) => setMyWa(e.target.value)} placeholder="0812…"/></label>
            : <span className="ob-hint ob-grow">The test goes to your own account e-mail, with the first recipient’s values.</span>}
        </div>
        <PrecheckBox result={check} onFix={(f) => setMsg({ ...msg, subject: applyFix(msg.subject, f), body: applyFix(msg.body, f) })} blankMissing={blankMissing} setBlankMissing={setBlankMissing}/>
        <div className="ob-sendbar-row ob-sendbar-sticky">
          <button type="button" className="ob-btn ob-btn-test" disabled={!!busy || !ready || check.blocking} onClick={() => void send("test")}>{busy === "test" ? "Sending test…" : "Send test to me"}</button>
          {when.mode === "now" ? <button type="button" className="ob-btn ob-btn-now" disabled={!!busy || !ready || !count || check.blocking} onClick={() => void send("now")}>{busy === "now" ? "Sending…" : `Blast now · ${count}`}</button>
            : <button type="button" className="ob-btn ob-btn-sched" disabled={!!busy || !ready || check.blocking || !schedule || daysMissing} onClick={() => void send("schedule")}>{busy === "schedule" ? "Saving…" : editing ? "Save changes" : "Save automation"}</button>}
        </div>
        {!ready && <p className="ob-hint">Connect the sender in step 1 first.</p>}
        {check.blocking && ready && <p className="ob-hint ob-warn">Fix the items marked ✕ above first.</p>}
        <p className="ob-hint">A test saves nothing. {when.mode === "now" ? "Blast now sends once." : "Save automation keeps it running on its schedule until you pause or stop it."}</p>
        <NoteLine note={note}/>
        {lastSend && <Delivery key={lastSend.ids.join()} ids={lastSend.ids} channel={channel} skipped={lastSend.skipped} onResend={resend} title="Delivery of this send"/>}
      </Step>
    </Steps>
    <Automations data={comm.data} reload={comm.load} scope={scope} channel={channel} onEdit={edit}/>
  </div>;
}

function WhenPicker({ when, setWhen, runs }: { when: When; setWhen: (w: When) => void; runs: string[] }) {
  const p = (x: Partial<When>) => setWhen({ ...when, ...x });
  const needDays = when.mode === "repeat" && (when.freq !== "monthly" || when.monthBy === "week");
  return <div className="ob-when">
    <div className="ob-seg" role="radiogroup" aria-label="When">{([["now", "Now (blast)"], ["once", "Once, later"], ["repeat", "Repeat"]] as const).map(([k, l]) =>
      <button key={k} type="button" role="radio" aria-checked={when.mode === k} className={when.mode === k ? "on" : ""} onClick={() => p({ mode: k })}>{l}</button>)}</div>
    {when.mode === "once" && <label className="ob-field ob-narrow">Date and time<input className="field" type="datetime-local" value={when.at} onChange={(e) => p({ at: e.target.value })}/></label>}
    {when.mode === "repeat" && <div className="ob-grid">
      <label className="ob-field">How often<select className="select-field" value={when.freq} onChange={(e) => p({ freq: e.target.value as When["freq"], days: e.target.value === "daily" ? [] : when.days.length ? when.days : [1] })}>
        <option value="daily">Every day</option><option value="weekly">Every week</option><option value="biweekly">Every 2 weeks</option><option value="monthly">Every month</option></select></label>
      <label className="ob-field">Time (WIB)<input className="field" type="time" value={when.time} onChange={(e) => p({ time: e.target.value || "09:00" })}/></label>
      {when.freq === "biweekly" && <label className="ob-field">Starting the week of<input className="field" type="date" value={when.anchor} onChange={(e) => p({ anchor: e.target.value })}/></label>}
      {when.freq === "monthly" && <label className="ob-field">On<select className="select-field" value={when.monthBy} onChange={(e) => p({ monthBy: e.target.value as When["monthBy"] })}><option value="week">a weekday of a week</option><option value="day">a day number</option></select></label>}
      {when.freq === "monthly" && when.monthBy === "week" && <label className="ob-field">Week<select className="select-field" value={when.monthWeek} onChange={(e) => p({ monthWeek: Number(e.target.value) })}>{WEEK.map((w, i) => <option key={w} value={i + 1}>{w[0].toUpperCase() + w.slice(1)} week</option>)}</select></label>}
      {when.freq === "monthly" && when.monthBy === "day" && <label className="ob-field">Day of the month<input className="field" type="number" min={1} max={31} value={when.monthDay} onChange={(e) => p({ monthDay: Math.max(1, Math.min(31, e.target.valueAsNumber || 1)) })}/></label>}
    </div>}
    {needDays && <div className="ob-field">{when.freq === "daily" ? "Days (none = every day)" : "Day(s)"}<div className="ob-days" role="group" aria-label="Days">{ORDER.map((d) => <button type="button" key={d} aria-pressed={when.days.includes(d)} className={when.days.includes(d) ? "on" : ""} onClick={() => p({ days: when.days.includes(d) ? when.days.filter((x) => x !== d) : [...when.days, d] })}>{DAY[d]}</button>)}
      {when.freq === "daily" && <button type="button" className="ob-link" onClick={() => p({ days: [1, 2, 3, 4, 5] })}>Weekdays</button>}</div></div>}
    {when.mode !== "now" && <p className="ob-hint" aria-live="polite">{runs.length ? "Next: " + runs.map(wib).join(" · ") : "No run in the next 10 weeks — check the days."}</p>}
  </div>;
}

function LiveList({ audience, channel, live, err, addr, untick, setUntick, fixed, setFixed, reload }: {
  audience: Extract<Audience, { kind: "live" }>; channel: Channel; live: Live[] | null; err: string; addr: (l: Live) => string;
  untick: string[]; setUntick: (v: string[]) => void; fixed: boolean; setFixed: (v: boolean) => void; reload: () => Promise<void>;
}) {
  const [q, setQ] = useState("");
  if (!live) return <p className="ob-hint" role="status">Loading the list from the database…</p>;
  const rows = live.filter((l) => !q || (l.name + " " + Object.values(l.values).join(" ")).toLowerCase().includes(q.toLowerCase()));
  const usable = live.filter((l) => addr(l)), missing = live.length - usable.length, on = usable.filter((u) => !untick.includes(u.id)).length;
  return <div className="ob-live">
    <p className="ob-hint">{audience.label}</p>
    {err && <p className="ob-note ob-note-err">{err}</p>}
    <div className="ob-row">
      <span className="ob-count">{on} ready</span>
      {missing > 0 && <span className="status status-amber">{missing} without {channel === "email" ? "e-mail" : "WhatsApp number"} (add in the Directory)</span>}
      <input className="field ob-grow" placeholder="Filter…" aria-label="Filter the list" value={q} onChange={(e) => setQ(e.target.value)}/>
      <button type="button" className="btn btn-sm" onClick={() => void reload()}>Refresh</button>
    </div>
    <div className="table-scroll ob-table ob-table-sm"><table className="register-table" aria-label="Recipients from the database"><thead><tr><th scope="col"><input type="checkbox" aria-label="Tick all" checked={!untick.length} onChange={(e) => setUntick(e.target.checked ? [] : usable.map((u) => u.id))}/></th><th scope="col">Recipient</th><th scope="col">Supplier</th><th scope="col">{channel === "email" ? "E-mail" : "WhatsApp"}</th><th scope="col">Open</th></tr></thead>
      <tbody>{rows.map((l) => <tr key={l.id}><td><input type="checkbox" aria-label={"Include " + l.name} disabled={!addr(l)} checked={!!addr(l) && !untick.includes(l.id)} onChange={(e) => setUntick(e.target.checked ? untick.filter((x) => x !== l.id) : [...untick, l.id])}/></td>
        <td>{l.name}</td><td>{l.values.supplier}{l.values.supplierCode || l.values.vendor_code ? <div className="ob-hint mono">{l.values.supplierCode || l.values.vendor_code}</div> : null}</td>
        <td className="mono">{addr(l) ? (channel === "email" ? addr(l) : "+" + addr(l)) : <span className="ob-warn">none</span>}</td><td>{l.values.count || "—"}</td></tr>)}
        {!rows.length && <tr><td colSpan={5}>Nobody is waiting for a follow-up right now.</td></tr>}</tbody></table></div>
    <div className="ob-seg ob-seg-wrap" role="radiogroup" aria-label="Who gets it on each run">
      <button type="button" role="radio" aria-checked={!fixed} className={!fixed ? "on" : ""} disabled={untick.length > 0} onClick={() => setFixed(false)}>Everyone on this list, refreshed before every run (recommended)</button>
      <button type="button" role="radio" aria-checked={fixed} className={fixed ? "on" : ""} onClick={() => setFixed(true)}>Only these, fixed</button>
    </div>
    {untick.length > 0 && <p className="ob-hint">Some are unticked, so the list is fixed to the ticked ones.</p>}
  </div>;
}

type JobRow = { campaign_id?: string; campaignId?: string; status: string; reason?: string | null; updated_at?: string };
const SENT = ["accepted", "sent", "delivered", "read"], WAIT = ["queued", "claimed", "handed_off"], BAD = ["failed", "skipped", "unknown", "cancelled"];
const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? m + " min" : Math.round(m / 60) + " h"; };

/** Why are messages still waiting? Plain answers from the sender state and the job's own reason. */
function whyWaiting(c: CommCampaign, jobs: JobRow[], data: CommData | null): { tone: "warn" | "info"; text: string } {
  const reason = jobs.find((j) => j.reason)?.reason;
  if (c.channel === "email") return { tone: "info", text: reason || "Waiting for the next hourly run to Power Automate." };
  const relays = data?.provider?.relays || [], live = relays.find((r) => r.connected);
  if (!relays.length) return { tone: "warn", text: "No WhatsApp sender is set up. Set it up in step 1 (Sender)." };
  if (!live) return { tone: "warn", text: "The WhatsApp sender is not connected: the PC is off or asleep, the bot window was closed, or WhatsApp was logged out. Start it on the PC." };
  if (live.lastSeen && Date.now() - Date.parse(live.lastSeen) > 12 * 60_000) return { tone: "warn", text: `The sender PC last reported ${ago(live.lastSeen)} ago. Is the PC on and online, and the bot window open?` };
  if (live.outdated) return { tone: "warn", text: "The bot on the PC is the old version: it only sends 08:00–17:00 and ignores “send right away”. Click “Download the update” in step 1 and run it on that PC (WhatsApp stays linked)." };
  if (live.settings && live.sentToday >= live.settings.dailyCap) return { tone: "warn", text: `Today's limit of the sender is reached (${live.sentToday}/${live.settings.dailyCap}). It continues tomorrow; tests still go.` };
  if (jobs.some((j) => j.status === "handed_off")) return { tone: "info", text: reason || "Being sent now, one at a time with a pause." };
  return { tone: "info", text: reason || "Queued. The sender picks it up within a minute, one message at a time with a pause." };
}

/** Your automations: Scheduled (with next run) · Waiting to be sent (with why) · History (delete / clear). */
export function Automations({ data, reload, scope, channel, onEdit }: { data: CommData | null; reload: () => Promise<void>; scope: Scope; channel: Channel; onEdit?: (c: CommCampaign, copy?: boolean) => void }) {
  const [note, setNote] = useState<Note>(null), [busy, setBusy] = useState(""), [open, setOpen] = useState("");
  const details = (c: CommCampaign) => <><button type="button" className="btn btn-sm" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? "" : c.id)}>{open === c.id ? "Hide" : "Details"}</button>
    {open === c.id && <div className="ob-full"><Delivery ids={[c.id]} channel={c.channel} title={"Delivery of " + c.name}/></div>}</>;
  const purpose = purposeOf(scope, channel);
  const mine = (data?.campaigns || []).filter((c) => c.channel === channel && (c.purpose === purpose || (scope === "tracker" && c.purpose === "imds-followup")));
  const jobsOf = (id: string) => ((data?.jobs || []) as JobRow[]).filter((j) => (j.campaign_id || j.campaignId) === id);
  const n = (id: string, set: string[]) => jobsOf(id).filter((j) => set.includes(j.status)).length;
  const unconfirmed = (id: string) => jobsOf(id).filter((j) => j.status === "unknown" || (j.status === "cancelled" && j.reason === NEVER_CONFIRMED)).length;
  const scheduled = mine.filter((c) => (c.status === "active" || c.status === "paused") && (c.schedule.kind === "recurring" || (c.schedule.kind === "once" && isFuture(c.schedule.at) && !jobsOf(c.id).length)));
  const waiting = mine.filter((c) => !scheduled.includes(c) && c.status !== "stopped" && n(c.id, WAIT) > 0);
  const history = mine.filter((c) => !scheduled.includes(c) && !waiting.includes(c));
  async function act(body: Record<string, unknown>, msg: (j: Record<string, number>) => string, key: string) {
    if (busy) return; setBusy(key); setNote(null);
    try { const j = await commCall<Record<string, number>>(body); setNote({ k: "ok", t: msg(j) }); await reload(); } catch (e) { setNote({ k: "err", t: (e as Error).message }); } finally { setBusy(""); }
  }
  const deleted = (j: Record<string, number>) => (j.deleted ? `Deleted with its log${j.cancelled ? `; ${j.cancelled} message(s) not sent were cancelled` : ""}.` : "Not deleted: a message is being sent this very moment. Try again in a minute.");
  if (data?.tableMissing) return <p className="ob-note ob-note-err">Run the communication migrations in Supabase first (PANDUAN 6g).</p>;
  const tally = (c: CommCampaign) => <span className="ob-tally"><span title="Sent / handed off">✓ {n(c.id, SENT)}</span><span title="Waiting">⏳ {n(c.id, WAIT)}</span><span title="Failed, skipped or cancelled">✕ {n(c.id, BAD)}</span></span>;
  const who = (c: CommCampaign) => (c.audience.source ? (c.audience.source === "imds" ? "IMDS outstanding (live)" : "Judgement follow-up (live)") : c.audience.contactIds.length + " recipient(s)");
  return <section className="ob-list ob-autos" aria-label="Your automations">
    <h3>Your automations</h3>
    <h4>Scheduled <span className="ob-count">{scheduled.length}</span></h4>
    {!scheduled.length ? <p className="ob-hint">Nothing scheduled. Choose “Once, later” or “Repeat” in step 4 and press Save automation.</p> :
      <div className="table-scroll ob-table ob-table-sm"><table className="register-table" aria-label="Scheduled automations"><thead><tr><th scope="col">Name</th><th scope="col">When</th><th scope="col">Next run</th><th scope="col">Recipients</th><th scope="col">Sent</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{scheduled.map((c) => { const nx = c.status === "active" ? nextRuns(c.schedule, 1)[0] : null; return <tr key={c.id}>
          <td><b>{c.name}</b></td><td>{describeWhen(c)}</td><td><b>{nx ? wib(nx) : c.status === "paused" ? "paused" : "—"}</b></td><td>{who(c)}{c.limits ? <div className="ob-hint">max {c.limits.dailyCap}/day</div> : null}</td><td>{tally(c)}</td>
          <td><span className={"status " + (c.status === "active" ? "status-green" : "status-amber")}>{c.status === "active" ? "on" : "paused"}</span></td>
          <td className="ob-acts">{onEdit && <button type="button" className="btn btn-sm" onClick={() => onEdit(c)}>Edit</button>}
            {c.status === "active" ? <button type="button" className="btn btn-sm" onClick={() => void act({ action: "pause", id: c.id }, () => "Paused.", "p" + c.id)}>Pause</button> : <button type="button" className="btn btn-sm" onClick={() => void act({ action: "resume", id: c.id }, () => "Resumed.", "r" + c.id)}>Resume</button>}
            <button type="button" className="btn btn-sm ob-danger" onClick={() => { if (window.confirm(`Stop “${c.name}”? Messages still waiting are cancelled.`)) void act({ action: "cancel-send", id: c.id }, (j) => `Stopped${j.cancelled ? `; ${j.cancelled} waiting message(s) cancelled` : ""}.`, "s" + c.id); }}>Stop</button></td>
        </tr>; })}</tbody></table></div>}
    <h4>Waiting to be sent <span className="ob-count">{waiting.length}</span></h4>
    {!waiting.length ? <p className="ob-hint">Nothing waiting.</p> : <ul>{waiting.map((c) => { const w = whyWaiting(c, jobsOf(c.id).filter((j) => WAIT.includes(j.status)), data); return <li key={c.id}>
      <div><b>{c.name}</b><span className="ob-hint">{describeWhen(c)} · {who(c)}</span><span className={"ob-why ob-why-" + w.tone}>{w.text}</span></div>{tally(c)}
      <button type="button" className="btn btn-sm ob-danger" disabled={!!busy} onClick={() => { if (window.confirm(`Cancel “${c.name}”? Messages not sent yet are not sent; it moves to History.`)) void act({ action: "cancel-send", id: c.id }, (j) => `Cancelled ${j.cancelled} waiting message(s). Messages already sent stay sent.`, "c" + c.id); }}>Cancel</button>
      <button type="button" className="btn btn-sm ob-danger" disabled={!!busy} onClick={() => { if (window.confirm(`Cancel and delete “${c.name}” with its log? Messages already sent stay sent.`)) void act({ action: "delete-sends", ids: [c.id] }, deleted, "d" + c.id); }}>Delete</button>{details(c)}</li>; })}</ul>}
    <div className="ob-row ob-hist-h"><h4>History <span className="ob-count">{history.length}</span></h4>
      {history.length > 0 && <button type="button" className="btn btn-sm ob-danger ob-push" disabled={!!busy} onClick={() => { if (window.confirm(`Delete all ${history.length} finished or stopped sends and their log? This cannot be undone.`)) void act({ action: "clear-finished", purpose }, (j) => `Deleted ${j.deleted}${j.kept ? `; ${j.kept} kept because messages are still waiting` : ""}.`, "clear"); }}>Clear history</button>}</div>
    {!history.length ? <p className="ob-hint">No finished sends. Finished sends older than 30 days are removed automatically.</p> : <ul>{history.slice(0, 50).map((c) => <li key={c.id}>
      <div><b>{c.name}</b><span className="ob-hint">{describeWhen(c)} · {who(c)}</span></div>{tally(c)}
      <span className="status status-gray">{c.status === "completed" ? "done" : c.status}</span>
      {details(c)}
      {n(c.id, WAIT) > 0 && <button type="button" className="btn btn-sm ob-danger" disabled={!!busy} onClick={() => void act({ action: "cancel-send", id: c.id }, (j) => `Cancelled ${j.cancelled} message(s) that were not sent.`, "c" + c.id)}>Cancel waiting</button>}
      {c.channel === "whatsapp" && unconfirmed(c.id) > 0 && <button type="button" className="btn btn-sm" disabled={!!busy} title="Messages the sender never confirmed" onClick={() => { if (window.confirm(`${unconfirmed(c.id)} message(s) of “${c.name}” were never confirmed by the sender. Messages with no send attempt on record go back to the queue; any with a recorded attempt are left alone (they may have gone out). Send again?`)) void act({ action: "resend-unconfirmed", id: c.id }, (j) => (j.requeued ? `${j.requeued} message(s) back in the queue.` : "Nothing to send again: the sender reported an attempt for each, so they may have gone out. Check WhatsApp on the phone."), "u" + c.id); }}>Send again</button>}
      {onEdit && <button type="button" className="btn btn-sm" onClick={() => onEdit(c, true)}>Copy</button>}
      <button type="button" className="btn btn-sm ob-danger" disabled={!!busy} onClick={() => { if (window.confirm(`Delete “${c.name}” with its log? This cannot be undone.`)) void act({ action: "delete-sends", ids: [c.id] }, deleted, "d" + c.id); }}>Delete</button></li>)}</ul>}
    <NoteLine note={note}/>
  </section>;
}
