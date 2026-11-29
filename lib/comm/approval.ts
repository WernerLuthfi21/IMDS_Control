import { createHash } from "node:crypto";
import type { Approval, Campaign, FileRef, TemplateRevision } from "./types";

const h = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const fileId = (f: FileRef) => `${f.id}@${f.version}:${f.sha256}`;

/** The parts an approval binds, each hashed on its own so the UI can say exactly what changed. */
export function approvalParts(c: Campaign, rev: TemplateRevision): Record<string, string> {
  return {
    template: h({ id: rev.id, rev: rev.rev, content: rev.content, variables: rev.variables, language: rev.language }),
    audience: h([...c.audience.contactIds].sort()),
    files: h({ shared: c.sharedFiles.map(fileId).sort(), personal: Object.entries(c.personalFiles).map(([k, f]) => k + "=" + fileId(f)).sort() }),
    schedule: h({ schedule: c.schedule, limits: c.limits }),
    values: h(c.values || {}),
    channel: h({ channel: c.channel, sender: c.sender, purpose: c.purpose, language: c.language }),
  };
}
export const hashParts = (p: Record<string, string>) => h(Object.keys(p).sort().map((k) => k + ":" + p[k]));

export function approve(c: Campaign, rev: TemplateRevision, by: string, at: string, opts: { providerCheck?: boolean } = {}): Approval {
  if (rev.status !== "approved") throw new Error("The template revision must be approved first.");
  // Free text through the relay needs no provider template; the official Cloud API sends only approved templates.
  if (c.channel === "whatsapp" && opts.providerCheck !== false && rev.provider?.status !== "approved") throw new Error(`WhatsApp template “${rev.provider?.name || "?"}” is ${rev.provider?.status || "not submitted"} at the provider${rev.provider?.reason ? ": " + rev.provider.reason : ""}.`);
  if (rev.createdBy === by) throw new Error("A second person must approve: the author of this revision cannot approve it.");
  const parts = approvalParts(c, rev);
  return { hash: hashParts(parts), parts, by, at };
}

/** What changed since approval (empty = still valid). */
export function changedSinceApproval(c: Campaign, rev: TemplateRevision): string[] {
  if (!c.approval) return ["not approved"];
  const now = approvalParts(c, rev);
  return Object.keys(now).filter((k) => now[k] !== c.approval!.parts[k]);
}
