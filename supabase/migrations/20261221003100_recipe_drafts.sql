-- Move the existing unfinished recipe and its raw input to its own draft.
alter table cookd_private.draft_lines drop constraint draft_lines_account_id_fkey;
alter table cookd_private.draft_steps drop constraint draft_steps_account_id_fkey;
alter table cookd_private.drafts add column id uuid;
update cookd_private.drafts set id = (form->>'id')::uuid where form is not null;

alter table cookd_private.draft_lines add column draft_id uuid;
alter table cookd_private.draft_steps add column draft_id uuid;
update cookd_private.draft_lines l set draft_id = d.id
  from cookd_private.drafts d where d.account_id = l.account_id;
update cookd_private.draft_steps s set draft_id = d.id
  from cookd_private.drafts d where d.account_id = s.account_id;

delete from cookd_private.drafts where id is null;
alter table cookd_private.drafts
  drop constraint drafts_pkey,
  add primary key (account_id, id),
  add check (recipe_id is null or recipe_id = id),
  add check (form is null or (form->>'id')::uuid is not distinct from id);
alter table cookd_private.draft_lines
  drop constraint draft_lines_pkey,
  drop constraint draft_lines_account_id_position_key,
  add primary key (account_id, draft_id, id),
  add unique (account_id, draft_id, position),
  add foreign key (account_id, draft_id) references cookd_private.drafts(account_id, id) on delete cascade;
alter table cookd_private.draft_steps
  drop constraint draft_steps_pkey,
  drop constraint draft_steps_account_id_position_key,
  add primary key (account_id, draft_id, id),
  add unique (account_id, draft_id, position),
  add foreign key (account_id, draft_id) references cookd_private.drafts(account_id, id) on delete cascade;

create or replace function public.cookd_account()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
begin
  insert into cookd_private.preferences(account_id) values (owner_id) on conflict do nothing;
  return owner_id;
end;
$$;

drop function public.cookd_get_draft();
drop function public.cookd_put_draft(bigint, uuid, bigint, jsonb);
drop function public.cookd_discard_draft(bigint);
drop function cookd_private.clear_draft(uuid);
drop function cookd_private.remove_draft_rows(uuid);

create function public.cookd_list_drafts()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', form->>'title') order by id), '[]'::jsonb)
    from cookd_private.drafts where account_id = owner_id and form is not null
  );
end;
$$;

create function public.cookd_get_draft(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.caller();
  stored cookd_private.drafts;
  draft jsonb;
begin
  select * into stored from cookd_private.drafts where account_id = owner_id and id = p_id;
  if stored.form is not null then
    draft := jsonb_build_object(
      'base', case when stored.recipe_id is not null
        then jsonb_build_object('recipeId', stored.recipe_id, 'version', stored.base_version) end,
      'form', stored.form || jsonb_build_object(
        'ingredients', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', id, 'ingredientId', coalesce(ingredient_id::text, ''), 'kind', kind, 'amount', amount, 'unit', unit
          ) order by position), '[]'::jsonb)
          from cookd_private.draft_lines where account_id = owner_id and draft_id = p_id
        ),
        'steps', (
          select coalesce(jsonb_agg(jsonb_build_object('id', id, 'text', text) order by position), '[]'::jsonb)
          from cookd_private.draft_steps where account_id = owner_id and draft_id = p_id
        )
      )
    );
  end if;
  return jsonb_build_object('revision', coalesce(stored.revision, 0), 'draft', draft);
end;
$$;

create function cookd_private.remove_draft_rows(p_owner uuid, p_id uuid)
returns void language plpgsql set search_path = '' as $$
begin
  delete from cookd_private.draft_lines where account_id = p_owner and draft_id = p_id;
  delete from cookd_private.draft_steps where account_id = p_owner and draft_id = p_id;
end;
$$;

create function cookd_private.clear_draft(p_owner uuid, p_id uuid)
returns void language plpgsql set search_path = '' as $$
begin
  perform cookd_private.remove_draft_rows(p_owner, p_id);
  -- Keep the revision so an older editor cannot recreate a cleared draft.
  update cookd_private.drafts set revision = revision + 1, form = null, recipe_id = null, base_version = null
  where account_id = p_owner and id = p_id;
end;
$$;

