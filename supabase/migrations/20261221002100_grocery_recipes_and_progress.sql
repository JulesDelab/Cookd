alter table cookd_private.grocery_lists
  add column state text not null default 'EDIT' check (state in ('EDIT', 'READY')),
  add column checks jsonb not null default '{}'::jsonb;

alter table cookd_private.grocery_items
  alter column label drop not null,
  alter column unit drop not null,
  add column source text check (length(source) between 1 and 20000),
  add column recipe_id uuid,
  add column scale double precision,
  add foreign key (account_id, recipe_id) references cookd_private.recipes(account_id, id)
    on delete cascade,
  add check (
    (recipe_id is null and scale is null and label is not null and unit is not null)
    or (recipe_id is not null and scale is not null and scale > 0 and scale <= 1e12
      and ingredient_id is null and label is null and amount is null and unit is null and source is null)
  );

create index grocery_items_by_recipe on cookd_private.grocery_items(account_id, recipe_id)
  where recipe_id is not null;

-- Recipe rows use the saved recipe. Its version also invalidates open list snapshots.
create function cookd_private.bump_grocery_recipe_version()
returns trigger language plpgsql set search_path = '' as $$
begin
  update cookd_private.grocery_lists set version = version + 1
  where account_id = new.account_id and exists (
    select 1 from cookd_private.grocery_items
    where account_id = new.account_id and recipe_id = new.id
  );
  return null;
end;
$$;

create trigger bump_grocery_recipe_version
after update of version on cookd_private.recipes
for each row when (old.version is distinct from new.version)
execute function cookd_private.bump_grocery_recipe_version();

create function cookd_private.lock_grocery_list(p_version bigint, p_state text default null)
returns uuid language plpgsql set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  current_version bigint;
  current_state text;
begin
  perform cookd_private.require(cookd_private.version_ok(p_version, 0));
  select version, state into current_version, current_state from cookd_private.grocery_lists
  where account_id = owner_id for update;
  perform cookd_private.require(coalesce(current_version, 0) = p_version, 'PT409', 'stale_version');
  perform cookd_private.require(p_state is null or coalesce(current_state, 'EDIT') = p_state);
  return owner_id;
end;
$$;

-- Match by row and line, and keep the required amount in its saved unit.
-- Use the full stored values even when two amounts round to the same display.
create function cookd_private.grocery_requirement(p_owner uuid, p_id uuid, p_line_id uuid)
returns jsonb language sql stable set search_path = '' set extra_float_digits = 3 as $$
  select case when i.recipe_id is null then
    jsonb_build_array(i.ingredient_id, lower(i.label), i.amount, i.unit)
  else
    jsonb_build_array(i.recipe_id, l.ingredient_id, l.kind,
      (l.amount::text)::numeric * (i.scale::text)::numeric, l.unit)
  end
  from cookd_private.grocery_items i
  left join cookd_private.recipe_ingredients l
    on (l.account_id, l.recipe_id, l.id) = (i.account_id, i.recipe_id, p_line_id)
  where i.account_id = p_owner and i.id = p_id
    and ((i.recipe_id is null and p_line_id is null) or l.id is not null);
$$;

create function cookd_private.matching_grocery_checks(p_owner uuid, p_checks jsonb)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
  from jsonb_each(p_checks)
  where value = cookd_private.grocery_requirement(p_owner,
    split_part(key, ':', 1)::uuid, nullif(split_part(key, ':', 2), '')::uuid);
$$;

