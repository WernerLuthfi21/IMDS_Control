-- Owner decision 2026-11-29 (Werner): follow-up / campaign sending must be simple. The person who presses
-- Send / Schedule approves (no second person), and no recorded consent is required. Opt-out (STOP reply,
-- withdrawn consent, suppression) still blocks every send; that rule lives in lib/comm/eligibility.ts.
alter table public.comm_template_revisions drop constraint if exists comm_rev_four_eyes;
alter table public.comm_template_revisions drop constraint if exists comm_rev_approved_by;
alter table public.comm_template_revisions add constraint comm_rev_approved_by check (status <> 'approved' or approved_by is not null);

-- Message templates of Follow-up & Campaigns (WhatsApp, Judgement and Custom); Tracker e-mail templates stay in followup_config.
alter table public.imds_tracker_settings drop constraint if exists imds_tracker_settings_key_check;
alter table public.imds_tracker_settings add constraint imds_tracker_settings_key_check
  check (key in ('directory','followup_config','autojudge_config','due_dates','part_log','attachment_library','outreach_templates'));
