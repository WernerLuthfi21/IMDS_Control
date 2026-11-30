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
    // Follow the page around the frame (the Tracker's own light / dark switch), so both always match. Same origin.
    // Also align the frame's color-scheme: when the frame and its document disagree, browsers paint the frame opaque.
    let parentRoot: HTMLElement | null = null;
    try { parentRoot = window.parent !== window ? window.parent.document.documentElement : null; } catch { parentRoot = null; }
    const theme = () => {
      let mode: "light" | "dark";
      const p = parentRoot?.getAttribute("data-theme") || parentRoot?.dataset.trackerTheme;
      if (p === "dark" || p === "light") mode = p;
      else { let t: string | null = null; try { t = localStorage.getItem("imds-tracker-theme"); } catch { /* storage blocked */ } mode = t === "dark" || (t !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light"; }
      const root = document.documentElement;
      root.dataset.trackerTheme = mode; root.dataset.theme = mode; root.style.colorScheme = mode;
      try { if (window.frameElement) (window.frameElement as HTMLElement).style.colorScheme = mode; } catch { /* cross-origin */ }
    };
    theme(); window.addEventListener("storage", theme);
    const mo = parentRoot ? new MutationObserver(theme) : null;
    mo?.observe(parentRoot!, { attributes: true, attributeFilter: ["data-theme", "data-tracker-theme"] });
    return () => { ro.disconnect(); mo?.disconnect(); window.removeEventListener("storage", theme); };
  }, []);
  return <div className="ob-embed">
    <OutreachHub scopes={["tracker"]} initial={supplier ? { scope: "tracker", section: "email", mode: "manual" } : undefined}
      render={{ tracker: (section, mode) => <TrackerLive section={section} mode={mode} bridge={false} initialSupplier={supplier}/>, judgement: undefined, custom: undefined }}/>
  </div>;
}
