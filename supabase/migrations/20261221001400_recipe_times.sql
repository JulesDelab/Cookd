alter table cookd_private.recipes
  add column prep_minutes integer check (prep_minutes >= 0),
  add column cook_minutes integer check (cook_minutes >= 0);

create or replace function cookd_private.validate_recipe(p_form jsonb, p_raw boolean)
returns void language plpgsql immutable set search_path = '' as $$
declare
  item jsonb;
  tag text;
  time_field text;
  time_value jsonb;
  ids uuid[];
  ingredient_ids uuid[] := '{}';
begin
  perform cookd_private.require(jsonb_typeof(p_form) = 'object');
  perform cookd_private.require(cookd_private.fields(p_form - array['prepMinutes', 'cookMinutes'],
    array['id', 'title', 'portions', 'description', 'notes', 'source', 'favourite', 'tags', 'ingredients', 'steps']));
  perform cookd_private.require(
    cookd_private.uuid_ok(p_form->'id')
    and cookd_private.text_ok(p_form->'title', 250, not p_raw)
    and cookd_private.text_ok(p_form->'description', 20000)
    and cookd_private.text_ok(p_form->'notes', 20000)
    and cookd_private.text_ok(p_form->'source', 20000)
    and jsonb_typeof(p_form->'favourite') = 'boolean'
    and cookd_private.array_ok(p_form->'ingredients', case when p_raw then 0 else 1 end, 500)
    and cookd_private.array_ok(p_form->'steps', case when p_raw then 0 else 1 end, 500)
  );

  foreach time_field in array array['prepMinutes', 'cookMinutes'] loop
    if p_form ? time_field then
      time_value := p_form->time_field;
      perform cookd_private.require(case
        when p_raw then cookd_private.text_ok(time_value, 250)
        when time_value = 'null'::jsonb then true
        when jsonb_typeof(time_value) = 'number'
          then time_value::numeric between 0 and 2147483647
            and trunc(time_value::numeric) = time_value::numeric
        else false end);
    end if;
  end loop;

  if p_raw then
    perform cookd_private.require(cookd_private.text_ok(p_form->'tags', 25200)
      and cookd_private.text_ok(p_form->'portions', 250));
  else
    perform cookd_private.require(cookd_private.number_ok(p_form->'portions', 1e9)
      and cookd_private.array_ok(p_form->'tags', 0, 100)
      and cookd_private.trim_text(p_form->>'title') = p_form->>'title');
    for item in select value from jsonb_array_elements(p_form->'tags') loop
      tag := item #>> '{}';
      perform cookd_private.require(cookd_private.text_ok(item, 250, true)
        and cookd_private.trim_text(tag) = tag);
    end loop;
  end if;

  ids := '{}';
  for item in select value from jsonb_array_elements(p_form->'ingredients') loop
    perform cookd_private.require(cookd_private.fields(item, array['id', 'ingredientId', 'kind', 'amount', 'unit'])
      and cookd_private.uuid_ok(item->'id')
      and (item->>'kind') in ('amount', 'taste'));
    perform cookd_private.require(not ((item->>'id')::uuid = any(ids)));
    ids := array_append(ids, (item->>'id')::uuid);
    if p_raw then
      perform cookd_private.require((item->'ingredientId' = '""'::jsonb or cookd_private.uuid_ok(item->'ingredientId'))
        and cookd_private.text_ok(item->'amount', 250) and cookd_private.unit_ok(item->'unit'));
    else
      perform cookd_private.require(cookd_private.uuid_ok(item->'ingredientId') and (
        (item->>'kind' = 'taste' and item->'amount' = 'null'::jsonb and item->'unit' = 'null'::jsonb)
        or (item->>'kind' = 'amount' and cookd_private.number_ok(item->'amount', 1e12)
          and cookd_private.unit_ok(item->'unit'))
      ));
      perform cookd_private.require(not ((item->>'ingredientId')::uuid = any(ingredient_ids)));
      ingredient_ids := array_append(ingredient_ids, (item->>'ingredientId')::uuid);
    end if;
  end loop;

  ids := '{}';
  for item in select value from jsonb_array_elements(p_form->'steps') loop
    perform cookd_private.require(cookd_private.fields(item, array['id', 'text'])
      and cookd_private.uuid_ok(item->'id') and cookd_private.text_ok(item->'text', 20000, not p_raw));
    perform cookd_private.require(not ((item->>'id')::uuid = any(ids)));
    ids := array_append(ids, (item->>'id')::uuid);
  end loop;
