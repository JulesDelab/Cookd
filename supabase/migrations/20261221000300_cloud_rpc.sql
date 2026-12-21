create function cookd_private.caller()
returns uuid language plpgsql stable set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
begin
  perform cookd_private.require(owner_id is not null, 'PT401', 'session_required');
  return owner_id;
end;
$$;

create function cookd_private.lock_account()
returns uuid language plpgsql set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
begin
  -- All mutations within a kitchen take this lock before reading versions.
  -- A preference edit and a conversion edit also see each other's changes.
  perform id from cookd_private.accounts where id = owner_id for update;
  perform cookd_private.require(found, 'PT404', 'not_found');
  return owner_id;
end;
$$;

create function public.cookd_account()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
begin
  insert into cookd_private.accounts(id) values (owner_id) on conflict do nothing;
  insert into cookd_private.preferences(account_id) values (owner_id) on conflict do nothing;
  insert into cookd_private.drafts(account_id) values (owner_id) on conflict do nothing;
  return owner_id;
end;
$$;

create function cookd_private.recipe_summary(p_row cookd_private.recipes)
returns jsonb language sql immutable strict set search_path = '' as $$
  select jsonb_build_object(
    'id', p_row.id, 'title', p_row.title, 'portions', p_row.portions,
    'description', p_row.description, 'favourite', p_row.favourite, 'tags', p_row.tags,
    'updatedAt', p_row.updated_at, 'version', p_row.version
  );
$$;

create function public.cookd_list_recipes(p_limit integer, p_updated_at bigint, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
begin
  perform cookd_private.require(p_limit between 1 and 51 and (p_updated_at is null) = (p_id is null));
  return (
    select coalesce(jsonb_agg(r.summary order by r.updated_at desc, r.id desc), '[]'::jsonb)
    from (
      select cookd_private.recipe_summary(recipe) as summary, recipe.updated_at, recipe.id
      from cookd_private.recipes recipe
      where recipe.account_id = owner_id and (p_id is null or (recipe.updated_at, recipe.id) < (p_updated_at, p_id))
      order by recipe.updated_at desc, recipe.id desc limit p_limit
    ) r
  );
end;
$$;

create function public.cookd_get_recipe(p_id uuid)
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

create function cookd_private.ingredient_json(p_row cookd_private.ingredients)
returns jsonb language sql stable strict set search_path = '' as $$
  select jsonb_build_object(
    'id', p_row.id, 'name', p_row.name, 'defaultUnit', p_row.default_unit,
    'packageAmount', p_row.package_amount, 'version', p_row.version, 'conversionRates', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'from', r.from_unit, 'to', r.to_unit, 'factor', r.factor
      ) order by r.from_unit, r.to_unit), '[]'::jsonb)
      from cookd_private.ingredient_rates r
      where r.account_id = p_row.account_id and r.ingredient_id = p_row.id
    )
  );
$$;

create function public.cookd_list_ingredients()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(cookd_private.ingredient_json(i) order by i.normalized_name, i.id), '[]'::jsonb)
  from cookd_private.ingredients i where i.account_id = cookd_private.caller();
$$;

