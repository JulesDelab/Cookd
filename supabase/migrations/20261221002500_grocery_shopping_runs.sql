alter table cookd_private.grocery_lists
  add column shopping_run_id uuid not null default gen_random_uuid();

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
    'shoppingRunId', l.shopping_run_id,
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


create function public.cookd_finish_grocery_shopping(p_version bigint, p_shopping_run_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_grocery_list(p_version);
begin
  update cookd_private.grocery_lists
  set version = version + 1, state = 'EDIT', checks = '{}'::jsonb,
    shopping_run_id = gen_random_uuid()
  where account_id = owner_id and state = 'READY' and shopping_run_id = p_shopping_run_id;
  perform cookd_private.require(found, 'PT409', 'stale_version');
  return public.cookd_get_grocery_list();
end;
$$;

revoke all on function public.cookd_finish_grocery_shopping(bigint, uuid)
from public, anon, authenticated;
grant execute on function public.cookd_finish_grocery_shopping(bigint, uuid) to authenticated;
