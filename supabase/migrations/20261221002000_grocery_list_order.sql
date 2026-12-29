create function public.cookd_set_grocery_order(p_version bigint, p_item_ids uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  current_version bigint;
  current_ids uuid[];
  matched_count bigint;
begin
  perform cookd_private.require(cookd_private.version_ok(p_version, 0));

  select version into current_version from cookd_private.grocery_lists
  where account_id = owner_id for update;
  perform cookd_private.require(coalesce(current_version, 0) = p_version, 'PT409', 'stale_version');

  select coalesce(array_agg(id order by position, id), '{}'::uuid[]),
    count(*) filter (where id = any(p_item_ids))
  into current_ids, matched_count
  from cookd_private.grocery_items
  where account_id = owner_id;

  -- Require each current item exactly once, including when the list is empty.
  perform cookd_private.require(p_item_ids is not null
    and cardinality(p_item_ids) = cardinality(current_ids)
    and matched_count = cardinality(current_ids));

  if p_item_ids <> current_ids then
    update cookd_private.grocery_items i set position = ordered.position
    from unnest(p_item_ids) with ordinality as ordered(id, position)
    where i.account_id = owner_id and i.id = ordered.id and i.position <> ordered.position;
  end if;

  return public.cookd_get_grocery_list();
end;
$$;

revoke all on function public.cookd_set_grocery_order(bigint, uuid[]) from public, anon, authenticated;
grant execute on function public.cookd_set_grocery_order(bigint, uuid[]) to authenticated;
