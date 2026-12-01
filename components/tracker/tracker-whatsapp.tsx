"use client";

import { Delivery } from "@/components/outreach/delivery";
import { confirmAction } from "@/components/ui/confirm-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { findEntry, type Directory } from "@/lib/followup/directory";
import { TEAM } from "@/lib/followup/render";
import { WA, type WaRecipient } from "@/lib/followup/whatsapp-core";
import { commCall, DropZone, NoteLine, SendBar, uploadFiles, type Note, type When } from "@/components/outreach/kit";
import { dateLabel, isSupplierAction, type TrackerModel, type TrackerPart } from "@/lib/tracker/shared-master";

type Where = "web" | "app" | "link";
type Last = Record<string, { at: string; status: string; sentAt?: string }>;
type Group = { name: string; code: string; parts: TrackerPart[]; all: WaRecipient[]; to: WaRecipient[]; models: string[]; last?: Last[string]; days: number | null; recent: boolean };
type Step = { g: Group; r: WaRecipient; msg: string; state: "todo" | "opened" | "sent" | "skipped" };
const KEY = "imds-wa-blast";
type Saved = { scope?: string; who?: "first" | "all"; fb?: boolean; gap?: string; tpl?: string; my?: { id: string; name: string; body: string }[]; where?: Where; list?: boolean; sender?: string; comLink?: string };
function readSaved(): Saved { try { return JSON.parse(localStorage.getItem(KEY) || "{}") as Saved; } catch { return {}; } }

/**
 * Follow-up › WhatsApp blast, native (legacy initWaPanel, same storage key and the same shared helpers in
 * private/whatsapp-core.js). Free: each message opens in WhatsApp with the text filled in and a person presses Send.
 * The log records "chat opened", "sent by hand" or "skipped" — never "delivered".
 */
/** `auto`: Follow-up → WhatsApp → Automate. Same selection and per-supplier messages; the WA Relay bot sends them
 *  (via /api/comm quick-send, the text of each supplier travels as its own {msg}) instead of you opening every chat. */
