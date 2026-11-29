-- The WhatsApp relay (free bot on the owner's PC) claims only WhatsApp jobs. Replaces comm_claim_jobs with a version
-- that takes an optional channel (NULL = any). Additive otherwise; rollback = recreate the 3-argument function from
-- 20261129010000_communication_foundation.sql.
drop function if exists public.comm_claim_jobs(integer, integer, timestamptz);
create or replace function public.comm_claim_jobs(p_limit integer, p_lease_ms integer, p_now timestamptz, p_channel text default null)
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
      where ((status = 'queued' and (lease_until is null or lease_until <= p_now))
          or (status = 'claimed' and lease_until <= p_now))
        and (p_channel is null or channel = p_channel)
      order by updated_at
      limit greatest(1, least(p_limit, 200))
      for update skip locked)
  returning j.*;
$$;
revoke all on function public.comm_claim_jobs(integer, integer, timestamptz, text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.comm_claim_jobs(integer, integer, timestamptz, text) to service_role;
  end if;
end $$;
