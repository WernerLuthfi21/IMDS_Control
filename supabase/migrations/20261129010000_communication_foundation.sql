-- Communication foundation (lib/comm): campaigns, versioned templates, contacts with consent, files, and a
-- persistent outbox (runs → jobs → attempts) for e-mail and WhatsApp. Additive only; nothing existing changes.
-- Writes to runs / jobs / attempts / events are service-role only (the worker); people edit drafts under RLS.
-- Rollback: drop the comm_* tables, the comm_claim_jobs function and the comm_claim_seq sequence (no other object
-- depends on them).

create table if not exists public.comm_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  purpose text not null check (purpose ~ '^[a-z0-9-]{2,60}$'),
  channel text not null check (channel in ('email','whatsapp')),
  archived_at timestamptz,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.comm_template_revisions (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.comm_templates(id) on delete restrict,
  rev integer not null check (rev > 0),
  language text not null check (language ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  category text check (category in ('UTILITY','MARKETING','AUTHENTICATION')),
  content jsonb not null,
  variables jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft','in_review','approved','superseded','archived')),
  provider jsonb,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  unique (template_id, rev),
  -- Four-eyes: the author of a revision can never be its approver.
  constraint comm_rev_four_eyes check (status <> 'approved' or (approved_by is not null and approved_by <> created_by))
);

create table if not exists public.comm_contacts (
  id text primary key check (length(id) between 1 and 120),
  name text not null,
  email text,
  phone text check (phone is null or phone ~ '^[1-9][0-9]{7,14}$'),
  attributes jsonb not null default '{}'::jsonb,
  tz text,
  source text not null default 'manual',
  created_at timestamptz not null default now()
);

-- Consent is per contact, channel AND purpose, with its source and evidence. Group/community membership is not consent.
create table if not exists public.comm_consents (
  id uuid primary key default gen_random_uuid(),
  contact_id text not null references public.comm_contacts(id) on delete cascade,
  channel text not null check (channel in ('email','whatsapp')),
  purpose text not null,
  granted_at timestamptz not null,
  source text not null check (length(source) > 0),
  evidence text not null check (length(evidence) > 0),
  revoked_at timestamptz,
  recorded_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists comm_consents_contact_idx on public.comm_consents(contact_id, channel, purpose);

create table if not exists public.comm_suppressions (
  id uuid primary key default gen_random_uuid(),
  contact_id text references public.comm_contacts(id) on delete cascade,
  address text,
  channel text check (channel in ('email','whatsapp')),
  reason text not null,
  at timestamptz not null default now(),
  check (contact_id is not null or address is not null)
);

-- Files are immutable per version; a personal file names its owner. Bytes live in private storage (storage_path).
create table if not exists public.comm_files (
  id text not null,
  version integer not null check (version > 0),
  name text not null,
  mime text not null,
  size bigint not null check (size > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$' or sha256 ~ '^[a-z0-9-]{1,64}$'),
  owner_contact_id text references public.comm_contacts(id),
  source_version text,
  storage_path text,
  content bytea,                          -- bytes (≤ 10 MB, validated server-side); readable only through the API
  available boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (id, version)
);

create table if not exists public.comm_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  purpose text not null,
  channel text not null check (channel in ('email','whatsapp')),
  language text not null,
  sender text not null,
  template_id uuid not null references public.comm_templates(id),
  revision_id uuid not null references public.comm_template_revisions(id),
  audience jsonb not null default '{"contactIds":[]}'::jsonb,
  shared_files jsonb not null default '[]'::jsonb,
  personal_files jsonb not null default '{}'::jsonb,
  schedule jsonb not null,
  limits jsonb not null,
  "values" jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft','approved','active','paused','stopped','completed')),
  approval jsonb,
  version integer not null default 1,
  created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  check (status in ('draft') or approval is not null)
);

create table if not exists public.comm_runs (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.comm_campaigns(id),
  slot timestamptz not null,
  outcome text,
  created_at timestamptz not null default now(),
  unique (campaign_id, slot)             -- a double trigger for one slot cannot create a second run
);

create sequence if not exists public.comm_claim_seq;

create table if not exists public.comm_jobs (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.comm_runs(id),
  campaign_id uuid not null references public.comm_campaigns(id),
  contact_id text not null references public.comm_contacts(id),
  channel text not null check (channel in ('email','whatsapp')),
  idempotency_key text not null unique,  -- campaign + slot + contact + channel + purpose + approval
  revision_id uuid not null references public.comm_template_revisions(id),
  approval_hash text not null,
  status text not null default 'queued' check (status in ('queued','claimed','handed_off','accepted','sent','delivered','read','failed','skipped','unknown','cancelled')),
  reason text,
  claim_token bigint,                     -- fencing token: every write after claim must carry it
  lease_until timestamptz,
  attempts integer not null default 0,
  provider_message_id text unique,
  history jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists comm_jobs_claimable_idx on public.comm_jobs(status, lease_until) where status in ('queued','claimed','handed_off');

create table if not exists public.comm_attempts (
  id bigserial primary key,
  job_id uuid not null references public.comm_jobs(id),
  n integer not null,
  claim_token bigint not null,
  started_at timestamptz not null,
  outcome text not null check (outcome in ('accepted','rejected','error_before_send','timeout_after_send','fenced')),
  detail text
);

create table if not exists public.comm_events (
  key text primary key,                   -- provider message id + status: duplicates are dropped
  received_at timestamptz not null default now()
);

-- Atomic claim: queued jobs (and claimed jobs whose lease expired before hand-off) get a new fencing token.
-- Two workers never receive the same row (FOR UPDATE SKIP LOCKED). handed_off jobs are never reclaimed.
create or replace function public.comm_claim_jobs(p_limit integer, p_lease_ms integer, p_now timestamptz)
returns setof public.comm_jobs
language sql
security invoker
set search_path = public
as $$
  update public.comm_jobs j
     set status = 'claimed',
         claim_token = nextval('public.comm_claim_seq'),
         lease_until = p_now + make_interval(secs => p_lease_ms / 1000.0),
         updated_at = p_now,
         history = j.history || jsonb_build_array(jsonb_build_object('at', p_now, 'status', 'claimed', 'basis', 'claimed by a worker'))
   where j.id in (
     select id from public.comm_jobs
      where (status = 'queued' and (lease_until is null or lease_until <= p_now))
         or (status = 'claimed' and lease_until <= p_now)
      order by updated_at
      limit greatest(1, least(p_limit, 200))
      for update skip locked)
  returning j.*;
$$;
revoke all on function public.comm_claim_jobs(integer, integer, timestamptz) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.comm_claim_jobs(integer, integer, timestamptz) to service_role;
  end if;
end $$;

-- RLS: internal roles read; authors edit drafts; only the service role (worker) writes runs, jobs, attempts, events.
alter table public.comm_templates enable row level security;
alter table public.comm_template_revisions enable row level security;
alter table public.comm_contacts enable row level security;
alter table public.comm_consents enable row level security;
alter table public.comm_suppressions enable row level security;
alter table public.comm_files enable row level security;
alter table public.comm_campaigns enable row level security;
alter table public.comm_runs enable row level security;
alter table public.comm_jobs enable row level security;
alter table public.comm_attempts enable row level security;
alter table public.comm_events enable row level security;

do $$
declare t text;
begin
  foreach t in array array['comm_templates','comm_template_revisions','comm_contacts','comm_consents','comm_suppressions','comm_files','comm_campaigns','comm_runs','comm_jobs','comm_attempts'] loop
    if not exists (select 1 from pg_policies where schemaname='public' and tablename=t and policyname=t||'_read') then
      execute format('create policy %I on public.%I for select to authenticated using (public.has_any_role(array[''admin'',''preparer'',''reviewer'',''viewer'',''rule_approver'']::public.app_role[]))', t||'_read', t);
    end if;
  end loop;
  foreach t in array array['comm_templates','comm_template_revisions','comm_contacts','comm_consents','comm_suppressions','comm_files','comm_campaigns'] loop
    if not exists (select 1 from pg_policies where schemaname='public' and tablename=t and policyname=t||'_write') then
      execute format('create policy %I on public.%I for insert to authenticated with check (public.has_any_role(array[''admin'',''preparer'',''reviewer'']::public.app_role[]))', t||'_write', t);
    end if;
    if not exists (select 1 from pg_policies where schemaname='public' and tablename=t and policyname=t||'_update') then
      execute format('create policy %I on public.%I for update to authenticated using (public.has_any_role(array[''admin'',''preparer'',''reviewer'']::public.app_role[])) with check (public.has_any_role(array[''admin'',''preparer'',''reviewer'']::public.app_role[]))', t||'_update', t);
    end if;
  end loop;
end $$;

grant select, insert, update on public.comm_templates, public.comm_template_revisions, public.comm_contacts, public.comm_consents, public.comm_suppressions, public.comm_files, public.comm_campaigns to authenticated;
grant select on public.comm_runs, public.comm_jobs, public.comm_attempts to authenticated;