create function public.cookd_write_ingredient(p_id uuid, p_version bigint, p_fields jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  current_row cookd_private.ingredients;
  proposed jsonb;
  measures jsonb;
  next_version bigint;
  object_id uuid;
begin
  if p_version is null then
    perform cookd_private.require(p_id is null);
    proposed := p_fields;
    perform cookd_private.validate_ingredient(proposed);
    object_id := (proposed->>'id')::uuid;
    perform cookd_private.require(not exists (
      select 1 from cookd_private.ingredients where account_id = owner_id and id = object_id
    ), 'PT409', 'stale_version');
    next_version := 1;
  else
    perform cookd_private.require(cookd_private.version_ok(p_version, 1));
    select * into current_row from cookd_private.ingredients where account_id = owner_id and id = p_id;
    perform cookd_private.require(found, 'PT404', 'not_found');
    perform cookd_private.require(current_row.version = p_version, 'PT409', 'stale_version');
    perform cookd_private.require(jsonb_typeof(p_fields) = 'object'
      and p_fields - array['name', 'defaultUnit', 'packageAmount', 'conversionRates'] = '{}'::jsonb);
    proposed := (cookd_private.ingredient_json(current_row) - 'version') || p_fields;
    perform cookd_private.validate_ingredient(proposed);
    object_id := p_id;
    next_version := p_version + 1;
  end if;
  select settings->'measures' into measures from cookd_private.preferences where account_id = owner_id;
  perform cookd_private.validate_conversions(proposed, measures);

  insert into cookd_private.ingredients(account_id, id, name, normalized_name, default_unit, package_amount, version)
  values (
    owner_id, object_id, proposed->>'name', cookd_private.normalized_name(proposed->>'name'),
    proposed->>'defaultUnit', (proposed->>'packageAmount')::double precision, next_version
  )
  on conflict(account_id, id) do update set
    name = excluded.name, normalized_name = excluded.normalized_name, default_unit = excluded.default_unit,
    package_amount = excluded.package_amount, version = excluded.version;
  delete from cookd_private.ingredient_rates where account_id = owner_id and ingredient_id = object_id;
  insert into cookd_private.ingredient_rates(account_id, ingredient_id, from_unit, to_unit, factor)
  select owner_id, object_id, r->>'from', r->>'to', (r->>'factor')::double precision
  from jsonb_array_elements(proposed->'conversionRates') r;
  return proposed || jsonb_build_object('version', next_version);
end;
$$;

create function public.cookd_get_preferences()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
  result jsonb;
begin
  select jsonb_build_object('version', version, 'preferences', settings) into result
  from cookd_private.preferences where account_id = owner_id;
  perform cookd_private.require(found, 'PT404', 'not_found');
  return result;
end;
$$;

create function public.cookd_put_preferences(p_version bigint, p_settings jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  stored_version bigint;
  ingredient cookd_private.ingredients;
begin
  perform cookd_private.require(cookd_private.version_ok(p_version, 1));
  select version into stored_version from cookd_private.preferences where account_id = owner_id;
  perform cookd_private.require(stored_version = p_version, 'PT409', 'stale_version');
  perform cookd_private.validate_preferences(p_settings);
  for ingredient in select * from cookd_private.ingredients where account_id = owner_id loop
    perform cookd_private.validate_conversions(cookd_private.ingredient_json(ingredient), p_settings->'measures');
  end loop;
  update cookd_private.preferences set version = p_version + 1, settings = p_settings where account_id = owner_id;
  return jsonb_build_object('version', p_version + 1, 'preferences', p_settings);
end;
$$;

create function public.cookd_get_draft()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
  stored cookd_private.drafts;
  draft jsonb;
begin
  select * into stored from cookd_private.drafts where account_id = owner_id;
  perform cookd_private.require(found, 'PT404', 'not_found');
  if stored.form is not null then
    draft := jsonb_build_object(
      'base', case when stored.recipe_id is not null
        then jsonb_build_object('recipeId', stored.recipe_id, 'version', stored.base_version) end,
      'form', stored.form || jsonb_build_object(
        'ingredients', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', id, 'ingredientId', coalesce(ingredient_id::text, ''), 'kind', kind, 'amount', amount, 'unit', unit
          ) order by position), '[]'::jsonb)
          from cookd_private.draft_lines where account_id = owner_id
        ),
        'steps', (
          select coalesce(jsonb_agg(jsonb_build_object('id', id, 'text', text) order by position), '[]'::jsonb)
          from cookd_private.draft_steps where account_id = owner_id
        )
      )
    );
  end if;
  return jsonb_build_object('revision', stored.revision, 'draft', draft);
end;
$$;

create function cookd_private.remove_draft_rows(p_owner uuid)
returns void language plpgsql set search_path = '' as $$
begin
  delete from cookd_private.draft_lines where account_id = p_owner;
  delete from cookd_private.draft_steps where account_id = p_owner;
end;
$$;

create function cookd_private.clear_draft(p_owner uuid)
returns void language plpgsql set search_path = '' as $$
begin
  perform cookd_private.remove_draft_rows(p_owner);
  update cookd_private.drafts set revision = revision + 1, form = null, recipe_id = null, base_version = null
  where account_id = p_owner;
end;
$$;

create function cookd_private.recipe_version(p_owner uuid, p_id uuid)
returns bigint language plpgsql stable set search_path = '' as $$
declare
  stored_version bigint;
begin
  select version into stored_version from cookd_private.recipes where account_id = p_owner and id = p_id;
  perform cookd_private.require(found, 'PT404', 'not_found');
  return stored_version;
end;
$$;

