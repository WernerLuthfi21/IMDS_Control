import { CommStudio } from "@/components/comm/comm-studio";
import { CommNav } from "@/components/comm/comm-nav";

export default function CommunicationsPage() {
  return <>
    <CommNav current="campaigns" title="Campaigns & auto WhatsApp" subtitle="Scheduled e-mail and WhatsApp through the official provider: versioned templates, consent per purpose, approval by a second person." badge="PROVIDER OFF UNTIL ACTIVATED"/>
    <CommStudio/>
  </>;
}
