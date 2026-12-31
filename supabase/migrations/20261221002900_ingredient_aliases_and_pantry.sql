alter table cookd_private.ingredients
  add column aliases text[] not null default '{}';

create function cookd_private.ingredient_name_key(value text)
returns text language sql immutable strict set search_path = '' as $$
  select regexp_replace(cookd_private.recipe_search_text(value),
    '([[:alpha:]]{2})[sx]( |$)', '\1\2', 'g');
$$;

revoke execute on function cookd_private.ingredient_name_key(text) from public, anon, authenticated;

create or replace function cookd_private.validate_ingredient(p_ingredient jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare
  rate jsonb;
  alias jsonb;
  pair text;
  pairs text[] := '{}';
begin
  perform cookd_private.require(cookd_private.fields(p_ingredient - 'aliases',
    array['id', 'name', 'defaultUnit', 'packageAmount', 'conversionRates'])
    and cookd_private.uuid_ok(p_ingredient->'id')
    and cookd_private.text_ok(p_ingredient->'name', 250, true)
    and cookd_private.trim_text(p_ingredient->>'name') = p_ingredient->>'name'
    and cookd_private.normalized_name(p_ingredient->>'name') <> ''
    and p_ingredient->>'defaultUnit' in ('g', 'ml', 'piece')
    and (p_ingredient->'packageAmount' = 'null'::jsonb or cookd_private.number_ok(p_ingredient->'packageAmount', 1e12))
    and cookd_private.array_ok(p_ingredient->'conversionRates', 0, 100));
  if p_ingredient ? 'aliases' then
    perform cookd_private.require(cookd_private.array_ok(p_ingredient->'aliases', 0, 100));
    for alias in select value from jsonb_array_elements(p_ingredient->'aliases') loop
      perform cookd_private.require(cookd_private.text_ok(alias, 250, true)
        and cookd_private.trim_text(alias #>> '{}') = (alias #>> '{}')
        and cookd_private.ingredient_name_key(alias #>> '{}') <> '');
    end loop;
  end if;
  for rate in select value from jsonb_array_elements(p_ingredient->'conversionRates') loop
    perform cookd_private.require(cookd_private.fields(rate, array['from', 'to', 'factor'])
      and cookd_private.unit_ok(rate->'from') and cookd_private.unit_ok(rate->'to')
      and rate->>'from' <> rate->>'to' and cookd_private.number_ok(rate->'factor', 1e18));
    pair := least(rate->>'from', rate->>'to') || ':' || greatest(rate->>'from', rate->>'to');
    perform cookd_private.require(not (pair = any(pairs)));
    pairs := array_append(pairs, pair);
  end loop;
end;
$$;

create or replace function cookd_private.ingredient_json(p_row cookd_private.ingredients)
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
  ) || case when cardinality(p_row.aliases) > 0 then jsonb_build_object('aliases', p_row.aliases)
    else '{}'::jsonb end;
$$;

create or replace function public.cookd_write_ingredient(p_id uuid, p_version bigint, p_fields jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  current_row cookd_private.ingredients;
  proposed jsonb;
  measures jsonb;
  next_version bigint;
  object_id uuid;
  alias_names text[];
  alias_keys text[];
  name_key text;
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
      and p_fields - array['name', 'defaultUnit', 'packageAmount', 'conversionRates', 'aliases'] = '{}'::jsonb);
    proposed := (cookd_private.ingredient_json(current_row) - 'version') || p_fields;
    perform cookd_private.validate_ingredient(proposed);
    object_id := p_id;
    next_version := p_version + 1;
  end if;
  alias_names := array(select jsonb_array_elements_text(proposed->'aliases'));
  alias_keys := array(select cookd_private.ingredient_name_key(alias) from unnest(alias_names) alias);
  name_key := cookd_private.ingredient_name_key(proposed->>'name');
  perform cookd_private.require(
    not (name_key = any(alias_keys))
    and cardinality(alias_keys) = (select count(distinct key) from unnest(alias_keys) key)
    and not exists (
      select 1 from cookd_private.ingredients i
      where i.account_id = owner_id and i.id <> object_id
        and (cookd_private.ingredient_name_key(i.name) = any(alias_keys)
          or exists (
            select 1 from unnest(i.aliases) alias
            where cookd_private.ingredient_name_key(alias) = any(array_append(alias_keys, name_key))
          ))
    ), 'PT422', 'ingredient_alias_taken');

  select settings->'measures' into measures from cookd_private.preferences where account_id = owner_id;
  perform cookd_private.validate_conversions(proposed, measures);

  insert into cookd_private.ingredients(account_id, id, name, normalized_name, default_unit, package_amount, version, aliases)
  values (
    owner_id, object_id, proposed->>'name', cookd_private.normalized_name(proposed->>'name'),
    proposed->>'defaultUnit', (proposed->>'packageAmount')::double precision, next_version, alias_names
  )
  on conflict(account_id, id) do update set
    name = excluded.name, normalized_name = excluded.normalized_name, default_unit = excluded.default_unit,
    package_amount = excluded.package_amount, version = excluded.version, aliases = excluded.aliases;
  delete from cookd_private.ingredient_rates where account_id = owner_id and ingredient_id = object_id;
  insert into cookd_private.ingredient_rates(account_id, ingredient_id, from_unit, to_unit, factor)
  select owner_id, object_id, r->>'from', r->>'to', (r->>'factor')::double precision
  from jsonb_array_elements(proposed->'conversionRates') r;
  if cardinality(alias_names) = 0 then proposed := proposed - 'aliases'; end if;
  return proposed || jsonb_build_object('version', next_version);
end;
$$;

create or replace function public.cookd_resolve_pasted_ingredients(p_fields jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  proposed jsonb;
  current_row cookd_private.ingredients;
  result jsonb := '[]'::jsonb;
begin
  perform cookd_private.require(jsonb_typeof(p_fields) = 'array');
  perform cookd_private.require(jsonb_array_length(p_fields) between 1 and 500);
  for proposed in select jsonb_array_elements(p_fields) loop
    perform cookd_private.validate_ingredient(proposed);
    select * into current_row from cookd_private.ingredients
      where account_id = owner_id
        and (cookd_private.recipe_search_text(name) = cookd_private.recipe_search_text(proposed->>'name')
          or exists (
            select 1 from unnest(aliases) alias
            where cookd_private.ingredient_name_key(alias) = cookd_private.ingredient_name_key(proposed->>'name')
          ))
      order by (cookd_private.recipe_search_text(name) = cookd_private.recipe_search_text(proposed->>'name')) desc, id
      limit 1;
    if found then
      result := result || jsonb_build_array(cookd_private.ingredient_json(current_row));
    else
      result := result || jsonb_build_array(public.cookd_write_ingredient(null, null, proposed));
    end if;
  end loop;
  return result;
end;
$$;

create or replace function public.cookd_list_recipes_by_title(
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
          or strpos(cookd_private.recipe_search_text(concat_ws(' ', recipe.title, recipe.notes)), query) > 0
          or exists (
            select 1
            from cookd_private.recipe_ingredients line
            join cookd_private.ingredients ingredient
              on ingredient.account_id = line.account_id and ingredient.id = line.ingredient_id
            where line.account_id = owner_id and line.recipe_id = recipe.id
              and (strpos(cookd_private.recipe_search_text(ingredient.name), query) > 0
                or exists (
                  select 1 from unnest(ingredient.aliases) alias
                  where strpos(cookd_private.ingredient_name_key(alias), cookd_private.ingredient_name_key(p_query)) > 0
                ))
          ))
      order by recipe.title collate cookd_private.recipe_title_fr, recipe.id
      limit p_limit
    )
    select coalesce(jsonb_agg(cookd_private.recipe_summary(page.recipe) || jsonb_build_object(
      'notesPreview', left(split_part(replace((page.recipe).notes, E'\r\n', E'\n'), E'\n\n', 1), 20000),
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

alter table cookd_private.pantry_items
  add column in_stock boolean check (mode = 'measured' or in_stock is null),
  add column added_version bigint;

update cookd_private.pantry_items set added_version = version;
alter table cookd_private.pantry_items alter column added_version set not null;

create or replace function cookd_private.pantry_json(p_row cookd_private.pantry_items)
returns jsonb language sql stable strict set search_path = '' as $$
  select jsonb_build_object('ingredientId', p_row.ingredient_id, 'version', p_row.version, 'mode', p_row.mode)
    || case when p_row.mode = 'availability' then jsonb_build_object('availability', p_row.availability)
       else jsonb_build_object('quantities', (
         select jsonb_agg(jsonb_build_object('unit', unit, 'amount', amount) order by position)
         from cookd_private.pantry_quantities
         where account_id = p_row.account_id and ingredient_id = p_row.ingredient_id
       )) end
    || case when p_row.in_stock is not null then jsonb_build_object('inStock', p_row.in_stock)
       else '{}'::jsonb end;
$$;

create or replace function public.cookd_get_pantry()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(cookd_private.pantry_json(p) order by p.added_version), '[]'::jsonb)
  from cookd_private.pantry_items p where p.account_id = cookd_private.caller();
$$;

create or replace function public.cookd_put_pantry(p_id uuid, p_version bigint, p_stock jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  current_version bigint;
  item jsonb;
  saved cookd_private.pantry_items;
  next_version bigint;
begin
  perform cookd_private.require(exists (
    select 1 from cookd_private.ingredients where account_id = owner_id and id = p_id
  ), 'PT404', 'not_found');
  select version into current_version from cookd_private.pantry_items
    where account_id = owner_id and ingredient_id = p_id;
  perform cookd_private.require(current_version is not distinct from p_version, 'PT409', 'stale_version');

  if p_stock->>'mode' = 'measured' then
    perform cookd_private.require(cookd_private.fields(p_stock - 'inStock', array['mode', 'quantities'])
      and (not (p_stock ? 'inStock') or jsonb_typeof(p_stock->'inStock') = 'boolean')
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

  next_version := nextval('cookd_private.planning_version');
  insert into cookd_private.pantry_items(
    account_id, ingredient_id, version, mode, availability, in_stock, added_version
  )
  values (owner_id, p_id, next_version, p_stock->>'mode', p_stock->>'availability',
    (p_stock->>'inStock')::boolean, next_version)
  on conflict (account_id, ingredient_id) do update set
    version = excluded.version, mode = excluded.mode, availability = excluded.availability, in_stock = excluded.in_stock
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
