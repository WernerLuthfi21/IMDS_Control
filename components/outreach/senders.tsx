"use client";
// Step 1 of every Automate screen: who sends. E-mail = the Power Automate flow; WhatsApp = the free WA Relay bot on a
// PC (set up from here in three clicks). Both say plainly whether they are ready.
import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { commCall, NoteLine, type Note } from "./kit";
import { RELAY_DEFAULTS, riskOf, type RelaySettings } from "@/lib/comm/relay-settings";
import type { FileRef, Limits, Schedule } from "@/lib/comm/types";

export type RelayRow = { id: string; name: string; createdAt: string; lastSeen: string | null; connected: boolean; number: string; sentToday: number; dailyCap: number; version: string; qr: string | null; settings?: RelaySettings; outdated?: boolean };
type Job = { campaign_id?: string; campaignId?: string; status: string };
export type CommCampaign = { id: string; name: string; purpose: string; channel: "email" | "whatsapp"; status: string; schedule: Schedule; audience: { contactIds: string[]; source?: "imds" | "judgement" };
  revisionId?: string; limits?: Limits; values?: Record<string, string>; sender?: string; sharedFiles?: FileRef[] };
export type CommRevision = { id: string; content: { channel: "email"; subject: string; body: string } | { channel: "whatsapp"; body: string; params: string[] } };
export type CommData = { role?: string; provider?: { mode?: string; relays?: RelayRow[] }; campaigns?: CommCampaign[]; revisions?: CommRevision[]; jobs?: Job[]; senders?: { name: string; email: string }[]; tableMissing?: boolean; error?: string };

/** GET /api/comm (provider, campaigns, recent jobs). `fixture` returns an empty, ready state for tests. */
export function useComm(fixture = false) {
  const [data, setData] = useState<CommData | null>(fixture ? { role: "admin", provider: { mode: "off", relays: [] }, campaigns: [], jobs: [] } : null);
  const load = useCallback(async () => {
    if (fixture) return;
    try { const r = await fetch("/api/comm", { cache: "no-store", credentials: "same-origin" }); const j = await r.json().catch(() => ({})); setData(r.ok ? j : { error: j.error || "HTTP " + r.status, tableMissing: j.tableMissing }); }
    catch (e) { setData({ error: (e as Error).message }); }
  }, [fixture]);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);
  return { data, load };
}

export function useEmailFlow(fixture = false) {
  const [ok, setOk] = useState<boolean | null>(fixture ? false : null);
  useEffect(() => {
    if (fixture) return;
    let on = true;
    fetch("/api/automation/status", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (on) setOk(Boolean(j?.configured?.email)); }).catch(() => { if (on) setOk(false); });
    return () => { on = false; };
  }, [fixture]);
  return ok;
}

export function EmailSender({ ok }: { ok: boolean | null }) {
  return <div className="ob-sender">
    <span className={"status " + (ok ? "status-green" : ok === null ? "status-gray" : "status-amber")}>{ok ? "Power Automate e-mail flow connected" : ok === null ? "Checking…" : "E-mail flow not connected"}</span>
    {ok === false && <details><summary>How to connect (once)</summary><ol className="ob-howto">
      <li>Build the supplier e-mail flow in Power Automate (guide: PANDUAN section 6).</li>
      <li>In Vercel set <code>POWER_AUTOMATE_EMAIL_URL</code> and <code>POWER_AUTOMATE_SECRET</code>, then redeploy.</li>
      <li>Until then use <b>Manual</b>: Outlook drafts work without any setup.</li></ol></details>}
    <span className="ob-hint">“Sent” here means handed off to the flow, not proof that the supplier received it.</span>
  </div>;
}

