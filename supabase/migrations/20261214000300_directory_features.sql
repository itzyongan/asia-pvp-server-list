begin;
create table if not exists public.servers (
  address text primary key, position integer not null, metadata jsonb not null, active boolean not null default true
);
create table if not exists public.server_routes (
  address text references public.servers, host text, label text not null, primary key(address,host)
);
create table if not exists public.server_history (
  address text references public.servers, sampled_at timestamptz, online boolean, players integer,
  primary key (address,sampled_at)
);
create index if not exists history_time on public.server_history(sampled_at);
create table if not exists public.provider_health (
  host text, checked_at timestamptz, requests integer not null, failures integer not null,
  limited integer not null, elapsed_ms integer not null, retry_at timestamptz,
  primary key(host,checked_at)
);
create table if not exists public.server_submissions (
  issue bigint primary key, description text not null, created_at timestamptz default now()
);
do $$
declare t text;
begin
  foreach t in array array['servers','server_routes','server_history','provider_health','server_submissions'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant all on public.%I to service_role',t);
    if t <> 'server_submissions' then
      execute format('grant select on public.%I to anon, authenticated',t);
      execute format('drop policy if exists directory_read on public.%I',t);
      execute format('create policy directory_read on public.%I for select to anon, authenticated using (true)',t);
    end if;
  end loop;
  if not exists (select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='server_status') then
    alter publication supabase_realtime add table public.server_status;
  end if;
end $$;

create or replace function directory_private.sync_servers(items jsonb)
returns void language plpgsql set search_path='' as $$
begin
  if coalesce(jsonb_array_length(items),0)=0 then raise exception 'Empty directory'; end if;
  update public.servers set active=false where active;
  insert into public.servers(address,position,metadata)
    select item->>'ip',pos,item-'routes' from jsonb_array_elements(items) with ordinality as s(item,pos)
    on conflict(address) do update set position=excluded.position,metadata=excluded.metadata,active=true;
  delete from public.server_routes;
  insert into public.server_routes
    select item->>'ip',route->>'ip',route->>'label' from jsonb_array_elements(items) item,
    jsonb_array_elements(item->'routes') route;
end $$;
revoke all on function directory_private.sync_servers(jsonb) from public,anon,authenticated;

create or replace function directory_private.sample_directory()
returns void language plpgsql set search_path='' as $$
begin
  insert into public.server_history
    select address,date_bin('5 minutes',now(),timestamptz '2000-01-01 00:00:00+00'),
      case when status_expires_at > last_checked_at or players_expires_at > last_checked_at then online end,
      case when players_expires_at > last_checked_at and online then players_online end
    from public.server_status join public.servers using(address)
    where active and last_checked_at > now()-interval '90 seconds'
      and (status_expires_at > last_checked_at or players_expires_at > last_checked_at)
    on conflict do nothing;
  delete from public.server_history where sampled_at < now()-interval '30 days';
  delete from public.provider_health where checked_at < now()-interval '7 days' and coalesce(retry_at,now())<=now();
end $$;
revoke all on function directory_private.sample_directory() from public,anon,authenticated;
select cron.schedule('sample-java-directory','*/5 * * * *','select directory_private.sample_directory()');

create or replace view public.directory_stats with (security_invoker=true) as
select address,round(100*avg(online::int),1) uptime,count(online) samples,
 max(players) filter(where sampled_at>now()-interval '24 hours') peak,
 round(avg(players) filter(where sampled_at>now()-interval '1 hour') -
 avg(players) filter(where sampled_at<=now()-interval '1 hour' and sampled_at>now()-interval '2 hours'),1) trend
from public.server_history where sampled_at>now()-interval '7 days' group by address;
create or replace view public.directory_providers with (security_invoker=true) as
select host,round(100-100.0*sum(failures)/nullif(sum(requests),0),1) success,
 round(sum(elapsed_ms)::numeric/nullif(sum(requests),0)) latency,sum(limited) limited
from public.provider_health where checked_at>now()-interval '24 hours' group by host;
grant select on public.directory_stats, public.directory_providers to anon,authenticated,service_role;
commit;
