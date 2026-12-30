create or replace function cookd_private.session_json(p_row cookd_private.cooking_sessions)
returns jsonb language sql immutable strict set search_path = '' as $$
  select jsonb_build_object(
    'recipeId', p_row.recipe_id, 'version', p_row.version,
    'inputDraft', p_row.input_draft,
    'scaling', case when p_row.portions is not null then
      jsonb_build_object('method', 'portions', 'portions', p_row.portions)
    else jsonb_build_object('method', 'ingredient', 'ingredientId', p_row.ingredient_id,
      'target', jsonb_build_object('amount', p_row.target_amount, 'unit', p_row.target_unit)) end
  );
$$;

create or replace function public.cookd_put_cooking_session(p_id uuid, p_version bigint, p_session jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  current_row cookd_private.cooking_sessions;
  saved cookd_private.cooking_sessions;
  scaling jsonb := p_session->'scaling';
  draft jsonb := nullif(p_session->'inputDraft', 'null'::jsonb);
  target jsonb := scaling->'target';
  anchor uuid;
  draft_anchor uuid;
begin
  perform cookd_private.require(exists (
    select 1 from cookd_private.recipes where account_id = owner_id and id = p_id
  ), 'PT404', 'not_found');
  select * into current_row from cookd_private.cooking_sessions
    where account_id = owner_id and recipe_id = p_id;
  perform cookd_private.require(current_row.version is not distinct from p_version, 'PT409', 'stale_version');
  perform cookd_private.require(cookd_private.fields(p_session, array['scaling', 'inputDraft']));

  if scaling->>'method' = 'portions' then
    perform cookd_private.require(cookd_private.fields(scaling, array['method', 'portions'])
      and cookd_private.number_ok(scaling->'portions', 1e9));
  else
    perform cookd_private.require(cookd_private.fields(scaling, array['method', 'ingredientId', 'target'])
      and scaling->>'method' = 'ingredient' and cookd_private.uuid_ok(scaling->'ingredientId')
      and cookd_private.fields(target, array['amount', 'unit'])
      and cookd_private.number_ok(target->'amount', 1e12) and cookd_private.unit_ok(target->'unit'));
    anchor := (scaling->>'ingredientId')::uuid;
    -- An edited recipe can invalidate a previously saved anchor. Allow the cook
    -- to save unfinished input while they correct it.
    if scaling is distinct from cookd_private.session_json(current_row)->'scaling' then
      perform cookd_private.require(exists (
        select 1 from cookd_private.recipe_ingredients
        where account_id = owner_id and recipe_id = p_id and ingredient_id = anchor and kind = 'amount'
      ), 'PT422', 'invalid_scaling_anchor');
    end if;
  end if;

  if draft is not null then
    perform cookd_private.require(cookd_private.fields(draft, array['method', 'portions', 'ingredientId', 'amount', 'unit'])
      and draft->>'method' in ('portions', 'ingredient')
      and cookd_private.text_ok(draft->'portions', 250) and cookd_private.text_ok(draft->'amount', 250)
      and (draft->'ingredientId' = '""'::jsonb or cookd_private.uuid_ok(draft->'ingredientId'))
      and cookd_private.unit_ok(draft->'unit'));
    draft_anchor := nullif(draft->>'ingredientId', '')::uuid;
    perform cookd_private.require(draft_anchor is null or exists (
      select 1 from cookd_private.ingredients where account_id = owner_id and id = draft_anchor
    ), 'PT404', 'not_found');
  end if;

  insert into cookd_private.cooking_sessions(account_id, recipe_id, version,
    portions, ingredient_id, target_amount, target_unit, input_draft, draft_ingredient_id)
  values (owner_id, p_id, nextval('cookd_private.planning_version'),
    (scaling->>'portions')::double precision, anchor, (target->>'amount')::double precision, target->>'unit', draft, draft_anchor)
  on conflict (account_id, recipe_id) do update set
    version = excluded.version,
    portions = excluded.portions, ingredient_id = excluded.ingredient_id, target_amount = excluded.target_amount,
    target_unit = excluded.target_unit, input_draft = excluded.input_draft, draft_ingredient_id = excluded.draft_ingredient_id
  returning * into saved;
  return cookd_private.session_json(saved);
end;
$$;

alter table cookd_private.cooking_sessions drop column included_in_shopping;
