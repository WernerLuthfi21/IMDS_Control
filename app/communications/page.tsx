import { CommStudio } from "@/components/comm/comm-studio";

export default function CommunicationsPage() {
  return <>
    <div className="page-heading"><div><div className="eyebrow">WORKSPACE / COMMUNICATION</div><h1 className="page-title">Communications</h1>
      <p className="page-subtitle">Campaigns for e-mail and WhatsApp (official provider): versioned templates, consent per purpose, approval by a second person, scheduled sending with a full audit trail.</p></div>
      <span className="quiet-badge">FOUNDATION · PROVIDER OFF UNTIL ACTIVATED</span></div>
    <CommStudio/>
  </>;
}