end;
$$;

create or replace function public.cookd_get_recipe(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
  recipe cookd_private.recipes;
begin
  select * into recipe from cookd_private.recipes where account_id = owner_id and id = p_id;
  perform cookd_private.require(found, 'PT404', 'not_found');
  return cookd_private.recipe_summary(recipe) || jsonb_strip_nulls(jsonb_build_object(
    'prepMinutes', recipe.prep_minutes, 'cookMinutes', recipe.cook_minutes
  )) || jsonb_build_object(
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

create or replace function public.cookd_save_recipe(p_revision bigint, p_recipe_id uuid, p_base_version bigint, p_recipe jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  stored cookd_private.drafts;
  object_id uuid;
  current_version bigint;
  next_version bigint;
  changed_at bigint;
begin
  perform cookd_private.require(cookd_private.version_ok(p_revision, 0)
    and ((p_recipe_id is null and p_base_version is null)
      or (p_recipe_id is not null and cookd_private.version_ok(p_base_version, 1))));
  select * into stored from cookd_private.drafts where account_id = owner_id;
  perform cookd_private.require(stored.revision = p_revision, 'PT409', 'stale_version');
  perform cookd_private.validate_recipe(p_recipe, false);
  object_id := (p_recipe->>'id')::uuid;

  if p_recipe_id is not null then
    perform cookd_private.require(p_recipe_id = object_id);
    current_version := cookd_private.recipe_version(owner_id, p_recipe_id);
    perform cookd_private.require(current_version = p_base_version, 'PT409', 'stale_version');
  else
    perform cookd_private.require(not exists (
      select 1 from cookd_private.recipes where account_id = owner_id and id = object_id
    ), 'PT409', 'stale_version');
  end if;
  perform cookd_private.require(stored.form is not null and (
    (stored.form->>'id')::uuid = object_id and stored.recipe_id is not distinct from p_recipe_id
    and stored.base_version is not distinct from p_base_version
  ), 'PT409', 'stale_version');

  changed_at := floor(extract(epoch from clock_timestamp()) * 1000);
  next_version := coalesce(p_base_version, 0) + 1;
  insert into cookd_private.recipes as current_recipe
    (account_id, id, title, portions, description, notes, source, favourite, tags,
      updated_at, version, prep_minutes, cook_minutes)
  values (owner_id, object_id, p_recipe->>'title', (p_recipe->>'portions')::double precision,
    p_recipe->>'description', p_recipe->>'notes', p_recipe->>'source', (p_recipe->>'favourite')::boolean,
    p_recipe->'tags', changed_at, next_version,
    (p_recipe->>'prepMinutes')::numeric::integer, (p_recipe->>'cookMinutes')::numeric::integer)
  on conflict(account_id, id) do update set
    title = excluded.title, portions = excluded.portions, description = excluded.description,
    notes = excluded.notes, source = excluded.source, favourite = excluded.favourite, tags = excluded.tags,
    updated_at = excluded.updated_at, version = excluded.version,
    prep_minutes = case when p_recipe ? 'prepMinutes' then excluded.prep_minutes else current_recipe.prep_minutes end,
    cook_minutes = case when p_recipe ? 'cookMinutes' then excluded.cook_minutes else current_recipe.cook_minutes end;

  delete from cookd_private.recipe_ingredients where account_id = owner_id and recipe_id = object_id;
  delete from cookd_private.recipe_steps where account_id = owner_id and recipe_id = object_id;
  insert into cookd_private.recipe_ingredients(account_id, recipe_id, id, position, ingredient_id, kind, amount, unit)
  select owner_id, object_id, (v->>'id')::uuid, pos, (v->>'ingredientId')::uuid, v->>'kind',
    (v->>'amount')::double precision, v->>'unit'
  from jsonb_array_elements(p_recipe->'ingredients') with ordinality as rows(v, pos);
  insert into cookd_private.recipe_steps(account_id, recipe_id, id, position, text)
  select owner_id, object_id, (v->>'id')::uuid, pos, v->>'text'
  from jsonb_array_elements(p_recipe->'steps') with ordinality as rows(v, pos);

  perform cookd_private.clear_draft(owner_id);
  return jsonb_build_object('revision', p_revision + 1, 'recipe', public.cookd_get_recipe(object_id));
exception when foreign_key_violation then
  raise sqlstate 'PT404' using message = 'not_found';
end;
$$;
