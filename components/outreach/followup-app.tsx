"use client";
// /follow-up: Follow-up & Campaigns with all three scopes. The Tracker scope reads the same shared master as the
// Tracker itself, so both places show the same suppliers, parts and messages.
import { useMemo, useState } from "react";
import { buildModelRegistry, buildTrackerDataset, emptyScope, scopeParts } from "@/lib/tracker/shared-master";
import { useSharedMaster } from "@/components/tracker/use-shared-master";
import { useTrackerStorage } from "@/components/tracker/tracker-storage";
import { legacyLink } from "@/components/tracker/foundation-state";
import { OutreachHub, type Mode, type Section } from "./outreach-hub";
import { TrackerOutreach } from "./tracker-outreach";
import { JudgementOutreach, useJudgementData } from "./judgement-outreach";
import { CustomOutreach } from "./custom-outreach";
import "@/components/tracker/tracker-workspace.css";

export function TrackerLive({ section, mode, bridge = true, initialSupplier }: { section: Section; mode: Mode; bridge?: boolean; initialSupplier?: string }) {
  const master = useSharedMaster(), storage = useTrackerStorage(false);
  const dataset = useMemo(() => buildTrackerDataset(master.snapshot?.rows ?? []), [master.snapshot]);
  const models = useMemo(() => buildModelRegistry(dataset.active, storage.preferences, master.dueDates), [dataset.active, storage.preferences, master.dueDates]);
  if (master.state === "restricted" || master.state === "error") return <p className="ob-note ob-note-err" role="alert">{master.message || "The Tracker data could not be loaded."}</p>;
  if (!master.snapshot) return <p className="ob-hint" role="status">Loading Tracker data…</p>;
  const snap = master.snapshot;
  return <div className={"trk-foundation trk-workspace" + (bridge ? " ob-trk" : " ob-trk-native")}><TrackerOutreach section={section} mode={mode} props={{ initialSupplier, modelScope: "", parts: scopeParts(dataset.active, models, emptyScope), models, due: master.dueDates, fixture: false,
    compose: (name) => legacyLink("followup", emptyScope, { supplier: name, action: "reminder" }),
    supplierPdf: async (name) => {
      const { trackerPdf } = await import("@/lib/tracker/pdf-export"), { pdfToBase64 } = await import("@/components/tracker/tracker-composer");
      const { doc, name: filename } = trackerPdf({ models, due: master.dueDates, refreshedAt: snap.refreshedAt, contacts: snap.contacts, fixture: false }, name);
      return { name: filename, base64: pdfToBase64(doc.output("arraybuffer")) };
    } }}/></div>;
}

export function FollowupApp({ initial }: { initial?: { itemId?: string; channel?: string } }) {
  const judgement = useJudgementData();
  const [picked, setPicked] = useState<string[]>(initial?.itemId ? [initial.itemId] : []), [phones, setPhones] = useState<Record<string, string>>({});
  const start = initial?.itemId ? { scope: "judgement" as const, section: (initial.channel === "whatsapp" ? "whatsapp" : "email") as Section, mode: "manual" as Mode } : undefined;
  return <OutreachHub scopes={["tracker", "judgement", "custom"]} initial={start} render={{
    tracker: (s, m) => <TrackerLive section={s} mode={m}/>,
    judgement: (s, m, go) => <JudgementOutreach section={s} mode={m} go={go} data={judgement} picked={picked} setPicked={setPicked} phones={phones} setPhones={setPhones}/>,
    custom: (s, m) => <CustomOutreach section={s} mode={m}/>,
  }}/>;
}