/** WhatsApp sender = WA Relay: download → run on the PC → scan the QR shown here → Connected. */
export function WaSender({ data, reload }: { data: CommData | null; reload: () => Promise<void> }) {
  const relays = data?.provider?.relays || [], admin = data?.role === "admin";
  const live = relays.find((r) => r.connected), pending = relays.find((r) => !r.connected);
  const [busy, setBusy] = useState(false), [note, setNote] = useState<Note>(null), [svg, setSvg] = useState(""), [watch, setWatch] = useState(false);
  const [files, setFiles] = useState<{ windows: string; unix: string } | null>(null);
  const qr = pending?.qr || null;
  useEffect(() => { let on = true; if (qr) QRCode.toString(qr, { type: "svg", margin: 1, width: 220 }).then((x) => { if (on) setSvg(x); }, () => setSvg("")); return () => { on = false; }; }, [qr]);
  useEffect(() => { if (!watch || live) return; const t = window.setInterval(() => void reload(), 4000), stop = window.setTimeout(() => setWatch(false), 15 * 60_000); return () => { window.clearInterval(t); window.clearTimeout(stop); }; }, [watch, live, reload]);
  const save = (text: string, name: string) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/octet-stream" })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); };
  const unixLike = typeof navigator !== "undefined" && !/Windows/i.test(navigator.userAgent) && /Mac|Linux/i.test(navigator.userAgent);
  async function create(replaces?: string) {
    if (busy) return; setBusy(true); setNote(null);
    try { const j = await commCall<{ windows: string; unix: string }>({ action: "create-relay", name: "WA Relay", replaces }); setFiles(j); save(unixLike ? j.unix : j.windows, unixLike ? "setup-imds-wa-relay.sh" : "setup-imds-wa-relay.cmd"); setWatch(true); setNote({ k: "ok", t: "Installer downloaded. Double-click it on the PC that stays on." }); await reload(); }
    catch (e) { setNote({ k: "err", t: (e as Error).message }); } finally { setBusy(false); }
  }
  async function remove(id: string) { if (!window.confirm("Remove this WhatsApp relay? It stops sending.")) return; try { await commCall({ action: "revoke-relay", id }); await reload(); } catch (e) { setNote({ k: "err", t: (e as Error).message }); } }
  const old = live?.outdated ? live : null;
  if (data?.provider?.mode === "cloud") return <div className="ob-sender"><span className="status status-green">Official WhatsApp Cloud API</span><span className="ob-hint">Free-text blasts need the WA Relay; the Cloud API only sends provider-approved templates.</span></div>;
  return <div className="ob-sender" aria-label="WhatsApp sender">
    {old && admin && <div className="ob-update" role="alert"><b>Update the WhatsApp sender once (about 1 minute)</b><span>The bot on the PC is an older version: it only sends in its own office hours and cannot use the settings below. Download the update and double-click it on the same PC — WhatsApp stays linked (no new QR); after that it updates itself.</span>
      <button type="button" className="ob-btn ob-btn-now" disabled={busy} onClick={() => void create(old.id)}>{busy ? "Preparing…" : "Download the update"}</button></div>}
    {live ? <span className="status status-green">Connected · {live.number || "your number"} · {live.sentToday}/{live.settings?.dailyCap || live.dailyCap || "?"} today</span>
      : <span className="status status-amber">{pending ? (qr ? "Scan the QR with the WhatsApp phone" : "Waiting for the PC…") : "Not set up yet"}</span>}
    {!live && <ol className="ob-howto">
      <li className={pending ? "done" : ""}><b>Download</b> the installer {admin ? <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void create()}>{pending ? "Download again" : "Set up WhatsApp sender"}</button> : <i>(an admin does this)</i>}
        {files && <> <button type="button" className="btn btn-sm" onClick={() => save(files.unix, "setup-imds-wa-relay.sh")}>macOS / Linux file</button></>}</li>
      <li><b>Double-click</b> it on a PC that stays on (Windows: <i>More info → Run anyway</i>). It installs itself in about 2 minutes and starts with Windows.</li>
      <li><b>Scan</b> with a <b>dedicated</b> WhatsApp number: WhatsApp → Linked devices → Link a device.
        {qr && svg && <div className="ob-qr" role="img" aria-label="WhatsApp pairing QR code" dangerouslySetInnerHTML={{ __html: svg }}/>}</li></ol>}
    {relays.length > 0 && <details><summary>{relays.length} relay{relays.length > 1 ? "s" : ""}</summary><ul className="ob-relays">{relays.map((r) => <li key={r.id}>
      <span>{r.name} · {r.connected ? "connected " + r.number : r.lastSeen ? "not connected" : "waiting"}{r.lastSeen ? " · seen " + new Date(r.lastSeen).toLocaleTimeString("en-GB") : ""}</span>
      {admin && <button type="button" className="btn btn-sm" onClick={() => void remove(r.id)}>Remove</button>}</li>)}</ul>
      {admin && live && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void create()}>Set up another PC</button>}</details>}
    {live && <RelaySettingsBox relay={live} admin={admin} reload={reload}/>}
    <span className="ob-hint">Unofficial client: WhatsApp may limit numbers that send automatically. Use a dedicated number; the relay follows the Sender settings below (daily limit, random pause, sending hours), and anyone who replies STOP is never messaged again.</span>
    <NoteLine note={note}/>
  </div>;
}