create function public.cookd_put_draft(p_revision bigint, p_recipe_id uuid, p_base_version bigint, p_form jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  stored cookd_private.drafts;
  object_id uuid;
  recipe_version bigint;
begin
  perform cookd_private.require(cookd_private.version_ok(p_revision, 0)
    and ((p_recipe_id is null and p_base_version is null)
      or (p_recipe_id is not null and cookd_private.version_ok(p_base_version, 1))));
  select * into stored from cookd_private.drafts where account_id = owner_id;
  perform cookd_private.require(stored.revision = p_revision, 'PT409', 'stale_version');
  perform cookd_private.validate_recipe(p_form, true);
  object_id := (p_form->>'id')::uuid;
  if p_recipe_id is not null then
    perform cookd_private.require(p_recipe_id = object_id);
    recipe_version := cookd_private.recipe_version(owner_id, p_recipe_id);
    perform cookd_private.require(recipe_version = p_base_version, 'PT409', 'stale_version');
  end if;
  perform cookd_private.require(stored.form is null or (
    (stored.form->>'id')::uuid = object_id and stored.recipe_id is not distinct from p_recipe_id
    and stored.base_version is not distinct from p_base_version
  ), 'PT409', 'stale_version');

  perform cookd_private.remove_draft_rows(owner_id);
  update cookd_private.drafts set
    revision = p_revision + 1, form = p_form - array['ingredients', 'steps'],
    recipe_id = p_recipe_id, base_version = p_base_version
  where account_id = owner_id;
  insert into cookd_private.draft_lines(account_id, id, position, ingredient_id, kind, amount, unit)
  select owner_id, (v->>'id')::uuid, pos, nullif(v->>'ingredientId', '')::uuid, v->>'kind', v->>'amount', v->>'unit'
  from jsonb_array_elements(p_form->'ingredients') with ordinality as rows(v, pos);
  insert into cookd_private.draft_steps(account_id, id, position, text)
  select owner_id, (v->>'id')::uuid, pos, v->>'text'
  from jsonb_array_elements(p_form->'steps') with ordinality as rows(v, pos);
  return public.cookd_get_draft();
exception when foreign_key_violation then
  raise sqlstate 'PT404' using message = 'not_found';
end;
$$;

create function public.cookd_discard_draft(p_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  stored_revision bigint;
begin
  perform cookd_private.require(cookd_private.version_ok(p_revision, 0));
  select revision into stored_revision from cookd_private.drafts where account_id = owner_id;
  perform cookd_private.require(stored_revision = p_revision, 'PT409', 'stale_version');
  perform cookd_private.clear_draft(owner_id);
  return jsonb_build_object('revision', p_revision + 1, 'draft', null);
end;
$$;

create function public.cookd_save_recipe(p_revision bigint, p_recipe_id uuid, p_base_version bigint, p_recipe jsonb)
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
  insert into cookd_private.recipes(account_id, id, title, portions, description, notes, source, favourite, tags, updated_at, version)
  values (owner_id, object_id, p_recipe->>'title', (p_recipe->>'portions')::double precision,
    p_recipe->>'description', p_recipe->>'notes', p_recipe->>'source', (p_recipe->>'favourite')::boolean,
    p_recipe->'tags', changed_at, next_version)
  on conflict(account_id, id) do update set
    title = excluded.title, portions = excluded.portions, description = excluded.description,
    notes = excluded.notes, source = excluded.source, favourite = excluded.favourite, tags = excluded.tags,
    updated_at = excluded.updated_at, version = excluded.version;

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

create function public.cookd_delete_recipe(p_id uuid, p_version bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
begin
  perform cookd_private.require(cookd_private.version_ok(p_version, 1));
  perform cookd_private.require(cookd_private.recipe_version(owner_id, p_id) = p_version, 'PT409', 'stale_version');
  perform cookd_private.require(not exists (
    select 1 from cookd_private.drafts where account_id = owner_id and recipe_id = p_id
  ), 'PT409', 'stale_version');
  delete from cookd_private.recipes where account_id = owner_id and id = p_id;
  return jsonb_build_object('deleted', true);
end;
$$;

revoke execute on all functions in schema cookd_private from public, anon, authenticated;

-- Keep the surface explicit even if the project grants default public-schema privileges.
revoke all on function public.cookd_account(),
  public.cookd_list_recipes(integer, bigint, uuid), public.cookd_get_recipe(uuid),
  public.cookd_list_ingredients(), public.cookd_write_ingredient(uuid, bigint, jsonb),
  public.cookd_get_preferences(), public.cookd_put_preferences(bigint, jsonb),
  public.cookd_get_draft(), public.cookd_put_draft(bigint, uuid, bigint, jsonb), public.cookd_discard_draft(bigint),
  public.cookd_save_recipe(bigint, uuid, bigint, jsonb), public.cookd_delete_recipe(uuid, bigint)
  from public, anon, authenticated;
grant execute on function public.cookd_account(),
  public.cookd_list_recipes(integer, bigint, uuid), public.cookd_get_recipe(uuid),
  public.cookd_list_ingredients(), public.cookd_write_ingredient(uuid, bigint, jsonb),
  public.cookd_get_preferences(), public.cookd_put_preferences(bigint, jsonb),
  public.cookd_get_draft(), public.cookd_put_draft(bigint, uuid, bigint, jsonb), public.cookd_discard_draft(bigint),
  public.cookd_save_recipe(bigint, uuid, bigint, jsonb), public.cookd_delete_recipe(uuid, bigint)
  to authenticated;
