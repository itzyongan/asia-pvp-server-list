begin;
-- Only the authenticated refresh worker can apply a published directory.
create or replace function public.sync_published_directory(items jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) = 0 then
    raise exception 'Empty directory';
  end if;
  if (select jsonb_agg(item - 'routes' order by pos)
        from jsonb_array_elements(items) with ordinality as s(item,pos))
     = (select jsonb_agg(metadata order by position) from public.servers where active)
    and not exists (
      select 1 from (
        select item->>'ip' as address, route->>'ip' as host, route->>'label' as label
        from jsonb_array_elements(items) item, jsonb_array_elements(item->'routes') route
      ) proposed full join public.server_routes stored using(address,host)
      where proposed.label is distinct from stored.label
    ) then
    return false;
  end if;
  perform directory_private.sync_servers(items);
  return true;
end $$;
revoke all on function public.sync_published_directory(jsonb) from public,anon,authenticated;
grant execute on function public.sync_published_directory(jsonb) to service_role;
commit;
