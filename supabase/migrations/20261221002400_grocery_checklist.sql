-- Purchase checks are verified against the combined list in the Worker.
-- Save the resulting account-scoped snapshot under the same list version lock.
create function public.cookd_replace_grocery_checks(p_version bigint, p_checks jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_grocery_list(p_version, 'READY');
  entry record;
  object_id uuid;
  kind text;
begin
  perform cookd_private.require(jsonb_typeof(p_checks) = 'object');
  for entry in select key, value from jsonb_each(p_checks) loop
    perform cookd_private.require(cookd_private.uuid_ok(to_jsonb(split_part(entry.key, ':', 1))));
    object_id := split_part(entry.key, ':', 1)::uuid;
    kind := split_part(entry.key, ':', 2);
    perform cookd_private.require(
      cookd_private.fields(entry.value, array['identity', 'amount', 'unit'])
      and cookd_private.array_ok(entry.value->'identity', 1, 3)
      and (entry.value->'amount' in ('null'::jsonb, '0'::jsonb)
        or cookd_private.number_ok(entry.value->'amount', 1.7976931348623157e308))
      and (entry.value->'unit' = 'null'::jsonb or cookd_private.unit_ok(entry.value->'unit'))
    );
    if kind = '' then
      perform cookd_private.require(entry.key = object_id::text and exists (
        select 1 from cookd_private.grocery_items
        where account_id = owner_id and id = object_id and recipe_id is null
      ));
    else
      perform cookd_private.require(entry.key = object_id::text || ':' || kind
        and (kind = 'taste' or cookd_private.unit_ok(to_jsonb(kind)))
        and exists (select 1 from cookd_private.ingredients where account_id = owner_id and id = object_id));
    end if;
  end loop;

  update cookd_private.grocery_lists set version = version + 1, checks = p_checks
  where account_id = owner_id and checks <> p_checks;
  return public.cookd_get_grocery_list();
end;
$$;

revoke all on function public.cookd_replace_grocery_checks(bigint, jsonb)
from public, anon, authenticated;
grant execute on function public.cookd_replace_grocery_checks(bigint, jsonb) to authenticated;
