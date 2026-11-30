"use client";
// After a send: what happened to each recipient, live (Waiting → Sending → Sent ✓ → Delivered ✓✓ → Read), with the
// plain reason when something did not go (not on WhatsApp, missing value, opted out…) and a one-tap fix: correct the
// number and resend. Before a send: the "Check before sending" box.
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleDashed, Clock3, Loader2, XCircle } from "lucide-react";
import type { Precheck } from "@/lib/outreach/precheck";
import { commCall } from "./kit";

export type DeliveryJob = { id: string; campaignId: string; name: string; address: string; status: string; reason?: string | null; at: string; attempts: number };
const DONE = new Set(["accepted", "sent", "delivered", "read", "failed", "skipped", "unknown", "cancelled"]);

export function statusOf(j: Pick<DeliveryJob, "status" | "reason">, channel: "email" | "whatsapp") {
  const r = String(j.reason || "");
  if (/NOT_ON_WHATSAPP|no WhatsApp/i.test(r)) return { tone: "bad", icon: "x", label: "Not on WhatsApp", hint: "This number has no WhatsApp. Correct it and resend." };
  switch (j.status) {
    case "queued": return { tone: "wait", icon: "clock", label: "Waiting for the sender", hint: r || "Picked up within a minute." };
    case "claimed": case "handed_off": return { tone: "wait", icon: "spin", label: "Sending…", hint: "" };
    case "accepted": case "sent": return { tone: "ok", icon: "ok", label: channel === "email" ? "Handed to Power Automate ✓" : "Sent ✓", hint: channel === "email" ? "Accepted by the flow; Outlook sends it." : "" };
    case "delivered": return { tone: "ok", icon: "ok", label: "Delivered ✓✓", hint: "" };
    case "read": return { tone: "ok", icon: "ok", label: "Read ✓✓", hint: "" };
    case "unknown": return { tone: "warn", icon: "warn", label: "Unclear", hint: "The sender lost contact while sending. Check the chat in WhatsApp before resending." };
    case "cancelled": return { tone: "muted", icon: "dash", label: "Cancelled", hint: r };
    case "skipped": return { tone: "bad", icon: "x", label: "Not sent", hint: r };
    default: return { tone: "bad", icon: "x", label: "Failed", hint: r.replace(/^[A-Z_]+:\s*/, "") };
  }
}
const ICON = { ok: CheckCircle2, x: XCircle, warn: AlertTriangle, clock: Clock3, spin: Loader2, dash: CircleDashed } as const;

