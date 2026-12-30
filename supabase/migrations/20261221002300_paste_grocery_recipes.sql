create index recipes_by_paste_title on cookd_private.recipes
  (account_id, cookd_private.recipe_search_text(title));

create or replace function public.cookd_paste_grocery_items(p_version bigint, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_grocery_list(p_version, 'EDIT');
  item jsonb;
  item_id uuid;
  item_position bigint := p_version;
  candidate jsonb;
  title_key text;
  recipe_ids uuid[];
begin
  perform cookd_private.require(cookd_private.array_ok(p_items, 1, 500));
  for item in select value from jsonb_array_elements(p_items) loop
    perform cookd_private.require(cookd_private.uuid_ok(item->'id') and not (item ? 'recipeId'));
    item_id := (item->>'id')::uuid;
    perform cookd_private.require(not exists (
      select 1 from cookd_private.grocery_items where account_id = owner_id and id = item_id
    ));

    if item ? 'recipeMatch' then
      candidate := item->'recipeMatch';
      item := item - 'recipeMatch';
      perform cookd_private.require(
        cookd_private.fields(candidate, array['title', 'source'])
        and cookd_private.text_ok(candidate->'title', 250, true)
        and cookd_private.text_ok(candidate->'source', 20000, true)
      );
      title_key := cookd_private.recipe_search_text(candidate->>'title');
      recipe_ids := array(
        select id from cookd_private.recipes
        where account_id = owner_id and title_key <> ''
          and cookd_private.recipe_search_text(title) = title_key
        limit 2
      );
      if cardinality(recipe_ids) = 1 and not exists (
        select 1 from cookd_private.ingredients
        where account_id = owner_id and cookd_private.recipe_search_text(name) = title_key
      ) then
        item := jsonb_build_object('id', item_id, 'recipeId', recipe_ids[1], 'scale', 1);
      elsif cardinality(recipe_ids) > 0 then
        -- Keep duplicate titles and names shared by recipes and ingredients editable.
        item := item || jsonb_build_object('ingredientId', null, 'label', candidate->>'title',
          'amount', null, 'unit', 'piece', 'source', candidate->>'source');
      end if;
    end if;

    item_position := item_position + 1;
    perform cookd_private.write_grocery_item(owner_id, item_position, item_id, item - 'id');
  end loop;
  return public.cookd_get_grocery_list();
end;
$$;