export function TrackerWhatsApp({ parts, models, dir, auto = false, relayReady = false, onSent, team = TEAM }: { parts: TrackerPart[]; models: TrackerModel[]; dir: Directory | null; fixture?: boolean; auto?: boolean; relayReady?: boolean; onSent?: () => void; team?: Record<string, string> }) {
  const [saved] = useState(readSaved);
  const [kind, setKind] = useState<"supplier" | "community">("supplier");
  const [scope, setScope] = useState(saved.scope || "open");
  const [modelSel, setModelSel] = useState<string[]>([]);
  const [who, setWho] = useState<"first" | "all">(saved.who || "first");
  const [fb, setFb] = useState(saved.fb !== false);
  const [gap, setGap] = useState(saved.gap ?? "3");
  const [my, setMy] = useState(saved.my || []);
  const [tpl, setTpl] = useState(saved.tpl || "id-followup");
  const [text, setText] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [where, setWhere] = useState<Where>(saved.where || "web");
  const [list, setList] = useState(saved.list !== false);
  const senders = Object.keys(team);
  const [sender, setSender] = useState(saved.sender && team[saved.sender] ? saved.sender : senders[0]);
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState("");
  const [q, setQ] = useState("");
  const [ok, setOk] = useState(false);
  const [last, setLast] = useState<Last>({});
  const [run, setRun] = useState<{ q: Step[]; i: number } | null>(null);
  const [notice, setNotice] = useState("");
  const [com, setCom] = useState({ scope: "open", names: false, link: saved.comLink || "", body: null as string | null });
  const runBox = useRef<HTMLDivElement>(null);
  const [files, setFiles] = useState<File[]>([]), [busy, setBusy] = useState(""), [autoNote, setAutoNote] = useState<Note>(null);
  const [myWa, setMyWa] = useState(() => { try { return localStorage.getItem("imds-outreach-my-wa") || ""; } catch { return ""; } });
  useEffect(() => { try { localStorage.setItem("imds-outreach-my-wa", myWa); } catch { /* private mode */ } }, [myWa]);

  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify({ scope, who, fb, gap, tpl, my, where, list, sender, comLink: com.link })); } catch { /* storage unavailable */ }
  }, [scope, who, fb, gap, tpl, my, where, list, sender, com.link]);
  useEffect(() => {
    fetch("/api/imds-master/followups/whatsapp", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j?.last) setLast(j.last); }).catch(() => { /* list still works */ });
  }, []);

  const templates = [...WA.TEMPLATES, ...my];
  const body = text ?? (templates.find((t) => t.id === tpl) || WA.TEMPLATES[0]).body;
  const label = (k: string) => models.find((m) => m.key === k)?.label || k;
  const deadline = (ps: TrackerPart[]) => {
    let best: Date | null = null;
    for (const p of ps) { const d = p.targetDate || models.find((m) => m.key === p.model)?.deadline || null; if (d && (!best || d < best)) best = d; }
    return best ? dateLabel(best) : "the agreed date";
  };
  const tidy = (t: string) => t.replace(/[ \t]+([,.])/g, "$1").replace(/ {2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();

  const groups = useMemo<Group[]>(() => {
    const visible = new Set(models.filter((m) => m.visible).map((m) => m.key));
    const ps = parts.filter((p) => visible.has(p.model) && (scope === "pastdue" ? (isSupplierAction(p.status) || p.status === "process") && p.pastDue : isSupplierAction(p.status) || (scope === "notdone" && p.status === "process")) && (!modelSel.length || modelSel.includes(p.model)));
    const by = new Map<string, TrackerPart[]>();
    for (const p of ps) by.set(p.company, [...(by.get(p.company) || []), p]);
    const out: Group[] = [];
    by.forEach((lst, name) => {
      lst.sort((a, b) => (a.targetDate?.getTime() ?? Infinity) - (b.targetDate?.getTime() ?? Infinity) || a.partNo.localeCompare(b.partNo));
      const hit = dir ? findEntry(dir, name, lst[0].vendorCode) : null, entry = hit ? dir!.entries?.[hit.key] : null;
      const all = WA.recipients(entry, { fallbackMid: fb }), to = WA.pick(all, who), l = last[name];
      const days = l ? WA.daysSince(l.sentAt || l.at) : null;
      out.push({ name, code: lst[0].vendorCode, parts: lst, all, to, models: [...new Set(lst.map((p) => label(p.model)))], last: l, days, recent: days != null && Number(gap) > 0 && days < Number(gap) });
    });
    return out.sort((a, b) => Number(!!b.to.length) - Number(!!a.to.length) || b.parts.length - a.parts.length || a.name.localeCompare(b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parts, models, scope, modelSel, dir, fb, who, last, gap]);

  const isSel = (g: Group) => sel[g.name] ?? (g.to.length > 0 && !g.recent);
  const ctx = (g: Group, r: WaRecipient | null) => {
    const now = new Date();
    return { name: r?.name || "", supplier: g.name, code: g.code || "-", count: g.parts.length, deadline: deadline(g.parts), models: g.models.join(", "), sender, greeting: WA.greeting(now), greeting_en: WA.greetingEn(now),
      partlist: list ? WA.partList(g.parts.map((p) => ({ partNo: p.partNo, partName: p.partName, model: label(p.model), targetDate: p.targetDate, status: p.status, pastDue: p.pastDue })), 25, dateLabel) : "(lihat e-mail kami / see our e-mail)" };
  };
  const msg = (g: Group, r: WaRecipient | null) => edits[g.name + "|" + (r?.phone || "")] ?? tidy(WA.fill(body, ctx(g, r)));
  const shown = groups.filter((g) => !q.trim() || (g.name + " " + g.code).toLowerCase().includes(q.trim().toLowerCase()));
  const cur = groups.find((g) => g.name === open) || shown.find((g) => g.to.length) || shown[0];
  const ready = groups.filter((g) => g.to.length), picked = ready.filter(isSel), count = picked.reduce((n, g) => n + g.to.length, 0);

  async function log(g: Group, r: WaRecipient, status: "WA_OPENED" | "WA_SENT" | "WA_SKIPPED", text: string) {
    try {
      const res = await fetch("/api/imds-master/followups/whatsapp", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status, supplierName: g.name, supplierCode: g.code, recipient: (r.name ? r.name + " · " : "") + WA.mask(r.phone), partCount: g.parts.length, message: text }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "HTTP " + res.status);
      setLast((l) => ({ ...l, [g.name]: { at: j.at, status, sentAt: status === "WA_SENT" ? j.at : l[g.name]?.sentAt } }));
    } catch (e) { setNotice("Saved in this browser only — the shared WhatsApp log could not be written: " + (e instanceof Error ? e.message : String(e))); }
  }
  function openChat(phone: string, text: string) {
    const url = WA.link(phone, text, where);
    if (where === "app") { const a = document.createElement("a"); a.href = url; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove(); return true; }
    const w = window.open(url, "imds-whatsapp");
    if (!w) { setNotice("The browser blocked the WhatsApp tab. Allow pop-ups for this site, or use Copy."); return false; }
    return true;
  }
  function act(a: "open" | "sent" | "skip" | "prev" | "stop" | "close" | "copy") {
    if (!run) return;
    const step = run.q[run.i];
    if (a === "close" || a === "stop") { setRun(null); return; }
    if (a === "prev") { setRun({ ...run, i: Math.max(0, run.i - 1) }); return; }
    if (!step) return;
    if (a === "copy") { void navigator.clipboard?.writeText(step.msg).then(() => setNotice("Copied."), () => setNotice("Clipboard unavailable.")); return; }
    const q2 = run.q.slice();
    if (a === "open") { if (openChat(step.r.phone, step.msg)) { if (step.state !== "opened") void log(step.g, step.r, "WA_OPENED", step.msg); q2[run.i] = { ...step, state: "opened" }; setRun({ ...run, q: q2 }); } return; }
    q2[run.i] = { ...step, state: a === "sent" ? "sent" : "skipped" };
    void log(step.g, step.r, a === "sent" ? "WA_SENT" : "WA_SKIPPED", a === "sent" ? step.msg : "");
    if (a === "sent") setSel((s) => ({ ...s, [step.g.name]: false }));
    setRun({ q: q2, i: run.i + 1 });
  }
  const stepKey = run ? run.i + ":" + (run.q[run.i]?.state || "done") : "";
  useEffect(() => { runBox.current?.querySelector<HTMLButtonElement>("[data-focus]")?.focus(); }, [stepKey]);

  const comParts = parts.filter((p) => models.find((m) => m.key === p.model)?.visible !== false && (isSupplierAction(p.status) || (com.scope === "notdone" && p.status === "process")));
  const comBy = new Map<string, number>(); comParts.forEach((p) => comBy.set(p.company, (comBy.get(p.company) || 0) + 1));
  const comBody = com.body ?? WA.COMMUNITY + (com.names ? "\n\nSupplier yang masih outstanding:\n{supplierlist}" : "");
  const comText = tidy(WA.fill(comBody, {
    parts: comParts.length, suppliers: comBy.size, sender, greeting: WA.greeting(), greeting_en: WA.greetingEn(),
    deadlines: [...new Set(comParts.map((p) => p.model))].map((k) => { const m = models.find((x) => x.key === k); return "- " + label(k).replace(/\b(\d)\d(\d[A-Za-z]*)\b/g, "$1*$2") + ": batas " + (m?.deadline ? dateLabel(m.deadline) : "sesuai e-mail"); }).join("\n"),
    supplierlist: com.names ? [...comBy.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([n, c], i) => `${i + 1}. ${n} — ${c} part`).join("\n") : "",
  }));

  const step = run?.q[run.i];
  const done = run ? run.q.filter((s) => s.state === "sent").length : 0, skipped = run ? run.q.filter((s) => s.state === "skipped").length : 0;
  // A {field} still in a rendered message = the template names a field this supplier has no value for (or a typo).
  const leftover = [...new Set(picked.flatMap((g) => g.to.flatMap((r) => msg(g, r).match(/\{[^{}\s]{1,40}\}/g) || [])))];
  const [sentIds, setSentIds] = useState<string[]>([]);
  async function blast(mode: "test" | "now" | "schedule", when?: When) {
    const recipients = picked.flatMap((g) => g.to.map((r) => ({ name: r.name || g.name, address: r.phone, values: { msg: msg(g, r), supplier: g.name } })));
    if (!recipients.length || busy) return;
    if (mode !== "test") {
      const g0 = picked.find((g) => g.to.length);
      const ok = await confirmAction({ title: mode === "now" ? `Send ${recipients.length} WhatsApp message${recipients.length === 1 ? "" : "s"} now?` : `Schedule ${recipients.length} WhatsApp message${recipients.length === 1 ? "" : "s"}?`,
        body: `From the linked WhatsApp via the WA Relay, one by one with a random pause. Each supplier gets only its own parts.${files.length ? ` ${files.length} file(s) attached.` : ""} First message (to ${g0?.name || "—"}):`,
        preview: g0 ? msg(g0, g0.to[0]) : "", items: recipients.slice(0, 6).map((r) => r.name + " · +" + r.address).concat(recipients.length > 6 ? [`…and ${recipients.length - 6} more`] : []),
        confirmLabel: mode === "now" ? `Send ${recipients.length} now` : "Schedule" });
      if (!ok) return;
    }
    setBusy(mode); setAutoNote(null);
    try {
      const up = files.length ? await uploadFiles(files) : [];
      const j = await commCall<{ campaignId?: string; queued?: number; note?: string; skipped?: { name: string; reason: string }[]; recipients?: number }>({ action: "quick-send", scope: "tracker", channel: "whatsapp", mode, name: "Tracker WhatsApp blast", body: "{msg}", recipients, files: up, testTo: myWa, schedule: when, urgent: mode === "now" });
      if (mode !== "schedule" && j.campaignId) setSentIds((l) => [...l, j.campaignId!].slice(-5));
      setAutoNote({ k: "ok", t: mode === "schedule" ? `Scheduled for ${j.recipients} recipient(s).` : (mode === "test" ? "Test: " : "") + (j.note || `${j.queued} queued.`) + (j.skipped?.length ? ` Skipped ${j.skipped.length}: ${j.skipped.slice(0, 3).map((x) => x.name + " (" + x.reason + ")").join("; ")}` : "") });
      if (mode !== "test") { setSel((s) => ({ ...s, ...Object.fromEntries(picked.map((g) => [g.name, false])) })); setFiles([]); onSent?.(); }
    } catch (e) { setAutoNote({ k: "err", t: (e as Error).message }); } finally { setBusy(""); }
  }
  return <section className="trk-panel trk-wa" aria-label={auto ? "WhatsApp automate" : "WhatsApp blast"}>
    <div className="trk-wa-top">
      <p className="trk-muted">{auto ? <>Automatic: the <b>WA Relay</b> on your PC sends every selected supplier its own message (and the files), one by one with a random pause and the daily limit of the Sender settings. “Blast now” goes right away, even outside the sending hours. Anyone who replies STOP is never messaged again.</> : <>Free: each message opens in WhatsApp with the text filled in, and you press <b>Send</b> there. No paid API, no robot on your number. A supplier only ever sees its own parts.</>}</p>
      <div className="trk-chips" role="radiogroup" aria-label="WhatsApp message type">
        <button type="button" role="radio" className="trk-chip" aria-checked={kind === "supplier"} onClick={() => setKind("supplier")}>Per supplier</button>
        <button type="button" role="radio" className="trk-chip" aria-checked={kind === "community"} onClick={() => setKind("community")}>Community message</button>
      </div>
    </div>
    {kind === "supplier" ? <>
      <div className="trk-compose-grid">
        <div className="trk-compose-set">
          <label>Parts to include<select value={scope} onChange={(e) => setScope(e.target.value)}><option value="open">Not submitted yet or rejected</option><option value="notdone">Everything not accepted yet (includes working)</option><option value="pastdue">Past due only</option></select></label>
          <div className="trk-chips" role="group" aria-label="Models">
            <button type="button" className="trk-chip" aria-pressed={!modelSel.length} onClick={() => setModelSel([])}>All models</button>
            {models.filter((m) => m.visible).map((m) => <button type="button" key={m.key} className="trk-chip" aria-pressed={modelSel.includes(m.key)} onClick={() => setModelSel((s) => (s.includes(m.key) ? s.filter((x) => x !== m.key) : [...s, m.key]))}>{m.label}</button>)}
          </div>
          <label>Recipients per supplier<select value={who} onChange={(e) => setWho(e.target.value as "first" | "all")}><option value="first">First IMDS PIC with a mobile number</option><option value="all">Every IMDS PIC with a mobile number</option></select></label>
          <label className="trk-check"><input type="checkbox" checked={fb} onChange={(e) => setFb(e.target.checked)} /> No PIC number → marketing staff / supervisor</label>
          <label>Skip suppliers messaged on WhatsApp in the last<select value={gap} onChange={(e) => { setGap(e.target.value); setSel({}); }}><option value="0">— do not skip —</option><option value="1">1 day</option><option value="3">3 days</option><option value="7">7 days</option></select></label>
          <label>Template<select value={tpl} onChange={(e) => { setTpl(e.target.value); setText(null); }}>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label>Sender name in the message<select value={sender} onChange={(e) => setSender(e.target.value)}>{senders.map((n) => <option key={n}>{n}</option>)}</select></label>
          <label>Text<textarea rows={9} value={body} onChange={(e) => setText(e.target.value)} aria-describedby="trk-wa-ph" /></label>
          <p id="trk-wa-ph" className="trk-muted trk-mono">Placeholders: {"{name} {supplier} {count} {partlist} {deadline} {models} {sender} {greeting}"}</p>
          <div className="trk-row">
            <button type="button" className="btn" onClick={() => { const name = window.prompt("Name for this template", "My WhatsApp template"); if (!name) return; const id = "my-" + Date.now().toString(36); setMy((m) => [...m, { id, name: name.slice(0, 60), body: body.slice(0, 3000) }]); setTpl(id); setText(null); }}>Save as my template</button>
            <button type="button" className="btn" onClick={() => setText(null)}>Reset text</button>
            <label className="trk-check"><input type="checkbox" checked={list} onChange={(e) => setList(e.target.checked)} /> List part numbers</label>
          </div>
          {auto ? <>
            <DropZone files={files} onChange={setFiles} max={3} maxMb={16} hint="Sent with every message · PDF, PNG, JPG, XLSX · up to 3 files"/>
            <label>Your WhatsApp number (for “Send test to me”)<input inputMode="tel" value={myWa} onChange={(e) => setMyWa(e.target.value)} placeholder="0812…"/></label>
          </> : <>
          <div className="trk-chips" role="radiogroup" aria-label="Open in">
            {([["web", "WhatsApp Web"], ["app", "WhatsApp app"], ["link", "wa.me link (phone)"]] as const).map(([w, l]) => <button type="button" role="radio" key={w} className="trk-chip" aria-checked={where === w} onClick={() => setWhere(w)}>{l}</button>)}
          </div>
          <p className="trk-muted">{where === "web" ? "Opens web.whatsapp.com in one tab that is reused for every message. Sign in there once with the QR code." : where === "app" ? "Opens the WhatsApp app on this computer (WhatsApp Desktop must be installed)." : "Opens wa.me — works on a phone or when WhatsApp Web is blocked."}</p>
          </>}
        </div>
        <div className="trk-compose-preview">
          <div className="trk-row"><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter suppliers…" aria-label="Filter suppliers" />
            <span className="trk-muted" role="status">{groups.length} supplier(s) · {ready.length} with a number{groups.length - ready.length ? ` · ${groups.length - ready.length} without` : ""}{groups.some((g) => g.recent && g.to.length) ? ` · ${groups.filter((g) => g.recent && g.to.length).length} messaged recently (not selected)` : ""}</span></div>
          <div className="trk-table-wrap trk-wa-table"><table className="trk-table" aria-label="WhatsApp recipients"><thead><tr>
            <th scope="col"><input type="checkbox" aria-label="Select all ready" checked={ready.length > 0 && picked.length === ready.length} onChange={(e) => setSel(Object.fromEntries(ready.map((g) => [g.name, e.target.checked])))} /></th>
            <th scope="col">Supplier</th><th scope="col">Parts</th><th scope="col">WhatsApp to</th><th scope="col">Last WhatsApp</th></tr></thead>
            <tbody>{shown.map((g) => <tr key={g.name} className={cur?.name === g.name ? "trk-picked" : undefined}>
              <td><input type="checkbox" aria-label={"Include " + g.name} disabled={!g.to.length} checked={isSel(g)} onChange={(e) => setSel((s) => ({ ...s, [g.name]: e.target.checked }))} /></td>
              <th scope="row"><button type="button" className="trk-link" aria-pressed={cur?.name === g.name} onClick={() => setOpen(g.name)}>{g.name}</button><small className="trk-muted">{g.code}{g.models.length ? " · " + g.models.join(", ") : ""}</small></th>
              <td>{g.parts.length}</td>
              <td>{g.to.length ? g.to.map((r) => <span key={r.phone} className="trk-wa-to">{r.name || r.role} <span className="trk-mono">{WA.pretty(r.phone)}</span>{r.group === "mid" && <span className="trk-pill-warn">fallback</span>}{!r.mobile && <span className="trk-pill-warn">landline?</span>}</span>) : <span className="trk-bad">No WhatsApp number — add it in Directory</span>}</td>
              <td>{g.last ? (g.last.sentAt ? "Sent " : g.last.status === "WA_SKIPPED" ? "Skipped " : "Opened ") + (g.days === 0 ? "today" : g.days === 1 ? "yesterday" : g.days + " days ago") : "—"}{g.recent && <span className="trk-pill-warn">recent</span>}</td>
            </tr>)}</tbody></table></div>
          {cur && <div className="trk-wa-prev"><h3>{cur.name} <span className="trk-muted">{cur.parts.length} part(s) · {cur.to.length ? cur.to.length + " recipient(s)" : "no WhatsApp number"}</span></h3>
            {(cur.to.length ? cur.to : [null]).map((r) => { const k = cur.name + "|" + (r?.phone || ""), m = msg(cur, r); return <div key={k} className="trk-wa-msg">
              <div className="trk-row"><span>{r ? `${r.name ? r.name + " · " : ""}${r.role} ` : "Preview without a recipient"}{r && <span className="trk-mono">{WA.pretty(r.phone)}</span>}</span><span className="trk-muted">{m.length} chars{m.length > WA.MAX_TEXT ? " · too long, will be cut" : ""}</span></div>
              <textarea className="trk-wa-bubble" rows={8} value={m} aria-label={"Message to " + (r?.name || r?.role || cur.name)} onChange={(e) => setEdits((x) => ({ ...x, [k]: e.target.value }))} />
              {edits[k] != null && <button type="button" className="trk-link" onClick={() => setEdits((x) => { const n = { ...x }; delete n[k]; return n; })}>Undo edit</button>}
            </div>; })}</div>}
        </div>
      </div>
      {auto ? <div className="trk-wa-dock ob-dock">
        <span><b>{count ? `${count} WhatsApp message${count === 1 ? "" : "s"} to ${picked.length} supplier${picked.length === 1 ? "" : "s"}` : "Select suppliers"}</b><small className="trk-muted">{relayReady ? " Sent by the WA Relay right away, one by one with a random pause." : " Connect the WhatsApp sender above first."}</small></span>
        {leftover.length > 0 && <p className="ob-note ob-note-err" role="alert">Still in the message: {leftover.slice(0, 4).join(", ")} — this field has no value or is misspelled. Fix the text before sending.</p>}
        <SendBar busy={busy} disabled={!relayReady || !count || leftover.length > 0} count={count} onTest={() => void blast("test")} onNow={() => void blast("now")} onSchedule={(w) => void blast("schedule", w)} allowRecurring={false}/>
        <NoteLine note={autoNote}/>
        {sentIds.length > 0 && <Delivery key={sentIds.join()} ids={sentIds} channel="whatsapp" title="Delivery of this blast"/>}
      </div> : <div className="trk-wa-dock">
        <label className="trk-check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> These are work contacts who expect IMDS messages, and the text holds nothing confidential.</label>
        <span><b>{count ? `${count} WhatsApp message${count === 1 ? "" : "s"} to ${picked.length} supplier${picked.length === 1 ? "" : "s"}` : "Select suppliers"}</b></span>
        {leftover.length > 0 && <p className="ob-note ob-note-err" role="alert">Still in the message: {leftover.slice(0, 4).join(", ")} — this field has no value or is misspelled.</p>}
        <button type="button" className="btn btn-primary" disabled={!count || !ok || !!run || leftover.length > 0} onClick={() => setRun({ i: 0, q: picked.flatMap((g) => g.to.map((r) => ({ g, r, msg: msg(g, r), state: "todo" as const }))) })}>{count ? "Start · " + count : "Start"}</button>
      </div>}
      {run && <div ref={runBox} className="trk-wa-run" role="region" aria-label="WhatsApp blast in progress" onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).tagName === "TEXTAREA") return;
        const m = { o: "open", s: "sent", k: "skip" } as const, a = m[e.key.toLowerCase() as keyof typeof m];
        if (a) { e.preventDefault(); act(a); }
      }}>
        <div className="trk-progress-line"><progress max={run.q.length} value={done + skipped} aria-label="Progress" /><span className="trk-muted">{done} sent · {skipped} skipped · {run.q.length - done - skipped} to go</span></div>
        {step ? <>
          <h3>{run.i + 1} / {run.q.length} · {step.g.name} <span className="trk-muted">{step.r.name ? step.r.name + " · " : ""}{step.r.role} · <span className="trk-mono">{WA.pretty(step.r.phone)}</span></span></h3>
          <div className="trk-wa-bubble">{step.msg}</div>
          <div className="trk-row">
            <button type="button" className="btn btn-primary" data-focus={step.state !== "opened" || undefined} onClick={() => act("open")}><kbd>O</kbd> {step.state === "opened" ? "Open again" : "Open in WhatsApp"}</button>
            <button type="button" className="btn" data-focus={step.state === "opened" || undefined} onClick={() => act("sent")}><kbd>S</kbd> I pressed Send → next</button>
            <button type="button" className="btn" onClick={() => act("skip")}><kbd>K</kbd> Skip</button>
            <button type="button" className="btn" onClick={() => act("copy")}>Copy text</button>
            <button type="button" className="btn" disabled={!run.i} onClick={() => act("prev")}>← Back</button>
            <button type="button" className="btn" onClick={() => act("stop")}>Stop</button>
          </div>
        </> : <>
          <h3>Finished <span className="trk-muted">{done} confirmed as sent, {skipped} skipped. WhatsApp shows the ticks; the Tracker only records what you confirmed.</span></h3>
          <button type="button" className="btn btn-primary" data-focus onClick={() => act("close")}>Done</button>
        </>}
      </div>}
    </> : <div className="trk-compose-grid">
      <div className="trk-compose-set">
        <label>Parts to count<select value={com.scope} onChange={(e) => setCom((c) => ({ ...c, scope: e.target.value }))}><option value="open">Not submitted yet or rejected</option><option value="notdone">Everything not accepted yet</option></select></label>
        <label className="trk-check"><input type="checkbox" checked={com.names} onChange={(e) => setCom((c) => ({ ...c, names: e.target.checked, body: null }))} /> Name the suppliers and their part counts</label>
        <p className={com.names ? "trk-bad" : "trk-muted"}>{com.names ? "Every member of the group sees every supplier’s name and count. Use only in a group of TMMIN people." : "Off: everyone in the group sees only totals."}</p>
        <label>Community or group invite link (optional)<input type="url" value={com.link} placeholder="https://chat.whatsapp.com/…" onChange={(e) => setCom((c) => ({ ...c, link: e.target.value.trim() }))} /></label>
        <label>Text<textarea rows={8} value={comBody} onChange={(e) => setCom((c) => ({ ...c, body: e.target.value }))} /></label>
        <button type="button" className="btn" onClick={() => setCom((c) => ({ ...c, body: null }))}>Reset text</button>
      </div>
      <div className="trk-compose-preview">
        <h3>Preview</h3><div className="trk-wa-bubble" aria-label="Community message preview">{comText}</div>
        <div className="trk-row">
          <button type="button" className="btn btn-primary" onClick={() => void navigator.clipboard?.writeText(comText).then(() => setNotice("Copied. Paste it in the community chat and press Send."), () => setNotice("Clipboard unavailable — select the preview text and copy it."))}>Copy message</button>
          <button type="button" className="btn" onClick={() => void navigator.clipboard?.writeText(comText).then(() => { const w = window.open(/^https:\/\/chat\.whatsapp\.com\//i.test(com.link) ? com.link : "https://wa.me/?text=" + encodeURIComponent(WA.clip(comText)), "imds-whatsapp"); setNotice(w ? "Copied. Paste it in the community chat and press Send." : "The browser blocked the WhatsApp tab. Allow pop-ups for this site."); }, () => setNotice("Clipboard unavailable."))}>Copy and open WhatsApp</button>
        </div>
        <p className="trk-muted">WhatsApp does not let a link fill in text for a group, so the message is copied first.</p>
      </div>
    </div>}
    {notice && <p className="trk-note trk-note-info" role="status">{notice}</p>}
  </section>;
}
