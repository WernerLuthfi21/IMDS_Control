import { FollowupApp } from "@/components/outreach/followup-app";

export default async function FollowUpPage({ searchParams }: { searchParams: Promise<{ itemId?: string; channel?: string }> }) {
  const initial = await searchParams;
  return <>
    <div className="page-heading ob-heading"><div><div className="eyebrow">SUPPLIER</div><h1 className="page-title">Follow-up &amp; Campaigns</h1>
      <p className="page-subtitle">One place for Tracker, Judgement and Custom messages: e-mail or WhatsApp, by hand or automatic.</p></div></div>
    <FollowupApp initial={initial}/>
  </>;
}
