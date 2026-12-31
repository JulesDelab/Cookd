create function public.cookd_delete_ingredient(p_id uuid, p_version bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  current_version bigint;
begin
  perform cookd_private.require(cookd_private.version_ok(p_version, 1));
  select version into current_version from cookd_private.ingredients
    where account_id = owner_id and id = p_id;
  perform cookd_private.require(found, 'PT404', 'not_found');
  perform cookd_private.require(current_version = p_version, 'PT409', 'stale_version');

  -- Pantry rows cascade and grocery links are nulled by their foreign keys.
  perform cookd_private.require(
    not exists (
      select 1 from cookd_private.pantry_items
      where account_id = owner_id and ingredient_id = p_id
    ) and not exists (
      select 1 from cookd_private.grocery_items
      where account_id = owner_id and ingredient_id = p_id
    ),
    'PT422', 'ingredient_in_use'
  );

  delete from cookd_private.ingredients where account_id = owner_id and id = p_id;
  return '{"deleted": true}'::jsonb;
exception when foreign_key_violation then
  raise sqlstate 'PT422' using message = 'ingredient_in_use';
end;
$$;

create function public.cookd_save_pantry_quantity(
  p_id uuid, p_version bigint, p_stock jsonb, p_ingredient_version bigint, p_fields jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved_ingredient jsonb;
begin
  if p_ingredient_version is null then
    perform cookd_private.require(p_version is null and (p_fields->>'id')::uuid = p_id);
    saved_ingredient := public.cookd_write_ingredient(null, null, p_fields);
  else
    perform cookd_private.require(cookd_private.fields(p_fields, array['conversionRates']));
    saved_ingredient := public.cookd_write_ingredient(p_id, p_ingredient_version, p_fields);
  end if;
  return jsonb_build_object(
    'stock', public.cookd_put_pantry(p_id, p_version, p_stock),
    'ingredient', saved_ingredient
  );
end;
$$;

create function public.cookd_save_grocery_quantity(
  p_version bigint, p_id uuid, p_item jsonb, p_ingredient_id uuid, p_ingredient_version bigint, p_rates jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_grocery_list(p_version, 'EDIT');
  saved_ingredient jsonb;
  next_version bigint;
begin
  perform cookd_private.require(exists (
    select 1 from cookd_private.grocery_items item
    where item.account_id = owner_id and item.id = p_id and (
      (item.ingredient_id = p_ingredient_id and p_item->>'ingredientId' = p_ingredient_id::text)
      or (item.recipe_id::text = p_item->>'recipeId' and exists (
        select 1 from cookd_private.recipe_ingredients line
        where line.account_id = owner_id and line.recipe_id = item.recipe_id
          and line.ingredient_id = p_ingredient_id and line.kind = 'amount'
      ))
    )
  ), 'PT422');
  saved_ingredient := public.cookd_write_ingredient(p_ingredient_id, p_ingredient_version,
    jsonb_build_object('conversionRates', p_rates));

  -- Changing an ingredient also increments the grocery list version.
  select version into next_version from cookd_private.grocery_lists where account_id = owner_id;
  return jsonb_build_object(
    'list', public.cookd_change_grocery_item(next_version, p_id, p_item),
    'ingredient', saved_ingredient
  );
end;
$$;

revoke all on function public.cookd_delete_ingredient(uuid, bigint),
  public.cookd_save_pantry_quantity(uuid, bigint, jsonb, bigint, jsonb),
  public.cookd_save_grocery_quantity(bigint, uuid, jsonb, uuid, bigint, jsonb)
from public, anon, authenticated;

grant execute on function public.cookd_delete_ingredient(uuid, bigint),
  public.cookd_save_pantry_quantity(uuid, bigint, jsonb, bigint, jsonb),
  public.cookd_save_grocery_quantity(bigint, uuid, jsonb, uuid, bigint, jsonb)
to authenticated;
