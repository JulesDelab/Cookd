create function cookd_private.grocery_check_identity(p_owner uuid, p_id uuid, p_line_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select case when i.recipe_id is null
    then jsonb_build_array(coalesce(i.ingredient_id::text, ''), i.label)
    else jsonb_build_array(i.recipe_id, l.ingredient_id, l.kind)
  end
  from cookd_private.grocery_items i
  left join cookd_private.recipe_ingredients l
    on (l.account_id, l.recipe_id, l.id) = (i.account_id, i.recipe_id, p_line_id)
  where i.account_id = p_owner and i.id = p_id
    and ((i.recipe_id is null and p_line_id is null) or l.id is not null);
$$;

-- Existing checks recorded the full quantity, which was the amount to buy.
update cookd_private.grocery_lists l
set version = version + 1, checks = (
  select coalesce(jsonb_object_agg(key, jsonb_build_object(
    'identity', cookd_private.grocery_check_identity(l.account_id,
      split_part(key, ':', 1)::uuid, nullif(split_part(key, ':', 2), '')::uuid),
    'amount', value->-2,
    'unit', case when value->-2 <> 'null'::jsonb then value->-1 end
  )), '{}'::jsonb)
  from jsonb_each(cookd_private.matching_grocery_checks(l.account_id, l.checks))
)
where checks <> '{}'::jsonb;

drop function public.cookd_set_grocery_check(bigint, uuid, uuid, boolean);
drop function public.cookd_set_grocery_state(bigint, text);

-- The Worker calculates deductions with the same conversions as the kitchen.
-- Return all inputs to that calculation in a single database snapshot.
create or replace function public.cookd_get_grocery_list()
returns jsonb language sql stable security definer set search_path = '' set extra_float_digits = 3 as $$
  with owner as (select cookd_private.caller() as account_id),
  items as (
    select i.* from cookd_private.grocery_items i join owner using (account_id)
  ),
  linked as (
    select ingredient_id as id from items where ingredient_id is not null
    union
    select l.ingredient_id from items i
    join cookd_private.recipe_ingredients l
      on (l.account_id, l.recipe_id) = (i.account_id, i.recipe_id)
    where l.kind = 'amount'
  )
  select jsonb_build_object(
    'version', coalesce(l.version, 0),
    'note', coalesce(l.note, ''),
    'state', coalesce(l.state, 'EDIT'),
    'checks', coalesce(l.checks, '{}'::jsonb),
    'settings', public.cookd_get_preferences(),
    'pantry', coalesce((
      select jsonb_agg(cookd_private.pantry_json(p))
      from cookd_private.pantry_items p
      where p.account_id = l.account_id and p.ingredient_id in (select id from linked)
    ), '[]'::jsonb),
    'ingredients', coalesce((
      select jsonb_agg(cookd_private.ingredient_json(ingredient))
      from cookd_private.ingredients ingredient
      where ingredient.account_id = l.account_id and ingredient.id in (select id from linked)
    ), '[]'::jsonb),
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
      from items i
      left join cookd_private.recipes r on (r.account_id, r.id) = (i.account_id, i.recipe_id)
    ), '[]'::jsonb)
  )
  from owner
  left join cookd_private.grocery_lists l using (account_id);
$$;

drop function cookd_private.matching_grocery_checks(uuid, jsonb);

create function cookd_private.keep_grocery_checks(p_checks jsonb, p_keep text[])
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
  from jsonb_each(p_checks) where key = any(p_keep);
$$;

