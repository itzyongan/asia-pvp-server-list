-- Safe to apply after the dashboard's server_status setup.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.server_status (
  address text primary key,
  online boolean,
  players_online integer check (players_online >= 0),
  icon_url text,
  status_provider text,
  players_provider text,
  status_updated_at timestamptz,
  players_updated_at timestamptz,
  status_expires_at timestamptz,
  players_expires_at timestamptz,
  icon_updated_at timestamptz,
  last_checked_at timestamptz
);
alter table public.server_status enable row level security;
revoke all on public.server_status from public, anon, authenticated;
grant select on public.server_status to anon, authenticated;
grant select, insert, update on public.server_status to service_role;
do $$
begin
  if not exists (select from pg_policies where schemaname='public' and tablename='server_status'
                 and policyname='Public can read server statuses') then
    create policy "Public can read server statuses" on public.server_status
      for select to anon, authenticated using (true);
  end if;
  if not exists (select from vault.secrets where name='directory_refresh_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'), 'directory_refresh_token');
  end if;
end $$;

create schema if not exists directory_private;
revoke all on schema directory_private from public, anon, authenticated;
create table if not exists directory_private.refresh_lock (
  singleton boolean primary key default true check (singleton),
  started_at timestamptz not null
);

-- Only the Edge Function can request a lease. No caller receives the token.
create or replace function public.claim_directory_refresh(candidate text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select from vault.decrypted_secrets where name='directory_refresh_token'
      and extensions.digest(decrypted_secret,'sha256') = extensions.digest(candidate,'sha256')) then
    return 'denied';
  end if;
  insert into directory_private.refresh_lock (started_at) values (now())
    on conflict (singleton) do update set started_at=now()
    where directory_private.refresh_lock.started_at < now() - interval '50 seconds';
  if not found then return 'busy'; end if;
  return 'ok';
end $$;
revoke all on function public.claim_directory_refresh(text) from public, anon, authenticated;
grant execute on function public.claim_directory_refresh(text) to service_role;

-- The job sends a refresh-only token, never a database key.
create or replace function directory_private.queue_refresh()
returns bigint language sql security invoker set search_path = '' as $$
  select net.http_post(
    url := 'https://fuliollwcwvjflnzgtbs.supabase.co/functions/v1/refresh-servers',
    headers := jsonb_build_object('Content-Type','application/json','x-directory-token',
      (select decrypted_secret from vault.decrypted_secrets where name='directory_refresh_token')),
    body := '{}'::jsonb,
    timeout_milliseconds := 50000
  );
$$;
revoke all on function directory_private.queue_refresh() from public, anon, authenticated;