create function public.cookd_put_draft(p_id uuid, p_revision bigint, p_recipe_id uuid, p_base_version bigint, p_form jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  stored cookd_private.drafts;
begin
  perform cookd_private.require(p_id is not null and cookd_private.version_ok(p_revision, 0)
    and ((p_recipe_id is null and p_base_version is null)
      or (p_recipe_id = p_id and cookd_private.version_ok(p_base_version, 1))));
  perform cookd_private.validate_recipe(p_form, true);
  perform cookd_private.require((p_form->>'id')::uuid = p_id);
  if p_recipe_id is not null then
    perform cookd_private.require(
      cookd_private.recipe_version(owner_id, p_id) = p_base_version, 'PT409', 'stale_version'
    );
  else
    perform cookd_private.require(not exists (
      select 1 from cookd_private.recipes where account_id = owner_id and id = p_id
    ), 'PT409', 'stale_version');
  end if;
  select * into stored from cookd_private.drafts where account_id = owner_id and id = p_id;
  perform cookd_private.require(coalesce(stored.revision, 0) = p_revision, 'PT409', 'stale_version');
  perform cookd_private.require(stored.form is null or (
    stored.recipe_id is not distinct from p_recipe_id and stored.base_version is not distinct from p_base_version
  ), 'PT409', 'stale_version');

  perform cookd_private.remove_draft_rows(owner_id, p_id);
  insert into cookd_private.drafts(account_id, id, revision, form, recipe_id, base_version)
  values (owner_id, p_id, p_revision + 1, p_form - array['ingredients', 'steps'], p_recipe_id, p_base_version)
  on conflict (account_id, id) do update set
    revision = excluded.revision, form = excluded.form, recipe_id = excluded.recipe_id, base_version = excluded.base_version;
  insert into cookd_private.draft_lines(account_id, draft_id, id, position, ingredient_id, kind, amount, unit)
  select owner_id, p_id, (v->>'id')::uuid, pos, nullif(v->>'ingredientId', '')::uuid, v->>'kind', v->>'amount', v->>'unit'
  from jsonb_array_elements(p_form->'ingredients') with ordinality as rows(v, pos);
  insert into cookd_private.draft_steps(account_id, draft_id, id, position, text)
  select owner_id, p_id, (v->>'id')::uuid, pos, v->>'text'
  from jsonb_array_elements(p_form->'steps') with ordinality as rows(v, pos);
  return public.cookd_get_draft(p_id);
exception when foreign_key_violation then
  raise sqlstate 'PT404' using message = 'not_found';
end;
$$;

create function public.cookd_discard_draft(p_id uuid, p_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  stored_revision bigint;
begin
  perform cookd_private.require(p_id is not null and cookd_private.version_ok(p_revision, 0));
  select revision into stored_revision from cookd_private.drafts
    where account_id = owner_id and id = p_id and form is not null;
  perform cookd_private.require(stored_revision = p_revision, 'PT409', 'stale_version');
  perform cookd_private.clear_draft(owner_id, p_id);
  return jsonb_build_object('revision', p_revision + 1, 'draft', null);
end;
$$;

revoke all on function cookd_private.clear_draft(uuid, uuid),
  cookd_private.remove_draft_rows(uuid, uuid) from public, anon, authenticated;
revoke all on function public.cookd_list_drafts(), public.cookd_get_draft(uuid),
  public.cookd_put_draft(uuid, bigint, uuid, bigint, jsonb),
  public.cookd_discard_draft(uuid, bigint) from public, anon, authenticated;
grant execute on function public.cookd_list_drafts(), public.cookd_get_draft(uuid),
  public.cookd_put_draft(uuid, bigint, uuid, bigint, jsonb),
  public.cookd_discard_draft(uuid, bigint) to authenticated;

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
  select * into stored from cookd_private.drafts where account_id = owner_id and id = object_id;
  perform cookd_private.require(stored.revision = p_revision and stored.form is not null and (
    stored.recipe_id is not distinct from p_recipe_id
    and stored.base_version is not distinct from p_base_version
  ), 'PT409', 'stale_version');

  changed_at := floor(extract(epoch from clock_timestamp()) * 1000);
  next_version := coalesce(p_base_version, 0) + 1;
  insert into cookd_private.recipes
    (account_id, id, title, portions, notes, favourite,
      updated_at, version, prep_minutes, cook_minutes)
  values (owner_id, object_id, p_recipe->>'title', (p_recipe->>'portions')::double precision,
    p_recipe->>'notes', (p_recipe->>'favourite')::boolean,
    changed_at, next_version,
    (p_recipe->>'prepMinutes')::numeric::integer, (p_recipe->>'cookMinutes')::numeric::integer)
  on conflict(account_id, id) do update set
    title = excluded.title, portions = excluded.portions,
    notes = excluded.notes, favourite = excluded.favourite,
    updated_at = excluded.updated_at, version = excluded.version,
    prep_minutes = excluded.prep_minutes, cook_minutes = excluded.cook_minutes;

  delete from cookd_private.recipe_ingredients where account_id = owner_id and recipe_id = object_id;
  delete from cookd_private.recipe_steps where account_id = owner_id and recipe_id = object_id;
  insert into cookd_private.recipe_ingredients(account_id, recipe_id, id, position, ingredient_id, kind, amount, unit)
  select owner_id, object_id, (v->>'id')::uuid, pos, (v->>'ingredientId')::uuid, v->>'kind',
    (v->>'amount')::double precision, v->>'unit'
  from jsonb_array_elements(p_recipe->'ingredients') with ordinality as rows(v, pos);
  insert into cookd_private.recipe_steps(account_id, recipe_id, id, position, text)
  select owner_id, object_id, (v->>'id')::uuid, pos, v->>'text'
  from jsonb_array_elements(p_recipe->'steps') with ordinality as rows(v, pos);

  perform cookd_private.clear_draft(owner_id, object_id);
  return jsonb_build_object('revision', p_revision + 1, 'recipe', public.cookd_get_recipe(object_id));
exception when foreign_key_violation then
  raise sqlstate 'PT404' using message = 'not_found';
end;
$$;

create or replace function public.cookd_set_recipe_favourite(p_id uuid, p_version bigint, p_favourite boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  draft_state jsonb;
begin
  perform cookd_private.require(cookd_private.version_ok(p_version, 1) and p_favourite is not null);
  perform cookd_private.require(
    cookd_private.recipe_version(owner_id, p_id) = p_version, 'PT409', 'stale_version'
  );
  update cookd_private.recipes
    set favourite = p_favourite, version = version + 1
    where account_id = owner_id and id = p_id and favourite <> p_favourite;
  if found then
    -- Rebase a current draft for this recipe without replacing any other edits.
    update cookd_private.drafts
      set form = jsonb_set(form, '{favourite}', to_jsonb(p_favourite)),
          base_version = p_version + 1, revision = revision + 1
      where account_id = owner_id and id = p_id and recipe_id = p_id and base_version = p_version;
    if found then
      draft_state := public.cookd_get_draft(p_id);
    end if;
  end if;
  return jsonb_build_object('recipe', public.cookd_get_recipe(p_id), 'draftState', draft_state);
end;
$$;