/** Sending rules of the WhatsApp sender (anti-ban): daily limit, pause between messages, sending hours. */
function RelaySettingsBox({ relay, admin, reload }: { relay: RelayRow; admin: boolean; reload: () => Promise<void> }) {
  const [s, setS] = useState<RelaySettings>(relay.settings || RELAY_DEFAULTS), [busy, setBusy] = useState(false), [note, setNote] = useState<Note>(null);
  const risk = riskOf(s), anyTime = !s.hours;
  async function save() { setBusy(true); try { await commCall({ action: "relay-settings", id: relay.id, settings: s }); setNote({ k: "ok", t: "Saved. The sender applies it within 5 minutes." }); await reload(); } catch (e) { setNote({ k: "err", t: (e as Error).message }); } finally { setBusy(false); } }
  return <details className="ob-safety"><summary><b>Sender settings (anti-ban)</b> <span className="ob-hint">{s.dailyCap}/day · {s.minGapSec}–{s.maxGapSec} s apart · {s.hours ? s.hours.from + "–" + s.hours.to : "any time"}</span></summary>
    <div className="ob-grid">
      <label className="ob-field">Max messages per day<input className="field" type="number" min={1} max={1000} value={s.dailyCap} disabled={!admin} onChange={(e) => setS({ ...s, dailyCap: e.target.valueAsNumber || 1 })}/><small className="ob-hint">Recommended 40 for a new number; raise slowly.</small></label>
      <label className="ob-field">Pause between messages (seconds)<span className="ob-row"><input className="field ob-num" type="number" min={5} max={600} value={s.minGapSec} disabled={!admin} onChange={(e) => setS({ ...s, minGapSec: e.target.valueAsNumber || 5 })} aria-label="Shortest pause"/>to<input className="field ob-num" type="number" min={5} max={1800} value={s.maxGapSec} disabled={!admin} onChange={(e) => setS({ ...s, maxGapSec: e.target.valueAsNumber || 5 })} aria-label="Longest pause"/></span><small className="ob-hint">A random pause in this range looks like a person.</small></label>
      <div className="ob-field">Sending hours (WIB)
        <span className="ob-row"><input className="field ob-num" type="time" value={s.hours?.from || "08:00"} disabled={!admin || anyTime} onChange={(e) => setS({ ...s, hours: { from: e.target.value, to: s.hours?.to || "17:00" } })} aria-label="From"/>to<input className="field ob-num" type="time" value={s.hours?.to || "17:00"} disabled={!admin || anyTime} onChange={(e) => setS({ ...s, hours: { from: s.hours?.from || "08:00", to: e.target.value } })} aria-label="To"/></span>
        <label className="ob-checks"><input type="checkbox" checked={anyTime} disabled={!admin} onChange={(e) => setS({ ...s, hours: e.target.checked ? null : RELAY_DEFAULTS.hours })}/> Any time (also nights and weekends)</label>
        <small className="ob-hint">Outside these hours only tests and sends marked “right away” go out; the rest wait.</small></div>
    </div>
    <p className={"ob-risk ob-risk-" + risk.level}>{risk.text}</p>
    {admin && <div className="ob-row"><button type="button" className="ob-btn ob-btn-now" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save sender settings"}</button><button type="button" className="btn btn-sm" onClick={() => setS(RELAY_DEFAULTS)}>Recommended values</button></div>}
    <NoteLine note={note}/>
  </details>;
}
