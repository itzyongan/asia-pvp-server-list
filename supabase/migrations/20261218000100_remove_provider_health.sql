create table public.provider_cooldowns (
  host text primary key,
  retry_at timestamptz not null
);
alter table public.provider_cooldowns enable row level security;
revoke all on public.provider_cooldowns from public, anon, authenticated;
grant select, insert, update on public.provider_cooldowns to service_role;

insert into public.provider_cooldowns
select host, max(retry_at) from public.provider_health
where retry_at > now() group by host;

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
end $$;

drop view public.directory_providers;
drop table public.provider_health;