create or replace function public.cookd_get_grocery_list()
returns jsonb language sql stable security definer set search_path = '' set extra_float_digits = 3 as $$
  select jsonb_build_object(
    'version', coalesce(l.version, 0),
    'note', coalesce(l.note, ''),
    'state', coalesce(l.state, 'EDIT'),
    'checked', array(select jsonb_object_keys(cookd_private.matching_grocery_checks(l.account_id, l.checks))
      order by 1),
    'items', coalesce((
      select jsonb_agg((case when i.recipe_id is null then
        jsonb_build_object('id', i.id, 'ingredientId', i.ingredient_id, 'label', i.label,
          'amount', i.amount, 'unit', i.unit)
        || case when i.source is null then '{}'::jsonb else jsonb_build_object('source', i.source) end
      else
        jsonb_build_object('id', i.id, 'recipeId', i.recipe_id, 'scale', i.scale, 'recipe',
          jsonb_build_object('title', r.title, 'portions', r.portions, 'ingredients', (
            select jsonb_agg(jsonb_build_object('id', line.id, 'ingredientId', line.ingredient_id,
              'kind', line.kind, 'amount', line.amount, 'unit', line.unit, 'name', ingredient.name)
              order by line.position)
            from cookd_private.recipe_ingredients line
            join cookd_private.ingredients ingredient
              on (ingredient.account_id, ingredient.id) = (line.account_id, line.ingredient_id)
            where line.account_id = r.account_id and line.recipe_id = r.id
          )))
      end) order by i.position, i.id)
      from cookd_private.grocery_items i
      left join cookd_private.recipes r on (r.account_id, r.id) = (i.account_id, i.recipe_id)
      where i.account_id = l.account_id
    ), '[]'::jsonb)
  )
  from (select cookd_private.caller() as account_id) owner
  left join cookd_private.grocery_lists l using (account_id);
$$;

