-- Versions never repeat when a pantry item is deleted and tracked again.
create sequence cookd_private.planning_version maxvalue 9007199254740991;

create table cookd_private.pantry_items (
  account_id uuid not null,
  ingredient_id uuid not null,
  version bigint not null,
  mode text not null check (mode in ('measured', 'availability')),
  availability text check (availability in ('available', 'low', 'unavailable', 'unknown')),
  check ((mode = 'availability') = (availability is not null)),
  primary key (account_id, ingredient_id),
  foreign key (account_id, ingredient_id) references cookd_private.ingredients(account_id, id) on delete cascade
);

create table cookd_private.pantry_quantities (
  account_id uuid not null,
  ingredient_id uuid not null,
  position integer not null check (position between 1 and 500),
  unit cookd_private.unit not null,
  amount double precision check (amount >= 0 and amount <= 1e12),
  primary key (account_id, ingredient_id, position),
  foreign key (account_id, ingredient_id) references cookd_private.pantry_items(account_id, ingredient_id) on delete cascade
);

create table cookd_private.cooking_sessions (
  account_id uuid not null,
  recipe_id uuid not null,
  version bigint not null,
  included_in_shopping boolean not null,
  portions double precision check (portions > 0 and portions <= 1e9),
  ingredient_id uuid,
  target_amount double precision check (target_amount > 0 and target_amount <= 1e12),
  target_unit cookd_private.unit,
  input_draft jsonb check (jsonb_typeof(input_draft) = 'object'),
  draft_ingredient_id uuid,
  check (
    (portions is not null and ingredient_id is null and target_amount is null and target_unit is null)
    or (portions is null and ingredient_id is not null and target_amount is not null and target_unit is not null)
  ),
  primary key (account_id, recipe_id),
  foreign key (account_id, recipe_id) references cookd_private.recipes(account_id, id) on delete cascade,
  foreign key (account_id, ingredient_id) references cookd_private.ingredients(account_id, id),
  foreign key (account_id, draft_ingredient_id) references cookd_private.ingredients(account_id, id)
);
create index cooking_sessions_by_ingredient on cookd_private.cooking_sessions(account_id, ingredient_id);
create index cooking_sessions_by_draft_ingredient on cookd_private.cooking_sessions(account_id, draft_ingredient_id);

create table cookd_private.shopping_checks (
  account_id uuid not null,
  ingredient_id uuid not null,
  unit cookd_private.unit not null,
  primary key (account_id, ingredient_id, unit),
  foreign key (account_id, ingredient_id) references cookd_private.ingredients(account_id, id) on delete cascade
);

do $$
declare
  table_name text;
begin
  foreach table_name in array array['pantry_items', 'pantry_quantities', 'cooking_sessions', 'shopping_checks'] loop
    execute format('alter table cookd_private.%I enable row level security', table_name);
    execute format('revoke all on cookd_private.%I from public, anon, authenticated', table_name);
    execute format('create policy read_own on cookd_private.%I for select to authenticated
      using (account_id = (select auth.uid()))', table_name);
  end loop;
end;
$$;

create function cookd_private.pantry_json(p_row cookd_private.pantry_items)
returns jsonb language sql stable strict set search_path = '' as $$
  select jsonb_build_object('ingredientId', p_row.ingredient_id, 'version', p_row.version, 'mode', p_row.mode)
    || case when p_row.mode = 'availability' then jsonb_build_object('availability', p_row.availability)
       else jsonb_build_object('quantities', (
         select jsonb_agg(jsonb_build_object('unit', unit, 'amount', amount) order by position)
         from cookd_private.pantry_quantities
         where account_id = p_row.account_id and ingredient_id = p_row.ingredient_id
       )) end;
$$;

create function public.cookd_get_pantry()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(cookd_private.pantry_json(p) order by p.ingredient_id), '[]'::jsonb)
  from cookd_private.pantry_items p where p.account_id = cookd_private.caller();
$$;

