-- WA Relay status for the web app: what the bot is doing (starting / qr / connected / logged_out / reconnecting),
-- on which PC, and a one-shot command from the web app ("relink" = log out this WhatsApp and show a new QR).
alter table public.comm_relays add column if not exists state text;
alter table public.comm_relays add column if not exists host text;
alter table public.comm_relays add column if not exists platform text;
alter table public.comm_relays add column if not exists command text check (command is null or command in ('relink'));
