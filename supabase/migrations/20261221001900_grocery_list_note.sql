alter table cookd_private.grocery_lists add column note text not null default '';

-- Keep existing shopping details in the list note before removing row descriptions.
update cookd_private.grocery_lists l set note = previous.note, version = l.version + 1
from (
  select account_id, string_agg(label || ' : ' || description, E'\n' order by position, id) as note
  from cookd_private.grocery_items
  where description is not null
  group by account_id
) previous
where l.account_id = previous.account_id;

alter table cookd_private.grocery_items drop column description;

create or replace function public.cookd_get_grocery_list()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'version', coalesce(l.version, 0),
    'note', coalesce(l.note, ''),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'ingredientId', i.ingredient_id, 'label', i.label,
        'amount', i.amount, 'unit', i.unit
      ) order by i.position, i.id)
      from cookd_private.grocery_items i where i.account_id = l.account_id
    ), '[]'::jsonb)
  )
  from (select cookd_private.caller() as account_id) owner
  left join cookd_private.grocery_lists l using (account_id);
$$;

create or replace function public.cookd_change_grocery_item(p_version bigint, p_id uuid, p_item jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  current_version bigint;
  linked_ingredient uuid;
begin
  perform cookd_private.require(cookd_private.version_ok(p_version, 0) and p_id is not null);

  select version into current_version from cookd_private.grocery_lists
  where account_id = owner_id for update;
  perform cookd_private.require(coalesce(current_version, 0) = p_version, 'PT409', 'stale_version');

  if p_item is null or p_item = 'null'::jsonb then
    delete from cookd_private.grocery_items where account_id = owner_id and id = p_id;
    perform cookd_private.require(found, 'PT404', 'not_found');
  else
    perform cookd_private.require(
      cookd_private.fields(p_item, array['ingredientId', 'label', 'amount', 'unit'])
      and (p_item->'ingredientId' = 'null'::jsonb or cookd_private.uuid_ok(p_item->'ingredientId'))
      and cookd_private.text_ok(p_item->'label', 250, true)
      and (p_item->'amount' = 'null'::jsonb or cookd_private.number_ok(p_item->'amount', 1e12))
      and cookd_private.unit_ok(p_item->'unit')
    );
    linked_ingredient := (p_item->>'ingredientId')::uuid;
    perform cookd_private.require(linked_ingredient is null or exists (
      select 1 from cookd_private.ingredients where account_id = owner_id and id = linked_ingredient
    ), 'PT422', 'grocery_ingredient_unavailable');

    if current_version is null then
      insert into cookd_private.grocery_lists(account_id) values (owner_id);
    end if;
    insert into cookd_private.grocery_items(account_id, id, position, ingredient_id, label, amount, unit)
    values (owner_id, p_id, p_version + 1, linked_ingredient, cookd_private.trim_text(p_item->>'label'),
      (p_item->>'amount')::double precision, p_item->>'unit')
    on conflict (account_id, id) do update set ingredient_id = excluded.ingredient_id,
      label = excluded.label, amount = excluded.amount, unit = excluded.unit;
  end if;

  return public.cookd_get_grocery_list();
end;
$$;

create function public.cookd_set_grocery_note(p_version bigint, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  current_version bigint;
begin
  perform cookd_private.require(cookd_private.version_ok(p_version, 0)
    and cookd_private.text_ok(to_jsonb(p_note), 20000));

  select version into current_version from cookd_private.grocery_lists
  where account_id = owner_id for update;
  perform cookd_private.require(coalesce(current_version, 0) = p_version, 'PT409', 'stale_version');

  insert into cookd_private.grocery_lists(account_id, version, note)
  values (owner_id, p_version + 1, cookd_private.trim_text(p_note))
  on conflict (account_id) do update set version = excluded.version, note = excluded.note;

  return public.cookd_get_grocery_list();
end;
$$;

revoke all on function public.cookd_set_grocery_note(bigint, text) from public, anon, authenticated;
grant execute on function public.cookd_set_grocery_note(bigint, text) to authenticated;
