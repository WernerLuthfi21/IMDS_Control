import { getAuthContext } from "@/lib/auth/session";
import { canAccessImdsTracker } from "@/lib/security/imds-tracker";
import { TrackerFollowupEmbed } from "@/components/outreach/tracker-embed";

export const dynamic = "force-dynamic";

/** Follow-up & Campaigns (Tracker scope) shown inside the Tracker page, so both Trackers have the same Follow-up. */
export default async function TrackerFollowupEmbedPage({ searchParams }: { searchParams: Promise<{ supplier?: string }> }) {
  const auth = await getAuthContext(), q = await searchParams;
  if (auth.configured && !auth.userId) return <p className="ob-hint">Sign in again, then reload the Tracker.</p>;
  if (auth.configured && (auth.roleError || !canAccessImdsTracker(auth.role))) return <p className="ob-hint">Internal workspace access required.</p>;
  return <TrackerFollowupEmbed supplier={q.supplier || ""}/>;
}
