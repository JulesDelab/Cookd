create collation cookd_private.recipe_title_fr (
  provider = icu, locale = 'fr-CA-u-ks-level1', deterministic = false
);

create index recipes_by_title on cookd_private.recipes
  (account_id, title collate cookd_private.recipe_title_fr, id);

create function cookd_private.recipe_search_text(value text)
returns text language sql immutable strict set search_path = '' as $$
  select cookd_private.normalized_name(replace(replace(replace(replace(value, 'Œ', 'oe'), 'œ', 'oe'), 'Æ', 'ae'), 'æ', 'ae'))
$$;

create function public.cookd_list_recipes_by_title(
  p_limit integer, p_after_title text, p_id uuid, p_query text, p_favourites boolean
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
  query text := cookd_private.recipe_search_text(p_query);
begin
  perform cookd_private.require(p_limit between 1 and 51
    and (p_after_title is null) = (p_id is null)
    and (p_after_title is null or length(p_after_title) between 1 and 250)
    and p_query is not null and length(p_query) <= 250 and p_favourites is not null);
  return (
    with page as (
      select recipe, recipe.title, recipe.id
      from cookd_private.recipes recipe
      where recipe.account_id = owner_id
        and (p_id is null or (recipe.title collate cookd_private.recipe_title_fr, recipe.id) > (p_after_title, p_id))
        and (not p_favourites or recipe.favourite)
        and (query = ''
          or strpos(cookd_private.recipe_search_text(concat_ws(' ', recipe.title, recipe.description, recipe.tags::text)), query) > 0
          or exists (
            select 1
            from cookd_private.recipe_ingredients line
            join cookd_private.ingredients ingredient
              on ingredient.account_id = line.account_id and ingredient.id = line.ingredient_id
            where line.account_id = owner_id and line.recipe_id = recipe.id
              and strpos(cookd_private.recipe_search_text(ingredient.name), query) > 0
          ))
      order by recipe.title collate cookd_private.recipe_title_fr, recipe.id
      limit p_limit
    )
    select coalesce(jsonb_agg(cookd_private.recipe_summary(page.recipe) || jsonb_build_object(
      'ingredientCount', ingredients.total,
      'ingredientPreview', to_jsonb(coalesce(ingredients.ids[1:3], '{}'::uuid[]))
    ) order by page.title collate cookd_private.recipe_title_fr, page.id), '[]'::jsonb)
    from page
    cross join lateral (
      select count(*) as total, array_agg(line.ingredient_id order by line.position) as ids
      from cookd_private.recipe_ingredients line
      where line.account_id = owner_id and line.recipe_id = page.id
    ) ingredients
  );
end;
$$;

revoke all on function public.cookd_list_recipes_by_title(integer, text, uuid, text, boolean) from public, anon;
grant execute on function public.cookd_list_recipes_by_title(integer, text, uuid, text, boolean) to authenticated;
