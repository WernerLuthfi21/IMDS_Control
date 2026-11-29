"use client";
// Step 1 of every Automate screen: who sends. E-mail = the Power Automate flow; WhatsApp = the free WA Relay bot on a
// PC (set up from here in three clicks). Both say plainly whether they are ready.
import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { commCall, NoteLine, type Note } from "./kit";

export type RelayRow = { id: string; name: string; createdAt: string; lastSeen: string | null; connected: boolean; number: string; sentToday: number; dailyCap: number; version: string; qr: string | null };
type Job = { campaign_id?: string; campaignId?: string; status: string };
export type CommCampaign = { id: string; name: string; purpose: string; channel: "email" | "whatsapp"; status: string; schedule: { kind: string; at?: string; rrule?: { byDay?: number[]; hour: number } }; audience: { contactIds: string[] } };
export type CommData = { role?: string; provider?: { mode?: string; relays?: RelayRow[] }; campaigns?: CommCampaign[]; jobs?: Job[]; tableMissing?: boolean; error?: string };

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
  async function create() {
    if (busy) return; setBusy(true); setNote(null);
    try { const j = await commCall<{ windows: string; unix: string }>({ action: "create-relay", name: "WA Relay" }); setFiles(j); save(unixLike ? j.unix : j.windows, unixLike ? "setup-imds-wa-relay.sh" : "setup-imds-wa-relay.cmd"); setWatch(true); setNote({ k: "ok", t: "Installer downloaded. Double-click it on the PC that stays on." }); await reload(); }
    catch (e) { setNote({ k: "err", t: (e as Error).message }); } finally { setBusy(false); }
  }
  async function remove(id: string) { if (!window.confirm("Remove this WhatsApp relay? It stops sending.")) return; try { await commCall({ action: "revoke-relay", id }); await reload(); } catch (e) { setNote({ k: "err", t: (e as Error).message }); } }
  if (data?.provider?.mode === "cloud") return <div className="ob-sender"><span className="status status-green">Official WhatsApp Cloud API</span><span className="ob-hint">Free-text blasts need the WA Relay; the Cloud API only sends provider-approved templates.</span></div>;
  return <div className="ob-sender" aria-label="WhatsApp sender">
    {live ? <span className="status status-green">Connected · {live.number || "your number"} · {live.sentToday}/{live.dailyCap || "?"} today</span>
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
    <span className="ob-hint">Unofficial client: WhatsApp may limit numbers that send automatically. Use a dedicated number; the relay sends only in working hours with a daily limit, and anyone who replies STOP is never messaged again.</span>
    <NoteLine note={note}/>
  </div>;
}
