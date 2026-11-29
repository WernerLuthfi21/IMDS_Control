// Communication foundation: campaign / template / audience / job model, independent of IMDS and of any provider.
// IMDS is one integration (a source of recipients and variables); a training invitation works without any IMDS data.

export type Channel = "email" | "whatsapp";
export type Purpose = string; // e.g. "imds-followup", "training-invitation" — consent is per channel AND purpose

/** A variable the template uses. `required` ones block queuing when empty, naming the field and the recipient. */
export type VariableDef = { key: string; label: string; required: boolean; sample: string };

/** Content of one template revision. For WhatsApp the body uses {{1}}…{{n}} as the provider requires; `params` maps
 *  each position to a variable key. Email uses {key} placeholders. */
export type EmailContent = { channel: "email"; subject: string; body: string; footer?: string; format: "text" | "basic-html" };
export type WaButton = { type: "QUICK_REPLY" | "URL"; text: string; url?: string };
export type WaContent = {
  channel: "whatsapp"; body: string; params: string[]; header?: { type: "NONE" | "TEXT" | "DOCUMENT" | "IMAGE"; text?: string; fileRef?: "shared" | "personal" };
  footer?: string; buttons?: WaButton[];
};
export type Content = EmailContent | WaContent;

export type RevisionStatus = "draft" | "in_review" | "approved" | "superseded" | "archived";
export type ProviderStatus = "not_submitted" | "pending" | "approved" | "rejected" | "paused";
export type TemplateRevision = {
  id: string; templateId: string; rev: number; language: string; category?: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  content: Content; variables: VariableDef[]; status: RevisionStatus; createdBy: string; createdAt: string;
  approvedBy?: string; approvedAt?: string;
  /** WhatsApp only: what the provider knows about this revision (a new revision needs its own provider approval). */
  provider?: { name: string; status: ProviderStatus; reason?: string; id?: string };
};

/** A file in the library. `ownerContactId` set = personal file (may only go to that contact). */
export type FileRef = { id: string; version: number; name: string; mime: string; size: number; sha256: string; ownerContactId?: string; sourceVersion?: string };

export type Contact = { id: string; name: string; email?: string; phone?: string; attributes: Record<string, string>; tz?: string };
export type Consent = { contactId: string; channel: Channel; purpose: Purpose; grantedAt: string; source: string; evidence: string; revokedAt?: string };
export type Suppression = { contactId?: string; address?: string; channel?: Channel; reason: string; at: string };

export type Schedule =
  | { kind: "once"; at: string }
  /** daily · weekly (byDay) · biweekly (byDay, every other week counted from `anchor`) · monthly (byDay in week
   *  `monthWeek` 1–4 or 5 = last, or `monthDay` 1–31, last day when the month is shorter). */
  | { kind: "recurring"; rrule: { freq: "daily" | "weekly" | "biweekly" | "monthly"; byDay?: number[]; hour: number; minute: number; anchor?: string; monthWeek?: number; monthDay?: number }; until?: string }
  | { kind: "relative"; to: string; offsetHours: number }; // e.g. H-1 before the training start

export type Limits = { tz: string; quiet: { from: string; to: string } | null; skipDates: string[]; dailyCap: number; perContactPerDay: number; cooldownHours: number; maxBatch: number; costCapUsd: number; unitCostUsd: number };

export type CampaignStatus = "draft" | "approved" | "active" | "paused" | "stopped" | "completed";
export type Campaign = {
  id: string; name: string; purpose: Purpose; channel: Channel; language: string; sender: string; templateId: string; revisionId: string;
  /** `source` = a live list read from the database before every run (imds: suppliers with open parts; judgement:
   *  suppliers with open G-CATS records); otherwise the fixed `contactIds`. */
  audience: { contactIds: string[]; source?: "imds" | "judgement" }; sharedFiles: FileRef[]; personalFiles: Record<string, FileRef>; schedule: Schedule; limits: Limits;
  /** Campaign-level values (venue, training_start, …): available to every recipient; `relative` schedules anchor on one. */
  values?: Record<string, string>;
  status: CampaignStatus; approval?: Approval; createdBy: string;
};
/** What an approval binds: changing any of these after approval needs a new approval. */
export type Approval = { hash: string; parts: Record<string, string>; by: string; at: string };

export type JobStatus = "queued" | "claimed" | "handed_off" | "accepted" | "sent" | "delivered" | "read" | "failed" | "skipped" | "unknown" | "cancelled";
export type Job = {
  id: string; runId: string; campaignId: string; contactId: string; channel: Channel; idempotencyKey: string; revisionId: string; approvalHash: string;
  status: JobStatus; reason?: string; claimToken?: number; leaseUntil?: string; attempts: number; providerMessageId?: string; updatedAt: string;
  history: { at: string; status: JobStatus; basis: string }[];
};
export type Attempt = { jobId: string; n: number; claimToken: number; startedAt: string; outcome: "accepted" | "rejected" | "error_before_send" | "timeout_after_send" | "fenced"; detail?: string };
export type Run = { id: string; campaignId: string; slot: string; createdAt: string };
