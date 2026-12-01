"use client";
// Step 1 of every Automate screen: who sends. E-mail = the Power Automate flow; WhatsApp = the free WA Relay bot on a
// PC (set up from here in three clicks). Both say plainly whether they are ready.
import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { commCall, NoteLine, type Note } from "./kit";
import { RELAY_DEFAULTS, riskOf, type RelaySettings } from "@/lib/comm/relay-settings";
import type { FileRef, Limits, Schedule } from "@/lib/comm/types";

export type RelayRow = { id: string; name: string; createdAt: string; lastSeen: string | null; connected: boolean; number: string; sentToday: number; dailyCap: number; version: string; qr: string | null; settings?: RelaySettings; outdated?: boolean; state?: string; host?: string; platform?: string; pending?: string | null };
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
const fresh = (iso: string | null | undefined, min: number) => Boolean(iso && Date.now() - Date.parse(iso) < min * 60_000);
/** WhatsApp sender = WA Relay bot on a PC. One clear status (installer → bot running → WhatsApp linked) with the next
 *  step, the QR right here, and one-click fixes: show a new QR / link another number, repair or reinstall, remove. */
export function WaSender({ data, reload }: { data: CommData | null; reload: () => Promise<void> }) {
  const relays = data?.provider?.relays || [], admin = data?.role === "admin";
  const live = relays.find((r) => r.connected), cur = live || relays[0] || null;
  const [busy, setBusy] = useState(""), [note, setNote] = useState<Note>(null), [svg, setSvg] = useState("");
  const [files, setFiles] = useState<{ windows: string; unix: string } | null>(null);
  const qr = !live ? relays.find((r) => r.qr)?.qr || null : null;
  useEffect(() => { let on = true; if (qr) QRCode.toString(qr, { type: "svg", margin: 1, width: 240 }).then((x) => { if (on) setSvg(x); }, () => setSvg("")); return () => { on = false; }; }, [qr]);
  // While the sender is not linked, refresh every 4 s so the QR and the status appear by themselves.
  useEffect(() => { if (live || !relays.length) return; const t = window.setInterval(() => void reload(), 4000); return () => window.clearInterval(t); }, [live, relays.length, reload]);
  const save = (text: string, name: string) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/octet-stream" })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); };
  const unixLike = typeof navigator !== "undefined" && !/Windows/i.test(navigator.userAgent) && /Mac|Linux/i.test(navigator.userAgent);
  async function run(key: string, fn: () => Promise<string>) { if (busy) return; setBusy(key); setNote(null); try { setNote({ k: "ok", t: await fn() }); await reload(); } catch (e) { setNote({ k: "err", t: (e as Error).message }); } finally { setBusy(""); } }
  const install = (replaces?: string) => run("install", async () => {
    const j = await commCall<{ windows: string; unix: string }>({ action: "create-relay", name: "WA Relay", replaces }); setFiles(j);
    save(unixLike ? j.unix : j.windows, unixLike ? "setup-imds-wa-relay.sh" : "setup-imds-wa-relay.cmd");
    return replaces ? "Downloaded. Double-click it on the same PC: it stops the old bot, installs the new one and keeps the WhatsApp link. The old entry disappears once the new one reports in." : "Downloaded. Double-click it on the PC that stays on (Windows: More info → Run anyway).";
  });
  const relink = (id: string) => run("relink", async () => { if (live && !window.confirm("Log this WhatsApp out of the sender and show a new QR here? Use it to link another number or to fix a broken link.")) return "Nothing changed."; await commCall({ action: "relay-command", id, command: "relink" }); return "Sent to the PC. A new QR appears here within about 30 seconds."; });
  const remove = (id: string) => run("remove", async () => { if (!window.confirm("Remove this WhatsApp sender? The bot on the PC stops.")) return "Nothing changed."; await commCall({ action: "revoke-relay", id }); return "Removed."; });

  if (data?.provider?.mode === "cloud") return <div className="ob-sender"><span className="status status-green">Official WhatsApp Cloud API</span><span className="ob-hint">Free-text blasts need the WA Relay; the Cloud API only sends provider-approved templates.</span></div>;
  // The three checks a person can see: installer downloaded · bot running on a PC · WhatsApp linked.
  const seen = cur?.lastSeen || null, running = fresh(seen, live ? 12 : 2), linked = Boolean(live);
  const st = !cur ? "none" : linked && running ? "ok" : !seen ? "installer" : !running ? "offline" : qr ? "qr" : cur.state === "logged_out" ? "loggedout" : cur.state?.startsWith("error:") ? "error" : "connecting";
  const code = cur?.state?.startsWith("error:") ? cur.state.slice(6) : "";
  const head: Record<string, [string, string]> = {
    none: ["status-amber", "Not set up yet"], installer: ["status-amber", "Waiting for the PC to run the installer"], offline: ["status-red", "The sender PC is offline"],
    qr: ["status-amber", "Scan the QR with the WhatsApp phone"], loggedout: ["status-amber", "WhatsApp was logged out — a new QR is coming"], connecting: ["status-blue", "Bot running — connecting to WhatsApp…"],
    error: ["status-amber", code.startsWith("440") ? "This WhatsApp link is open in another relay window or PC" : code.startsWith("403") ? "WhatsApp refused this number" : `WhatsApp refused the connection (${code}) — retrying by itself`],
    ok: ["status-green", `Connected · ${live?.number || "your number"} · ${live?.sentToday ?? 0}/${live?.settings?.dailyCap || live?.dailyCap || "?"} today`],
  };
  return <div className="ob-sender" aria-label="WhatsApp sender">
    {cur?.outdated && admin && <div className="ob-update" role="alert"><b>Update the WhatsApp sender (about 1 minute)</b><span>The bot on the PC is an older version. Download and double-click the update on the same PC — the WhatsApp link is kept; after that it updates and restarts by itself.</span>
      <button type="button" className="ob-btn ob-btn-now" disabled={!!busy} onClick={() => void install(cur.id)}>{busy === "install" ? "Preparing…" : "Download the update"}</button></div>}
    <span className={"status " + head[st][0]} role="status">{head[st][1]}</span>
    {cur && <ul className="ob-checklist" aria-label="Sender checks">
      <li className="ok">✓ Installer downloaded <small>{new Date(cur.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</small></li>
      <li className={seen ? (running ? "ok" : "bad") : "wait"}>{seen ? (running ? "✓" : "✕") : "…"} Bot running on the PC {cur.host ? <small>{cur.host}{cur.platform ? " · " + cur.platform : ""}</small> : null}{cur.version ? <small>v{cur.version}</small> : null}{seen ? <small>last seen {new Date(seen).toLocaleTimeString("en-GB")}</small> : <small>not yet</small>}</li>
      <li className={linked ? "ok" : "wait"}>{linked ? "✓" : "…"} WhatsApp linked {live?.number ? <small>{live.number}</small> : null}</li>
    </ul>}
    {st === "none" && <ol className="ob-howto">
      <li><b>Download</b> the installer {admin ? <button type="button" className="btn btn-sm btn-primary" disabled={!!busy} onClick={() => void install()}>{busy === "install" ? "Preparing…" : "Set up WhatsApp sender"}</button> : <i>(an admin does this)</i>}</li>
      <li><b>Double-click</b> it on a PC that stays on (Windows: <i>More info → Run anyway</i>). It installs itself in about 2 minutes, starts with Windows and restarts by itself after a problem.</li>
      <li><b>Scan</b> the QR that appears here with a <b>dedicated</b> WhatsApp number: WhatsApp → Linked devices → Link a device.</li></ol>}
    {st === "installer" && <p className="ob-hint">Run the downloaded <code>setup-imds-wa-relay.cmd</code> on the PC (double-click; Windows: <i>More info → Run anyway</i>). This page updates by itself when the bot starts.</p>}
    {st === "offline" && <div className="ob-fix"><b>How to bring it back</b><ol className="ob-howto">
      <li>Make sure the PC is on, awake and online.</li>
      <li>Open the <b>IMDS WA Relay</b> window (it starts with Windows). If it is closed: press Win+R, type <code>%LOCALAPPDATA%\IMDS-WA-Relay\start-relay.cmd</code>, Enter.</li>
      <li>Still nothing after a minute? {admin ? <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void install(cur!.id)}>Repair / reinstall on this PC</button> : "Ask an admin to repair it."} (keeps the WhatsApp link).</li></ol></div>}
    {st === "error" && <div className="ob-fix"><b>What to do</b><ol className="ob-howto">
      {code.startsWith("440") ? <li>Close the other <b>IMDS WA Relay</b> window (or the bot on the other PC). Only one copy may use this WhatsApp link; this one takes over within a minute.</li>
        : code.startsWith("403") ? <li>Open WhatsApp on the sender phone: the number may be restricted for sending automatically. Wait, or link another number.</li>
        : <li>Nothing yet: the bot retries by itself with a growing pause (up to 1 minute) and starts the link from scratch after two failed tries.</li>}
      <li>Still stuck after 2 minutes? {admin ? <><button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void relink(cur!.id)}>Show a new QR</button> or <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void install(cur!.id)}>Repair / reinstall on this PC</button></> : "ask an admin to show a new QR."}</li></ol></div>}
    {(st === "qr" || st === "loggedout" || st === "connecting") && <div className="ob-qr-box">
      {qr && svg ? <div className="ob-qr" role="img" aria-label="WhatsApp pairing QR code" dangerouslySetInnerHTML={{ __html: svg }}/> : <div className="ob-qr ob-qr-wait" aria-hidden="true">QR…</div>}
      <ol className="ob-howto"><li>On the WhatsApp phone (dedicated number): <b>Settings → Linked devices → Link a device</b>.</li><li>Scan this QR. It refreshes by itself every 20 seconds.</li><li>This box turns green when linked.</li>
        {!qr && <li className="ob-hint">No QR after a minute? Press <b>Show a new QR</b> below. The bot window on the PC shows the reason if WhatsApp refuses.</li>}</ol></div>}
    {admin && cur && <div className="ob-row ob-sender-acts">
      {cur.connected && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void relink(cur.id)}>Link another number (new QR)</button>}
      {!cur.connected && running && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void relink(cur.id)}>Show a new QR</button>}
      <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void install(cur.id)}>Repair / reinstall on this PC</button>
      {files && <button type="button" className="btn btn-sm" onClick={() => save(files.unix, "setup-imds-wa-relay.sh")}>macOS / Linux file</button>}
      <button type="button" className="btn btn-sm ob-danger" disabled={!!busy} onClick={() => void remove(cur.id)}>Remove</button>
    </div>}
    {relays.length > 1 && <details><summary>{relays.length} senders</summary><ul className="ob-relays">{relays.map((r) => <li key={r.id}>
      <span>{r.name}{r.host ? " · " + r.host : ""} · {r.connected ? "connected " + r.number : r.lastSeen ? "last seen " + new Date(r.lastSeen).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : "never started"}{r.version ? " · v" + r.version : ""}</span>
      {admin && <button type="button" className="btn btn-sm ob-danger" onClick={() => void remove(r.id)}>Remove</button>}</li>)}</ul></details>}
    {live && <RelaySettingsBox relay={live} admin={admin} reload={reload}/>}
    <span className="ob-hint">Unofficial client: WhatsApp may limit numbers that send automatically. Use a dedicated number; the sender follows the Sender settings (daily limit, random pause, sending hours), and anyone who replies STOP is never messaged again.</span>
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
      <label className="ob-field">Max messages per day<input className="field" type="number" min={1} max={60} value={s.dailyCap} disabled={!admin} onChange={(e) => setS({ ...s, dailyCap: Math.min(60, e.target.valueAsNumber || 1) })}/><small className="ob-hint">At most 60 per day, one message at a time. Tests still go after the limit.</small></label>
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
