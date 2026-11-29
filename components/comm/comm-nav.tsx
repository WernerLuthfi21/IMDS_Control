import Link from "next/link";
import { Mail, Megaphone } from "lucide-react";

/** One header for both communication pages, so moving between them feels like one workspace: same eyebrow, title
 *  style, switch and badge. Each page keeps its own functions (follow-up of IMDS suppliers vs campaigns / automatic
 *  WhatsApp). */
export function CommNav({ current, title, subtitle, badge }: { current: "followup" | "campaigns"; title: string; subtitle: string; badge: string }) {
  const items = [
    { id: "followup", href: "/follow-up", label: "Supplier Follow-up", hint: "E-mail, Outlook draft, manual WhatsApp", Icon: Mail },
    { id: "campaigns", href: "/communications", label: "Campaigns & auto WhatsApp", hint: "Scheduled e-mail and WhatsApp", Icon: Megaphone },
  ] as const;
  return <div className="page-heading comm-head">
    <div><div className="eyebrow">COMMUNICATION</div><h1 className="page-title">{title}</h1><p className="page-subtitle">{subtitle}</p></div>
    <div className="comm-head-right">
      <nav className="comm-switch" aria-label="Communication workspace">
        {items.map(({ id, href, label, hint, Icon }) => <Link key={id} href={href} className={"comm-switch-item" + (current === id ? " on" : "")} aria-current={current === id ? "page" : undefined}>
          <Icon size={15} aria-hidden="true"/><span><b>{label}</b><small>{hint}</small></span></Link>)}
      </nav>
      <span className="quiet-badge">{badge}</span>
    </div>
  </div>;
}
