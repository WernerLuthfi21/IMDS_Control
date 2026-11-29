-- WA Relay settings controlled from the web app (Follow-up & Campaigns → WhatsApp → Automate → Sender settings):
-- daily limit, pause between messages, sending hours. `replaces` = the relay this one updates: the old one is
-- removed when the new one reports in, so an update never leaves two senders.
alter table public.comm_relays add column if not exists settings jsonb not null default '{}'::jsonb;
alter table public.comm_relays add column if not exists replaces uuid references public.comm_relays(id);
