import { redirect } from "next/navigation";

/** Campaigns now live in Follow-up & Campaigns (Custom = free messages). */
export default function CommunicationsPage() {
  redirect("/follow-up#custom/email/auto");
}
