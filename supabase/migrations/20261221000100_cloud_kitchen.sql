create schema cookd_private;
revoke all on schema cookd_private from public, anon, authenticated;

create domain cookd_private.unit as text
  check (value in ('g', 'ml', 'piece', 'cup', 'tbsp', 'tsp', 'package'));

create table cookd_private.accounts (
  id uuid primary key references auth.users(id) on delete cascade
);

create table cookd_private.preferences (
  account_id uuid primary key references cookd_private.accounts(id) on delete cascade,
  version bigint not null default 1 check (version > 0),
  settings jsonb not null default '{
    "subtractPantry": true,
    "measures": {"cup": 250, "tbsp": 15, "tsp": 5},
    "temperatureDisplay": "C",
    "rounding": {"quantityIncrement": 5, "temperatureIncrement": 5}
  }'::jsonb check (jsonb_typeof(settings) = 'object')
);

create table cookd_private.ingredients (
  account_id uuid not null references cookd_private.accounts(id) on delete cascade,
  id uuid not null,
  name text not null check (length(name) between 1 and 250),
  normalized_name text not null,
  default_unit cookd_private.unit not null check (default_unit in ('g', 'ml', 'piece')),
  package_amount double precision check (package_amount > 0 and package_amount <= 1e12),
  version bigint not null check (version > 0),
  primary key (account_id, id)
);
create index ingredients_by_name on cookd_private.ingredients(account_id, normalized_name, id);

create table cookd_private.ingredient_rates (
  account_id uuid not null,
  ingredient_id uuid not null,
  from_unit cookd_private.unit not null,
  to_unit cookd_private.unit not null check (to_unit <> from_unit),
  factor double precision not null check (factor > 0 and factor <= 1e18),
  primary key (account_id, ingredient_id, from_unit, to_unit),
  foreign key (account_id, ingredient_id) references cookd_private.ingredients(account_id, id) on delete cascade
);
create unique index ingredient_rates_by_pair on cookd_private.ingredient_rates
  (account_id, ingredient_id, least(from_unit, to_unit), greatest(from_unit, to_unit));

create table cookd_private.recipes (
  account_id uuid not null references cookd_private.accounts(id) on delete cascade,
  id uuid not null,
  title text not null check (length(title) between 1 and 250),
  portions double precision not null check (portions > 0 and portions <= 1e9),
  description text not null,
  notes text not null,
  source text not null,
  favourite boolean not null,
  tags jsonb not null check (jsonb_typeof(tags) = 'array' and jsonb_array_length(tags) <= 100),
  updated_at bigint not null check (updated_at >= 0),
  version bigint not null check (version > 0),
  primary key (account_id, id)
);
create index recipes_by_update on cookd_private.recipes(account_id, updated_at desc, id desc);

create table cookd_private.recipe_ingredients (
  account_id uuid not null,
  recipe_id uuid not null,
  id uuid not null,
  position integer not null check (position between 1 and 500),
  ingredient_id uuid not null,
  kind text not null check (kind in ('amount', 'taste')),
  amount double precision,
  unit cookd_private.unit,
  check (
    (kind = 'amount' and amount is not null and amount > 0 and amount <= 1e12 and unit is not null)
    or (kind = 'taste' and amount is null and unit is null)
  ),
  primary key (account_id, recipe_id, id),
  unique (account_id, recipe_id, position),
  unique (account_id, recipe_id, ingredient_id),
  foreign key (account_id, recipe_id) references cookd_private.recipes(account_id, id) on delete cascade,
  foreign key (account_id, ingredient_id) references cookd_private.ingredients(account_id, id)
);
create index recipe_ingredients_by_ingredient on cookd_private.recipe_ingredients(account_id, ingredient_id);

create table cookd_private.recipe_steps (
  account_id uuid not null,
  recipe_id uuid not null,
  id uuid not null,
  position integer not null check (position between 1 and 500),
  text text not null check (length(text) between 1 and 20000),
  primary key (account_id, recipe_id, id),
  unique (account_id, recipe_id, position),
  foreign key (account_id, recipe_id) references cookd_private.recipes(account_id, id) on delete cascade
);

create table cookd_private.drafts (
  account_id uuid primary key references cookd_private.accounts(id) on delete cascade,
  revision bigint not null default 0 check (revision >= 0),
  recipe_id uuid,
  base_version bigint,
  form jsonb check (jsonb_typeof(form) = 'object'),
  check (
    (recipe_id is null and base_version is null)
    or (recipe_id is not null and base_version is not null and base_version > 0 and form is not null)
  ),
  foreign key (account_id, recipe_id) references cookd_private.recipes(account_id, id)
);

create table cookd_private.draft_lines (
  account_id uuid not null references cookd_private.drafts(account_id) on delete cascade,
  id uuid not null,
  position integer not null check (position between 1 and 500),
  ingredient_id uuid,
  kind text not null check (kind in ('amount', 'taste')),
  amount text not null,
  unit cookd_private.unit not null,
  primary key (account_id, id),
  unique (account_id, position),
  foreign key (account_id, ingredient_id) references cookd_private.ingredients(account_id, id)
);
create index draft_lines_by_ingredient on cookd_private.draft_lines(account_id, ingredient_id);

create table cookd_private.draft_steps (
  account_id uuid not null references cookd_private.drafts(account_id) on delete cascade,
  id uuid not null,
  position integer not null check (position between 1 and 500),
  text text not null check (length(text) <= 20000),
  primary key (account_id, id),
  unique (account_id, position)
);

-- Tables stay outside the exposed Data API schema. Authenticated callers have
-- neither table grants nor write policies. Definer RPCs perform their own checks.
revoke all on all tables in schema cookd_private from public, anon, authenticated;
alter table cookd_private.accounts enable row level security;
create policy read_own on cookd_private.accounts for select to authenticated
  using (id = (select auth.uid()));

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'preferences', 'ingredients', 'ingredient_rates', 'recipes',
    'recipe_ingredients', 'recipe_steps', 'drafts', 'draft_lines', 'draft_steps'
  ] loop
    execute format('alter table cookd_private.%I enable row level security', table_name);
    execute format('create policy read_own on cookd_private.%I for select to authenticated
      using (account_id = (select auth.uid()))', table_name);
  end loop;
end;
$$;
