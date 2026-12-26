create function public.cookd_list_recipes(
  p_limit integer, p_updated_at bigint, p_id uuid, p_query text, p_favourites boolean
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
  query text := cookd_private.normalized_name(p_query);
begin
  perform cookd_private.require(p_limit between 1 and 51
    and (p_updated_at is null) = (p_id is null)
    and p_query is not null and length(p_query) <= 250 and p_favourites is not null);
  return (
    with page as (
      select recipe, recipe.updated_at, recipe.id
      from cookd_private.recipes recipe
      where recipe.account_id = owner_id
        and (p_id is null or (recipe.updated_at, recipe.id) < (p_updated_at, p_id))
        and (not p_favourites or recipe.favourite)
        and (query = ''
          or strpos(cookd_private.normalized_name(concat_ws(' ', recipe.title, recipe.description, recipe.tags::text)), query) > 0
          or exists (
            select 1
            from cookd_private.recipe_ingredients line
            join cookd_private.ingredients ingredient
              on ingredient.account_id = line.account_id and ingredient.id = line.ingredient_id
            where line.account_id = owner_id and line.recipe_id = recipe.id
              and strpos(ingredient.normalized_name, query) > 0
          ))
      order by recipe.updated_at desc, recipe.id desc
      limit p_limit
    )
    select coalesce(jsonb_agg(cookd_private.recipe_summary(page.recipe) || jsonb_build_object(
      'ingredientCount', ingredients.total,
      'ingredientPreview', to_jsonb(coalesce(ingredients.ids[1:3], '{}'::uuid[]))
    ) order by page.updated_at desc, page.id desc), '[]'::jsonb)
    from page
    cross join lateral (
      select count(*) as total, array_agg(line.ingredient_id order by line.position) as ids
      from cookd_private.recipe_ingredients line
      where line.account_id = owner_id and line.recipe_id = page.id
    ) ingredients
  );
end;
$$;

revoke all on function public.cookd_list_recipes(integer, bigint, uuid, text, boolean) from public, anon;
grant execute on function public.cookd_list_recipes(integer, bigint, uuid, text, boolean) to authenticated;
