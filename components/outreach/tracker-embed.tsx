"use client";
// The Tracker scope of Follow-up & Campaigns inside the (legacy) Tracker page: same component, violet tokens.
// Tells the parent page its height (no inner scrollbar) and follows the Tracker's light / dark choice.
import { useEffect } from "react";
import { OutreachHub } from "./outreach-hub";
import { TrackerLive } from "./followup-app";
import "@/components/tracker/tracker-workspace.css";

export function TrackerFollowupEmbed({ supplier }: { supplier: string }) {
  useEffect(() => {
    const send = () => { try { window.parent?.postMessage({ type: "imds-embed-height", height: Math.ceil(document.documentElement.scrollHeight) }, window.location.origin); } catch { /* not framed */ } };
    const ro = new ResizeObserver(send); ro.observe(document.body); send();
    const theme = () => { try { const t = localStorage.getItem("imds-tracker-theme"); const dark = t === "dark" || (t !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches); document.documentElement.dataset.trackerTheme = dark ? "dark" : "light"; document.documentElement.dataset.theme = dark ? "dark" : "light"; } catch { /* storage blocked */ } };
    theme(); window.addEventListener("storage", theme);
    return () => { ro.disconnect(); window.removeEventListener("storage", theme); };
  }, []);
  return <div className="ob-embed">
    <OutreachHub scopes={["tracker"]} initial={supplier ? { scope: "tracker", section: "email", mode: "manual" } : undefined}
      render={{ tracker: (section, mode) => <TrackerLive section={section} mode={mode} bridge={false} initialSupplier={supplier}/>, judgement: undefined, custom: undefined }}/>
  </div>;
}