create function cookd_private.write_grocery_item(p_owner uuid, p_position bigint, p_id uuid, p_item jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  linked_ingredient uuid;
  linked_recipe uuid;
begin
  if p_item ? 'recipeId' then
    perform cookd_private.require(
      cookd_private.fields(p_item, array['recipeId', 'scale'])
      and cookd_private.uuid_ok(p_item->'recipeId')
      and cookd_private.number_ok(p_item->'scale', 1e12));
    linked_recipe := (p_item->>'recipeId')::uuid;
    perform cookd_private.require(exists (
      select 1 from cookd_private.recipes where account_id = p_owner and id = linked_recipe
    ), 'PT404', 'not_found');
  else
    perform cookd_private.require(
      cookd_private.fields(p_item - 'source', array['ingredientId', 'label', 'amount', 'unit'])
      and (p_item->'ingredientId' = 'null'::jsonb or cookd_private.uuid_ok(p_item->'ingredientId'))
      and cookd_private.text_ok(p_item->'label', 250, true)
      and (p_item->'amount' = 'null'::jsonb or cookd_private.number_ok(p_item->'amount', 1e12))
      and cookd_private.unit_ok(p_item->'unit')
      and (not (p_item ? 'source') or cookd_private.text_ok(p_item->'source', 20000, true)));
    linked_ingredient := (p_item->>'ingredientId')::uuid;
    perform cookd_private.require(linked_ingredient is null or exists (
      select 1 from cookd_private.ingredients where account_id = p_owner and id = linked_ingredient
    ), 'PT422', 'grocery_ingredient_unavailable');
  end if;

  insert into cookd_private.grocery_lists(account_id) values (p_owner) on conflict do nothing;
  insert into cookd_private.grocery_items(
    account_id, id, position, ingredient_id, label, amount, unit, source, recipe_id, scale
  ) values (
    p_owner, p_id, p_position, linked_ingredient, cookd_private.trim_text(p_item->>'label'),
    (p_item->>'amount')::double precision, p_item->>'unit', p_item->>'source',
    linked_recipe, (p_item->>'scale')::double precision
  )
  on conflict (account_id, id) do update set ingredient_id = excluded.ingredient_id,
    label = excluded.label, amount = excluded.amount, unit = excluded.unit, source = excluded.source,
    recipe_id = excluded.recipe_id, scale = excluded.scale;
end;
$$;

create or replace function public.cookd_change_grocery_item(p_version bigint, p_id uuid, p_item jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_grocery_list(p_version, 'EDIT');
begin
  perform cookd_private.require(p_id is not null);
  if p_item is null or p_item = 'null'::jsonb then
    delete from cookd_private.grocery_items where account_id = owner_id and id = p_id;
    perform cookd_private.require(found, 'PT404', 'not_found');
  else
    perform cookd_private.write_grocery_item(owner_id, p_version + 1, p_id, p_item);
  end if;
  return public.cookd_get_grocery_list();
end;
$$;

create function public.cookd_paste_grocery_items(p_version bigint, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_grocery_list(p_version, 'EDIT');
  item jsonb;
  item_id uuid;
  item_position bigint := p_version;
begin
  perform cookd_private.require(cookd_private.array_ok(p_items, 1, 500));
  for item in select value from jsonb_array_elements(p_items) loop
    perform cookd_private.require(cookd_private.uuid_ok(item->'id') and not (item ? 'recipeId'));
    item_id := (item->>'id')::uuid;
    perform cookd_private.require(not exists (
      select 1 from cookd_private.grocery_items where account_id = owner_id and id = item_id
    ));
    item_position := item_position + 1;
    perform cookd_private.write_grocery_item(owner_id, item_position, item_id, item - 'id');
  end loop;
  return public.cookd_get_grocery_list();
end;
$$;

create or replace function public.cookd_set_grocery_order(p_version bigint, p_item_ids uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_grocery_list(p_version, 'EDIT');
  current_ids uuid[];
  matched_count bigint;
begin
  select coalesce(array_agg(id order by position, id), '{}'::uuid[]),
    count(*) filter (where id = any(p_item_ids))
  into current_ids, matched_count
  from cookd_private.grocery_items where account_id = owner_id;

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

create or replace function public.cookd_set_grocery_note(p_version bigint, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_grocery_list(p_version, 'EDIT');
begin
  perform cookd_private.require(cookd_private.text_ok(to_jsonb(p_note), 20000));
  insert into cookd_private.grocery_lists(account_id, version, note)
  values (owner_id, p_version + 1, cookd_private.trim_text(p_note))
  on conflict (account_id) do update set version = excluded.version, note = excluded.note;
  return public.cookd_get_grocery_list();
end;
$$;

create function public.cookd_set_grocery_state(p_version bigint, p_state text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_grocery_list(p_version);
begin
  perform cookd_private.require(p_state in ('EDIT', 'READY'));
  insert into cookd_private.grocery_lists as l (account_id, version, state)
  values (owner_id, p_version + 1, p_state)
  on conflict (account_id) do update set version = excluded.version, state = excluded.state,
    checks = case when p_state = 'READY' then cookd_private.matching_grocery_checks(owner_id, l.checks)
      else l.checks end
  where l.state <> p_state;
  return public.cookd_get_grocery_list();
end;
$$;

create function public.cookd_set_grocery_check(p_version bigint, p_id uuid, p_line_id uuid, p_checked boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_grocery_list(p_version, 'READY');
  required jsonb := cookd_private.grocery_requirement(owner_id, p_id, p_line_id);
  check_key text := concat_ws(':', p_id, p_line_id);
begin
  perform cookd_private.require(p_checked is not null);
  perform cookd_private.require(required is not null, 'PT404', 'not_found');
  update cookd_private.grocery_lists set version = version + 1,
    checks = case when p_checked then checks || jsonb_build_object(check_key, required)
      else checks - check_key end
  where account_id = owner_id;
  return public.cookd_get_grocery_list();
end;
$$;

revoke all on function cookd_private.bump_grocery_recipe_version(),
  cookd_private.lock_grocery_list(bigint, text),
  cookd_private.grocery_requirement(uuid, uuid, uuid),
  cookd_private.matching_grocery_checks(uuid, jsonb),
  cookd_private.write_grocery_item(uuid, bigint, uuid, jsonb)
from public, anon, authenticated;

revoke all on function public.cookd_paste_grocery_items(bigint, jsonb),
  public.cookd_set_grocery_state(bigint, text),
  public.cookd_set_grocery_check(bigint, uuid, uuid, boolean)
from public, anon, authenticated;

grant execute on function public.cookd_paste_grocery_items(bigint, jsonb),
  public.cookd_set_grocery_state(bigint, text),
  public.cookd_set_grocery_check(bigint, uuid, uuid, boolean)
to authenticated;