create function public.cookd_set_grocery_state(p_version bigint, p_state text, p_keep text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_grocery_list(p_version);
begin
  perform cookd_private.require(p_state in ('EDIT', 'READY') and p_keep is not null);
  insert into cookd_private.grocery_lists as l (account_id, version, state)
  values (owner_id, p_version + 1, p_state)
  on conflict (account_id) do update set version = excluded.version, state = excluded.state,
    checks = cookd_private.keep_grocery_checks(l.checks, p_keep)
  where l.state <> p_state or (p_state = 'READY' and l.checks <> cookd_private.keep_grocery_checks(l.checks, p_keep));
  return public.cookd_get_grocery_list();
end;
$$;

create function public.cookd_set_grocery_check(
  p_version bigint, p_id uuid, p_line_id uuid, p_checked boolean, p_amount jsonb, p_keep text[]
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_grocery_list(p_version, 'READY');
  required jsonb := cookd_private.grocery_requirement(owner_id, p_id, p_line_id);
  check_key text := concat_ws(':', p_id, p_line_id);
  amount jsonb := coalesce(p_amount, 'null'::jsonb);
  purchase jsonb;
begin
  perform cookd_private.require(required is not null, 'PT404', 'not_found');
  perform cookd_private.require(p_checked is not null and p_keep is not null
    and (amount in ('null'::jsonb, '0'::jsonb) or cookd_private.number_ok(amount, 1e24))
    and (amount = 'null'::jsonb) = (required->-2 = 'null'::jsonb));
  purchase := jsonb_build_object(
    'identity', cookd_private.grocery_check_identity(owner_id, p_id, p_line_id),
    'amount', amount,
    'unit', case when amount not in ('null'::jsonb, '0'::jsonb) then required->-1 end
  );
  update cookd_private.grocery_lists set version = version + 1,
    checks = case when p_checked then cookd_private.keep_grocery_checks(checks, p_keep)
      || jsonb_build_object(check_key, purchase)
      else cookd_private.keep_grocery_checks(checks, p_keep) - check_key end
  where account_id = owner_id;
  return public.cookd_get_grocery_list();
end;
$$;

create function public.cookd_prune_grocery_checks(p_version bigint, p_keep text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_grocery_list(p_version, 'READY');
begin
  perform cookd_private.require(p_keep is not null);
  update cookd_private.grocery_lists set version = version + 1,
    checks = cookd_private.keep_grocery_checks(checks, p_keep)
  where account_id = owner_id and checks <> cookd_private.keep_grocery_checks(checks, p_keep);
  return public.cookd_get_grocery_list();
end;
$$;

create function public.cookd_set_grocery_deductions(p_version bigint, p_subtract boolean, p_keep text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_grocery_list(p_version, 'READY');
  current_settings jsonb := public.cookd_get_preferences();
  settings jsonb := current_settings->'preferences';
  list_version bigint;
begin
  perform cookd_private.require(p_subtract is not null and p_keep is not null);
  if settings->'subtractPantry' <> to_jsonb(p_subtract) then
    perform public.cookd_put_preferences((current_settings->>'version')::bigint,
      jsonb_set(settings, '{subtractPantry}', to_jsonb(p_subtract)));
  end if;
  select version into list_version from cookd_private.grocery_lists where account_id = owner_id;
  return public.cookd_prune_grocery_checks(list_version, p_keep);
end;
$$;

-- All purchase inputs participate in the same version guard as list writes.
create function cookd_private.bump_grocery_supply_version()
returns trigger language plpgsql set search_path = '' as $$
begin
  update cookd_private.grocery_lists set version = version + 1
  where account_id = coalesce(new.account_id, old.account_id);
  return null;
end;
$$;

create trigger bump_grocery_pantry_version after insert or update or delete on cookd_private.pantry_items
for each row execute function cookd_private.bump_grocery_supply_version();

create trigger bump_grocery_preferences_version after update of settings on cookd_private.preferences
for each row when (
  old.settings->'subtractPantry' is distinct from new.settings->'subtractPantry'
  or old.settings->'measures' is distinct from new.settings->'measures'
) execute function cookd_private.bump_grocery_supply_version();

-- Conversion-rate writes also update the ingredient version in the same transaction.
create trigger bump_grocery_ingredient_version after update of version on cookd_private.ingredients
for each row when (old.version is distinct from new.version)
execute function cookd_private.bump_grocery_supply_version();

revoke all on function cookd_private.grocery_check_identity(uuid, uuid, uuid),
  cookd_private.keep_grocery_checks(jsonb, text[]), cookd_private.bump_grocery_supply_version()
from public, anon, authenticated;

revoke all on function public.cookd_set_grocery_state(bigint, text, text[]),
  public.cookd_set_grocery_check(bigint, uuid, uuid, boolean, jsonb, text[]),
  public.cookd_prune_grocery_checks(bigint, text[]),
  public.cookd_set_grocery_deductions(bigint, boolean, text[])
from public, anon, authenticated;

grant execute on function public.cookd_set_grocery_state(bigint, text, text[]),
  public.cookd_set_grocery_check(bigint, uuid, uuid, boolean, jsonb, text[]),
  public.cookd_prune_grocery_checks(bigint, text[]),
  public.cookd_set_grocery_deductions(bigint, boolean, text[])
to authenticated;
