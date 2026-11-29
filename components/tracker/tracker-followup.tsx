"use client";
// Tracker › Follow-up: the Tracker scope of Follow-up & Campaigns (same layout as /follow-up), slimmer menu:
// Who needs follow-up · Email · WhatsApp · Templates, each Email / WhatsApp with Manual or Automate.
import { OutreachHub } from "@/components/outreach/outreach-hub";
import { TrackerOutreach, type TrackerProps } from "@/components/outreach/tracker-outreach";

export function TrackerFollowup(props: TrackerProps) {
  return <>
    <header className="trk-view-heading"><h1>Follow-up</h1><p>Who to chase, and how: e-mail or WhatsApp, by hand or automatic</p></header>
    <OutreachHub scopes={["tracker"]} syncHash={false} render={{ tracker: (section, mode) => <TrackerOutreach section={section} mode={mode} props={props}/>, judgement: undefined, custom: undefined }}/>
    <p className="ob-hint">Judgement and Custom messages: <a href="/follow-up">Follow-up &amp; Campaigns</a>.</p>
  </>;
}