create function public.cookd_put_pantry(p_id uuid, p_version bigint, p_stock jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  current_version bigint;
  item jsonb;
  saved cookd_private.pantry_items;
begin
  perform cookd_private.require(exists (
    select 1 from cookd_private.ingredients where account_id = owner_id and id = p_id
  ), 'PT404', 'not_found');
  select version into current_version from cookd_private.pantry_items
    where account_id = owner_id and ingredient_id = p_id;
  perform cookd_private.require(current_version is not distinct from p_version, 'PT409', 'stale_version');

  if p_stock->>'mode' = 'measured' then
    perform cookd_private.require(cookd_private.fields(p_stock, array['mode', 'quantities'])
      and cookd_private.array_ok(p_stock->'quantities', 1, 500));
    for item in select value from jsonb_array_elements(p_stock->'quantities') loop
      perform cookd_private.require(cookd_private.fields(item, array['amount', 'unit'])
        and cookd_private.unit_ok(item->'unit')
        and (item->'amount' in ('null'::jsonb, '0'::jsonb) or cookd_private.number_ok(item->'amount', 1e12)));
    end loop;
  else
    perform cookd_private.require(cookd_private.fields(p_stock, array['mode', 'availability'])
      and p_stock->>'mode' = 'availability'
      and p_stock->>'availability' in ('available', 'low', 'unavailable', 'unknown'));
  end if;

  insert into cookd_private.pantry_items(account_id, ingredient_id, version, mode, availability)
  values (owner_id, p_id, nextval('cookd_private.planning_version'), p_stock->>'mode', p_stock->>'availability')
  on conflict (account_id, ingredient_id) do update set
    version = excluded.version, mode = excluded.mode, availability = excluded.availability
  returning * into saved;
  delete from cookd_private.pantry_quantities where account_id = owner_id and ingredient_id = p_id;
  if saved.mode = 'measured' then
    insert into cookd_private.pantry_quantities(account_id, ingredient_id, position, unit, amount)
    select owner_id, p_id, q.position, q.value->>'unit', (q.value->>'amount')::double precision
    from jsonb_array_elements(p_stock->'quantities') with ordinality as q(value, position);
  end if;
  return cookd_private.pantry_json(saved);
end;
$$;

create function public.cookd_delete_pantry(p_id uuid, p_version bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  current_version bigint;
begin
  perform cookd_private.require(cookd_private.version_ok(p_version, 1));
  select version into current_version from cookd_private.pantry_items
    where account_id = owner_id and ingredient_id = p_id;
  perform cookd_private.require(found, 'PT404', 'not_found');
  perform cookd_private.require(current_version = p_version, 'PT409', 'stale_version');
  delete from cookd_private.pantry_items where account_id = owner_id and ingredient_id = p_id;
  return '{"deleted": true}'::jsonb;
end;
$$;

create function cookd_private.session_json(p_row cookd_private.cooking_sessions)
returns jsonb language sql immutable strict set search_path = '' as $$
  select jsonb_build_object(
    'recipeId', p_row.recipe_id, 'version', p_row.version,
    'includedInShopping', p_row.included_in_shopping, 'inputDraft', p_row.input_draft,
    'scaling', case when p_row.portions is not null then
      jsonb_build_object('method', 'portions', 'portions', p_row.portions)
    else jsonb_build_object('method', 'ingredient', 'ingredientId', p_row.ingredient_id,
      'target', jsonb_build_object('amount', p_row.target_amount, 'unit', p_row.target_unit)) end
  );
$$;

create function public.cookd_put_cooking_session(p_id uuid, p_version bigint, p_session jsonb)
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
  perform cookd_private.require(cookd_private.fields(p_session, array['includedInShopping', 'scaling', 'inputDraft'])
    and jsonb_typeof(p_session->'includedInShopping') = 'boolean');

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
    -- to exclude that session or save unfinished input while they correct it.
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

  insert into cookd_private.cooking_sessions(account_id, recipe_id, version, included_in_shopping,
    portions, ingredient_id, target_amount, target_unit, input_draft, draft_ingredient_id)
  values (owner_id, p_id, nextval('cookd_private.planning_version'), (p_session->>'includedInShopping')::boolean,
    (scaling->>'portions')::double precision, anchor, (target->>'amount')::double precision, target->>'unit', draft, draft_anchor)
  on conflict (account_id, recipe_id) do update set
    version = excluded.version, included_in_shopping = excluded.included_in_shopping,
    portions = excluded.portions, ingredient_id = excluded.ingredient_id, target_amount = excluded.target_amount,
    target_unit = excluded.target_unit, input_draft = excluded.input_draft, draft_ingredient_id = excluded.draft_ingredient_id
  returning * into saved;
  return cookd_private.session_json(saved);
end;
$$;

create function public.cookd_put_shopping_check(p_id uuid, p_unit text, p_checked boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
begin
  perform cookd_private.require(cookd_private.unit_ok(to_jsonb(p_unit)) and p_checked is not null);
  perform cookd_private.require(exists (
    select 1 from cookd_private.ingredients where account_id = owner_id and id = p_id
  ), 'PT404', 'not_found');
  if p_checked then
    insert into cookd_private.shopping_checks values (owner_id, p_id, p_unit) on conflict do nothing;
  else
    delete from cookd_private.shopping_checks where account_id = owner_id and ingredient_id = p_id and unit = p_unit;
  end if;
  return jsonb_build_object('ingredientId', p_id, 'unit', p_unit, 'checked', p_checked);
end;
$$;

create function public.cookd_get_shopping()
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
      select coalesce(jsonb_agg(jsonb_build_object('ingredientId', c.ingredient_id, 'unit', c.unit)
        order by c.ingredient_id, c.unit), '[]'::jsonb)
      from cookd_private.shopping_checks c where c.account_id = owner_id
    ),
    'pantry', public.cookd_get_pantry(),
    'ingredients', public.cookd_list_ingredients(),
    'settings', public.cookd_get_preferences()
  );
end;
$$;

revoke execute on function cookd_private.pantry_json(cookd_private.pantry_items),
  cookd_private.session_json(cookd_private.cooking_sessions) from public, anon, authenticated;
revoke execute on function public.cookd_get_pantry(), public.cookd_put_pantry(uuid, bigint, jsonb),
  public.cookd_delete_pantry(uuid, bigint), public.cookd_put_cooking_session(uuid, bigint, jsonb),
  public.cookd_get_shopping(), public.cookd_put_shopping_check(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.cookd_get_pantry(), public.cookd_put_pantry(uuid, bigint, jsonb),
  public.cookd_delete_pantry(uuid, bigint), public.cookd_put_cooking_session(uuid, bigint, jsonb),
  public.cookd_get_shopping(), public.cookd_put_shopping_check(uuid, text, boolean) to authenticated;
