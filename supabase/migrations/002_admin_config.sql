create table public.admin_config (key text primary key, value text not null);
alter table public.admin_config enable row level security;
-- No policies: only the service role (Edge Functions) can read it.
-- insert into public.admin_config (key, value) values ('ingest_token', '<random token>');
