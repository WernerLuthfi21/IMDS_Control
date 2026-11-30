"use client";
// Follow-up & Campaigns: ONE system for Tracker, Judgement and Custom.
//   Scope:    Tracker · Judgement · Custom (yellow, free sending not tied to IMDS)
//   Section:  Who needs follow-up · Email · WhatsApp · Templates (Custom has no "who")
//   Mode:     Manual (blue, you press Send) · Automate (green, the app sends: test → blast → schedule)
// Same layout everywhere; only the defaults (templates, recipients, attachments) change per scope.
import { InstallHint } from "./install-hint";
import { useEffect, useState, type ReactNode } from "react";
import { Bot, ClipboardList, FileText, Hand, Mail, MessageCircle, Sparkles, Users } from "lucide-react";
import type { Scope } from "@/lib/outreach/templates";

export type Section = "who" | "email" | "whatsapp" | "templates";
export type Mode = "manual" | "auto";
type Render = (section: Section, mode: Mode, go: (s: Section) => void) => ReactNode;

const SCOPES: { id: Scope; label: string; hint: string }[] = [
  { id: "tracker", label: "Tracker", hint: "IMDS submission" },
  { id: "judgement", label: "Judgement", hint: "G-CATS records" },
  { id: "custom", label: "Custom", hint: "Free message" },
];
const SECTIONS: { id: Section; label: string; Icon: typeof Mail }[] = [
  { id: "who", label: "Who needs follow-up", Icon: Users }, { id: "email", label: "Email", Icon: Mail },
  { id: "whatsapp", label: "WhatsApp", Icon: MessageCircle }, { id: "templates", label: "Templates", Icon: FileText },
];
const sectionsOf = (s: Scope) => SECTIONS.filter((x) => s !== "custom" || x.id !== "who");

function readHash(scopes: Scope[]): { scope?: Scope; section?: Section; mode?: Mode } {
  if (typeof window === "undefined") return {};
  const [a, b, c] = window.location.hash.slice(1).split("?")[0].split("/");
  return { scope: scopes.includes(a as Scope) ? (a as Scope) : undefined, section: SECTIONS.some((x) => x.id === b) ? (b as Section) : undefined, mode: c === "auto" || c === "manual" ? c : undefined };
}

export function OutreachHub({ scopes, render, initial, syncHash = true }: { scopes: Scope[]; render: Record<Scope, Render | undefined>; initial?: { scope?: Scope; section?: Section; mode?: Mode }; syncHash?: boolean }) {
  const [scope, setScope] = useState<Scope>(initial?.scope || scopes[0]);
  const [section, setSection] = useState<Section>(initial?.section || (scopes[0] === "custom" ? "email" : "who"));
  const [mode, setMode] = useState<Mode>(initial?.mode || "manual");
  const [hashRead, setHashRead] = useState(!syncHash);
  useEffect(() => {
    if (!syncHash) return;
    const read = () => { const h = readHash(scopes); if (h.scope) setScope(h.scope); if (h.section) setSection(h.section); if (h.mode) setMode(h.mode); setHashRead(true); };
    const t = setTimeout(read, 0); window.addEventListener("hashchange", read);
    return () => { clearTimeout(t); window.removeEventListener("hashchange", read); };
  }, [scopes, syncHash]);
  const sec = scope === "custom" && section === "who" ? "email" : section;
  // Written only after the hash was read, so a deep link (#judgement/who) is never overwritten by the defaults.
  useEffect(() => { if (syncHash && hashRead) window.history.replaceState(null, "", window.location.pathname + window.location.search + `#${scope}/${sec}${sec === "email" || sec === "whatsapp" ? "/" + mode : ""}`); }, [scope, sec, mode, syncHash, hashRead]);
  const channel = sec === "email" || sec === "whatsapp";
  return <div className={"ob ob-in-" + scope}>
    <InstallHint/>
    <div className="ob-bar">
      {scopes.length > 1 && <div className="ob-scopes" role="radiogroup" aria-label="Follow-up for">
        {SCOPES.filter((s) => scopes.includes(s.id)).map((s) => <button key={s.id} type="button" role="radio" aria-checked={scope === s.id} className={"ob-scope" + (s.id === "custom" ? " ob-scope-custom" : "") + (scope === s.id ? " on" : "")} onClick={() => setScope(s.id)}>
          {s.id === "custom" ? <Sparkles size={14} aria-hidden="true"/> : <ClipboardList size={14} aria-hidden="true"/>}<b>{s.label}</b><small>{s.hint}</small></button>)}
      </div>}
      <nav className="ob-sections" role="tablist" aria-label="Section">
        {sectionsOf(scope).map(({ id, label, Icon }) => <button key={id} type="button" role="tab" aria-selected={sec === id} className={sec === id ? "on" : ""} onClick={() => setSection(id)}><Icon size={14} aria-hidden="true"/>{label}</button>)}
      </nav>
      {channel && <div className="ob-modes" role="radiogroup" aria-label="How to send">
        <button type="button" role="radio" aria-checked={mode === "manual"} className={"ob-mode ob-mode-manual" + (mode === "manual" ? " on" : "")} onClick={() => setMode("manual")}><Hand size={14} aria-hidden="true"/><b>Manual</b><small>you press Send</small></button>
        <button type="button" role="radio" aria-checked={mode === "auto"} className={"ob-mode ob-mode-auto" + (mode === "auto" ? " on" : "")} onClick={() => setMode("auto")}><Bot size={14} aria-hidden="true"/><b>Automate</b><small>test · blast · schedule</small></button>
      </div>}
    </div>
    <div className={"ob-body" + (channel ? " ob-body-" + mode : "")} role="tabpanel" aria-label={SECTIONS.find((x) => x.id === sec)?.label}>
      {render[scope]?.(sec, mode, (s) => setSection(s)) ?? <p className="ob-hint">Not available here.</p>}
    </div>
  </div>;
}