/** Live status of one or more sends. Polls every 4 s until every message has an outcome (or 10 minutes pass). */
export function Delivery({ ids, channel, skipped = [], onResend, title = "Delivery" }: { ids: string[]; channel: "email" | "whatsapp"; skipped?: { name: string; reason: string }[];
  onResend?: (name: string, address: string) => Promise<void>; title?: string }) {
  const [jobs, setJobs] = useState<DeliveryJob[] | null>(null), [err, setErr] = useState(""), [fix, setFix] = useState<Record<string, string>>({}), [busy, setBusy] = useState("");
  const key = ids.join(",");
  const load = useCallback(async () => {
    try { const j = await commCall<{ jobs: DeliveryJob[] }>({ action: "send-status", ids: key.split(",") }); setJobs(j.jobs); setErr(""); return j.jobs; }
    catch (e) { setErr((e as Error).message); return null; }
  }, [key]);
  useEffect(() => {
    let alive = true, n = 0, t: number | undefined;
    const tick = async () => { const j = await load(); n++; if (alive && n < 150 && (!j || j.some((x) => !DONE.has(x.status)))) t = window.setTimeout(tick, 4000); else if (alive && j?.length && j.every((x) => ["accepted", "sent", "delivered", "read"].includes(x.status))) { try { navigator.vibrate?.(80); } catch { /* not supported */ } } };
    void tick();
    return () => { alive = false; if (t) window.clearTimeout(t); };
  }, [load]);
  const list = jobs || [], ok = list.filter((j) => ["accepted", "sent", "delivered", "read"].includes(j.status)).length, waiting = list.filter((j) => !DONE.has(j.status)).length;
  const bad = list.length - ok - waiting + skipped.length;
  return <section className="ob-delivery" aria-label={title} aria-live="polite">
    <header>
      <b className={"ob-del-sum " + (waiting ? "wait" : bad ? "warn" : "ok")}>{!jobs ? "Checking…" : waiting ? `Sending… ${ok} of ${list.length + skipped.length} sent` : bad ? `${ok} sent · ${bad} not sent` : `✓ All ${ok} sent`}</b>
      <button type="button" className="btn btn-sm" onClick={() => void load()}>Refresh</button>
    </header>
    {err && <p className="ob-note ob-note-err">{err}</p>}
    <ul>
      {list.map((j) => { const s = statusOf(j, channel), I = ICON[s.icon as keyof typeof ICON], canFix = onResend && s.tone === "bad"; return <li key={j.id} className={"ob-del-" + s.tone}>
        <I size={16} aria-hidden="true" className={s.icon === "spin" ? "ob-spin" : undefined}/>
        <span className="ob-del-who"><b>{j.name}</b><small>{j.address}</small></span>
        <span className="ob-del-st"><b>{s.label}</b>{s.hint && <small>{s.hint}</small>}<small>{new Date(j.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</small></span>
        {canFix && <span className="ob-del-fix"><input className="field" aria-label={"Correct " + (channel === "email" ? "e-mail" : "number") + " for " + j.name} placeholder={channel === "email" ? "correct e-mail" : "correct number, e.g. 0812…"} value={fix[j.id] ?? ""} onChange={(e) => setFix({ ...fix, [j.id]: e.target.value })}/>
          <button type="button" className="ob-btn ob-btn-now ob-sm" disabled={!fix[j.id]?.trim() || !!busy} onClick={() => { setBusy(j.id); void onResend!(j.name, fix[j.id].trim()).finally(() => setBusy("")); }}>{busy === j.id ? "Sending…" : "Resend"}</button></span>}
      </li>; })}
      {skipped.map((s, i) => <li key={"s" + i} className="ob-del-bad"><XCircle size={16} aria-hidden="true"/><span className="ob-del-who"><b>{s.name}</b></span><span className="ob-del-st"><b>Not sent</b><small>{s.reason}</small></span></li>)}
      {jobs && !list.length && !skipped.length && <li className="ob-hint">No message was queued.</li>}
    </ul>
  </section>;
}

/** "Check before sending": errors block (with one-tap fixes), warnings inform, missing values get a choice. */
export function PrecheckBox({ result, onFix, blankMissing, setBlankMissing }: { result: Precheck; onFix: (f: { from: string; to: string }) => void; blankMissing: boolean; setBlankMissing: (v: boolean) => void }) {
  return <div className={"ob-check " + (result.blocking ? "bad" : result.issues.some((x) => x.level === "warn") ? "warn" : "ok")} role="group" aria-label="Check before sending">
    <b>Check before sending</b>
    <ul>{result.issues.map((x, i) => <li key={i} className={"ob-check-" + x.level}>
      <span aria-hidden="true">{x.level === "error" ? "✕" : x.level === "warn" ? "!" : "✓"}</span><span>{x.text}</span>
      {x.fix && <button type="button" className="btn btn-sm" onClick={() => onFix(x.fix!)}>Fix: use {x.fix.to}</button>}</li>)}</ul>
    {result.missing.length > 0 && <div className="ob-seg ob-seg-wrap" role="radiogroup" aria-label="Recipients without a value">
      <button type="button" role="radio" aria-checked={!blankMissing} className={!blankMissing ? "on" : ""} onClick={() => setBlankMissing(false)}>Skip those recipients (safe)</button>
      <button type="button" role="radio" aria-checked={blankMissing} className={blankMissing ? "on" : ""} onClick={() => setBlankMissing(true)}>Send with the field left blank</button>
    </div>}
  </div>;
}
