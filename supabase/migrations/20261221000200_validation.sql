-- Database-side checks also apply when clients call a mutation RPC directly.
create function cookd_private.require(p_ok boolean, p_code text default 'PT422', p_message text default 'invalid_input')
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_ok is not true then
    raise exception using errcode = p_code, message = p_message;
  end if;
end;
$$;

create function cookd_private.trim_text(p_value text)
returns text language sql immutable strict set search_path = '' as $$
  select btrim(p_value, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
$$;

create function cookd_private.text_ok(p_value jsonb, p_max integer, p_nonempty boolean default false)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_value) = 'string'
    and length(p_value #>> '{}') + length(regexp_replace(p_value #>> '{}', U&'[^\+010000-\+10FFFF]', '', 'g')) <= p_max
    and (not p_nonempty or cookd_private.trim_text(p_value #>> '{}') <> '');
$$;

create function cookd_private.number_ok(p_value jsonb, p_max numeric)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_value) = 'number'
    then p_value::numeric > 0 and p_value::numeric <= p_max else false end;
$$;

create function cookd_private.fields(p_value jsonb, p_keys text[])
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_value) = 'object'
    then p_value ?& p_keys and p_value - p_keys = '{}'::jsonb else false end;
$$;

create function cookd_private.array_ok(p_value jsonb, p_min integer, p_max integer)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_value) = 'array'
    then jsonb_array_length(p_value) between p_min and p_max else false end;
$$;

create function cookd_private.uuid_ok(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~*
    '^(00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$';
$$;

create function cookd_private.version_ok(p_value bigint, p_min integer)
returns boolean language sql immutable set search_path = '' as $$
  select p_value between p_min and 9007199254740991;
$$;

create function cookd_private.unit_ok(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select (p_value #>> '{}') in ('g', 'ml', 'piece', 'cup', 'tbsp', 'tsp', 'package');
$$;

create function cookd_private.validate_recipe(p_form jsonb, p_raw boolean)
returns void language plpgsql immutable set search_path = '' as $$
declare
  item jsonb;
  tag text;
  ids uuid[];
  ingredient_ids uuid[] := '{}';
begin
  perform cookd_private.require(cookd_private.fields(p_form,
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

create function cookd_private.normalized_name(p_value text)
returns text language sql immutable strict set search_path = '' as $$
  select btrim(regexp_replace(lower(regexp_replace(normalize(p_value, NFKD),
    U&'[\0300-\036F]', '', 'g') collate pg_catalog."und-x-icu"), '[^[:alnum:]]+', ' ', 'g'));
$$;

create function cookd_private.validate_ingredient(p_ingredient jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare
  rate jsonb;
  pair text;
  pairs text[] := '{}';
begin
  perform cookd_private.require(cookd_private.fields(p_ingredient,
    array['id', 'name', 'defaultUnit', 'packageAmount', 'conversionRates'])
    and cookd_private.uuid_ok(p_ingredient->'id')
    and cookd_private.text_ok(p_ingredient->'name', 250, true)
    and cookd_private.trim_text(p_ingredient->>'name') = p_ingredient->>'name'
    and cookd_private.normalized_name(p_ingredient->>'name') <> ''
    and p_ingredient->>'defaultUnit' in ('g', 'ml', 'piece')
    and (p_ingredient->'packageAmount' = 'null'::jsonb or cookd_private.number_ok(p_ingredient->'packageAmount', 1e12))
    and cookd_private.array_ok(p_ingredient->'conversionRates', 0, 100));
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

create function cookd_private.validate_conversions(p_ingredient jsonb, p_measures jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare
  rates jsonb := p_ingredient->'conversionRates';
  base text := p_ingredient->>'defaultUnit';
  unit text;
  edge jsonb;
  factors jsonb := '{}';
  from_unit text;
  to_unit text;
  a double precision;
  b double precision;
  weight double precision;
  changed boolean;
begin
  if p_ingredient->'packageAmount' <> 'null'::jsonb then
    rates := rates || jsonb_build_object('from', 'package', 'to', base, 'factor', p_ingredient->'packageAmount');
  end if;
  if base = 'ml' then
    foreach unit in array array['cup', 'tbsp', 'tsp'] loop
      rates := rates || jsonb_build_object('from', unit, 'to', 'ml', 'factor', p_measures->unit);
    end loop;
  end if;

  -- Each connected component must admit one log weight per unit.
  foreach unit in array array['g', 'ml', 'piece', 'cup', 'tbsp', 'tsp', 'package'] loop
    if factors ? unit then
      continue;
    end if;
    factors := factors || jsonb_build_object(unit, 0);
    loop
      changed := false;
      for edge in select value from jsonb_array_elements(rates) loop
        from_unit := edge->>'from';
        to_unit := edge->>'to';
        a := (factors->>from_unit)::double precision;
        b := (factors->>to_unit)::double precision;
        weight := ln((edge->>'factor')::double precision);
        if a is not null and b is not null then
          perform cookd_private.require(abs(a + weight - b) <= 1e-9, 'PT422', 'contradictory_conversions');
        elsif a is not null then
          factors := factors || jsonb_build_object(to_unit, a + weight);
          changed := true;
        elsif b is not null then
          factors := factors || jsonb_build_object(from_unit, b - weight);
          changed := true;
        end if;
      end loop;
      exit when not changed;
    end loop;
  end loop;
end;
$$;

create function cookd_private.validate_preferences(p_settings jsonb)
returns void language sql immutable set search_path = '' as $$
  select cookd_private.require(
    cookd_private.fields(p_settings, array['subtractPantry', 'measures', 'temperatureDisplay', 'rounding'])
    and jsonb_typeof(p_settings->'subtractPantry') = 'boolean'
    and p_settings->>'temperatureDisplay' in ('C', 'F')
    and cookd_private.fields(p_settings->'measures', array['cup', 'tbsp', 'tsp'])
    and cookd_private.number_ok(p_settings->'measures'->'cup', 1e9)
    and cookd_private.number_ok(p_settings->'measures'->'tbsp', 1e9)
    and cookd_private.number_ok(p_settings->'measures'->'tsp', 1e9)
    and cookd_private.fields(p_settings->'rounding', array['quantityIncrement', 'temperatureIncrement'])
    and p_settings->'rounding'->'quantityIncrement' in ('1'::jsonb, '5'::jsonb, '10'::jsonb, '25'::jsonb, '50'::jsonb)
    and p_settings->'rounding'->'temperatureIncrement' in ('1'::jsonb, '5'::jsonb, '10'::jsonb, '25'::jsonb)
  );
$$;

revoke execute on all functions in schema cookd_private from public, anon, authenticated;
