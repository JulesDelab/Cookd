-- Legacy checks have no record of the quantities they confirmed.
alter table cookd_private.shopping_checks add column result jsonb;

drop function public.cookd_put_shopping_check(uuid, text, boolean);

create function public.cookd_set_shopping_check(p_id uuid, p_unit text, p_result jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
begin
  perform cookd_private.require(cookd_private.unit_ok(to_jsonb(p_unit)));
  perform cookd_private.require(exists (
    select 1 from cookd_private.ingredients where account_id = owner_id and id = p_id
  ), 'PT404', 'not_found');

  if p_result is null or p_result = 'null'::jsonb then
    delete from cookd_private.shopping_checks
      where account_id = owner_id and ingredient_id = p_id and unit = p_unit;
  else
    perform cookd_private.require(
      cookd_private.fields(p_result, array['required', 'shortage', 'stockKnown', 'purchaseCount'])
      and (p_result->'required' = '0'::jsonb or cookd_private.number_ok(p_result->'required', 1e12))
      and (p_result->'shortage' = '0'::jsonb or cookd_private.number_ok(p_result->'shortage', 1e12))
      and jsonb_typeof(p_result->'stockKnown') = 'boolean'
      and (p_result->'purchaseCount' in ('null'::jsonb, '0'::jsonb)
        or cookd_private.number_ok(p_result->'purchaseCount', 1.7976931348623157e308))
    );
    insert into cookd_private.shopping_checks (account_id, ingredient_id, unit, result)
      values (owner_id, p_id, p_unit, p_result)
      on conflict (account_id, ingredient_id, unit) do update set result = excluded.result;
  end if;

  return jsonb_build_object('ingredientId', p_id, 'unit', p_unit, 'checked',
    p_result is not null and p_result <> 'null'::jsonb);
end;
$$;

revoke all on function public.cookd_set_shopping_check(uuid, text, jsonb) from public, anon;
grant execute on function public.cookd_set_shopping_check(uuid, text, jsonb) to authenticated;

create or replace function public.cookd_get_shopping()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
begin
  return jsonb_build_object(
    'sessions', (
      select coalesce(jsonb_agg(cookd_private.session_json(s) order by s.recipe_id), '[]'::jsonb)
      from cookd_private.cooking_sessions s where s.account_id = owner_id
    ),
    'recipes', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'title', r.title, 'portions', r.portions, 'status', 'ready', 'ingredients', (
          select jsonb_agg(jsonb_build_object(
            'id', l.id, 'ingredientId', l.ingredient_id, 'kind', l.kind, 'amount', l.amount, 'unit', coalesce(l.unit, 'g')
          ) order by l.position)
          from cookd_private.recipe_ingredients l where l.account_id = owner_id and l.recipe_id = r.id
        )
      ) order by r.updated_at desc, r.id desc), '[]'::jsonb)
      from cookd_private.cooking_sessions s
      join cookd_private.recipes r on (r.account_id, r.id) = (s.account_id, s.recipe_id)
      where s.account_id = owner_id and s.included_in_shopping
    ),
    'checks', (
      select coalesce(jsonb_agg(jsonb_build_object('ingredientId', c.ingredient_id, 'unit', c.unit,
        'result', c.result) order by c.ingredient_id, c.unit), '[]'::jsonb)
      from cookd_private.shopping_checks c where c.account_id = owner_id and c.result is not null
    ),
    'pantry', public.cookd_get_pantry(),
    'ingredients', public.cookd_list_ingredients(),
    'settings', public.cookd_get_preferences()
  );
end;
$$;
