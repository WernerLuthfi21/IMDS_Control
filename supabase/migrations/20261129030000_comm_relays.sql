-- WA Relay pairing from the browser: an admin creates a relay on the Campaigns page, downloads a one-click installer
-- that carries a fresh token (only its SHA-256 is stored), and scans the QR shown on the page. The QR is readable
-- only through the API by admins (no RLS select policy for users). Rollback: drop table public.comm_relays.
create table if not exists public.comm_relays (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'WA Relay',
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  last_seen_at timestamptz,
  connected boolean not null default false,
  number_masked text,
  sent_today integer not null default 0,
  daily_cap integer not null default 0,
  version text,
  qr text,
  qr_at timestamptz
);
alter table public.comm_relays enable row level security;
-- No policies for authenticated users: reads and writes go through /api/comm (admin check) with the service role.
