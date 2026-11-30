"use client";
// On a phone (iPhone / Android) and not yet installed: how to put the app on the Home Screen. Dismissible, remembered.
import { useState, useSyncExternalStore } from "react";
import { Smartphone, X } from "lucide-react";

const KEY = "imds-install-hint-off";
type Kind = "none" | "ios" | "android";
function kind(): Kind {
  try {
    if (localStorage.getItem(KEY) === "1") return "none";
    if (matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone) return "none";
    const ua = navigator.userAgent;
    if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
    if (/Android/i.test(ua)) return "android";
  } catch { /* storage blocked */ }
  return "none";
}
const noop = () => () => {};

export function InstallHint() {
  const detected = useSyncExternalStore(noop, kind, () => "none" as Kind);
  const [off, setOff] = useState(false);
  if (off || detected === "none") return null;
  return <div className="ob-install" role="note">
    <Smartphone size={18} aria-hidden="true"/>
    <p>{detected === "ios"
      ? <>Use it like an app: in Safari tap <b>Share</b> → <b>Add to Home Screen</b>. “Open WhatsApp” opens the WhatsApp app; “Mail app” opens Outlook or Mail.</>
      : <>Use it like an app: in Chrome tap <b>⋮</b> → <b>Install app</b> (or <b>Add to Home screen</b>). “Open WhatsApp” opens the WhatsApp app; “Mail app” opens Outlook or Gmail.</>}</p>
    <button type="button" className="btn btn-sm" aria-label="Hide this tip" onClick={() => { try { localStorage.setItem(KEY, "1"); } catch { /* private mode */ } setOff(true); }}><X size={14} aria-hidden="true"/></button>
  </div>;
}
