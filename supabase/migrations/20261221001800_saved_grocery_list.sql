create table cookd_private.grocery_lists (
  account_id uuid primary key references cookd_private.accounts(id) on delete cascade,
  version bigint not null default 0 check (cookd_private.version_ok(version, 0))
);

create table cookd_private.grocery_items (
  account_id uuid not null references cookd_private.grocery_lists(account_id) on delete cascade,
  id uuid not null,
  position bigint not null,
  ingredient_id uuid,
  label text not null check (length(label) between 1 and 250),
  amount double precision check (amount > 0 and amount <= 1e12),
  unit cookd_private.unit not null,
  description text check (length(description) <= 2000),
  primary key (account_id, id),
  foreign key (account_id, ingredient_id) references cookd_private.ingredients(account_id, id)
    on delete set null (ingredient_id)
);

create index grocery_items_by_ingredient on cookd_private.grocery_items(account_id, ingredient_id);

alter table cookd_private.grocery_lists enable row level security;
alter table cookd_private.grocery_items enable row level security;
revoke all on cookd_private.grocery_lists, cookd_private.grocery_items from public, anon, authenticated;

-- An ingredient deletion detaches the link and invalidates stale list snapshots.
create function cookd_private.bump_grocery_list_version()
returns trigger language plpgsql set search_path = '' as $$
begin
  update cookd_private.grocery_lists set version = version + 1
  where account_id = coalesce(new.account_id, old.account_id);
  return null;
end;
$$;

create trigger bump_grocery_list_version
after insert or update or delete on cookd_private.grocery_items
for each row execute function cookd_private.bump_grocery_list_version();

create function public.cookd_get_grocery_list()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'version', coalesce(l.version, 0),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'ingredientId', i.ingredient_id, 'label', i.label,
        'amount', i.amount, 'unit', i.unit, 'description', i.description
      ) order by i.position, i.id)
      from cookd_private.grocery_items i where i.account_id = l.account_id
    ), '[]'::jsonb)
  )
  from (select cookd_private.caller() as account_id) owner
  left join cookd_private.grocery_lists l using (account_id);
$$;

create function public.cookd_change_grocery_item(p_version bigint, p_id uuid, p_item jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cookd_private.lock_account();
  current_version bigint;
  linked_ingredient uuid;
begin
  perform cookd_private.require(cookd_private.version_ok(p_version, 0) and p_id is not null);

  select version into current_version from cookd_private.grocery_lists
  where account_id = owner_id for update;
  perform cookd_private.require(coalesce(current_version, 0) = p_version, 'PT409', 'stale_version');

  if p_item is null or p_item = 'null'::jsonb then
    delete from cookd_private.grocery_items where account_id = owner_id and id = p_id;
    perform cookd_private.require(found, 'PT404', 'not_found');
  else
    perform cookd_private.require(
      cookd_private.fields(p_item, array['ingredientId', 'label', 'amount', 'unit', 'description'])
      and (p_item->'ingredientId' = 'null'::jsonb or cookd_private.uuid_ok(p_item->'ingredientId'))
      and cookd_private.text_ok(p_item->'label', 250, true)
      and (p_item->'amount' = 'null'::jsonb or cookd_private.number_ok(p_item->'amount', 1e12))
      and cookd_private.unit_ok(p_item->'unit')
      and (p_item->'description' = 'null'::jsonb or cookd_private.text_ok(p_item->'description', 2000))
    );
    linked_ingredient := (p_item->>'ingredientId')::uuid;
    perform cookd_private.require(linked_ingredient is null or exists (
      select 1 from cookd_private.ingredients where account_id = owner_id and id = linked_ingredient
    ), 'PT422', 'grocery_ingredient_unavailable');

    if current_version is null then
      insert into cookd_private.grocery_lists(account_id) values (owner_id);
    end if;
    insert into cookd_private.grocery_items(account_id, id, position, ingredient_id, label, amount, unit, description)
    values (owner_id, p_id, p_version + 1, linked_ingredient, cookd_private.trim_text(p_item->>'label'),
      (p_item->>'amount')::double precision, p_item->>'unit', nullif(cookd_private.trim_text(p_item->>'description'), ''))
    on conflict (account_id, id) do update set ingredient_id = excluded.ingredient_id,
      label = excluded.label, amount = excluded.amount, unit = excluded.unit, description = excluded.description;
  end if;

  return public.cookd_get_grocery_list();
end;
$$;

revoke all on function public.cookd_get_grocery_list(),
  public.cookd_change_grocery_item(bigint, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.cookd_get_grocery_list(),
  public.cookd_change_grocery_item(bigint, uuid, jsonb) to authenticated;
