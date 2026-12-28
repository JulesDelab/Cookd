create or replace function cookd_private.recipe_summary(p_row cookd_private.recipes)
returns jsonb language sql immutable strict set search_path = '' as $$
  select jsonb_build_object(
    'id', p_row.id, 'title', p_row.title, 'portions', p_row.portions,
    'description', p_row.description, 'favourite', p_row.favourite, 'tags', p_row.tags,
    'updatedAt', p_row.updated_at, 'version', p_row.version
  ) || jsonb_strip_nulls(jsonb_build_object(
    'prepMinutes', p_row.prep_minutes, 'cookMinutes', p_row.cook_minutes
  ));
$$;

create or replace function public.cookd_get_recipe(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
  recipe cookd_private.recipes;
begin
  select * into recipe from cookd_private.recipes where account_id = owner_id and id = p_id;
  perform cookd_private.require(found, 'PT404', 'not_found');
  return cookd_private.recipe_summary(recipe) || jsonb_build_object(
    'notes', recipe.notes, 'source', recipe.source,
    'ingredients', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', id, 'ingredientId', ingredient_id, 'kind', kind, 'amount', amount, 'unit', unit
      ) order by position), '[]'::jsonb)
      from cookd_private.recipe_ingredients where account_id = owner_id and recipe_id = p_id
    ),
    'steps', (
      select coalesce(jsonb_agg(jsonb_build_object('id', id, 'text', text) order by position), '[]'::jsonb)
      from cookd_private.recipe_steps where account_id = owner_id and recipe_id = p_id
    )
  );
end;
$$;
