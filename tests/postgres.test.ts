import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { before, test, type TestContext } from "node:test";
import type { Env } from "../src/worker/auth";
import { handle } from "../src/worker";
import {
  defaultPreferences,
  newForm,
  type RecipeForm,
} from "../src/domain/model";
import { ingredientSuggestions } from "../src/app/suggestions";
import type { GroceryList } from "../src/app/grocery";
import { groceryPurchases } from "../src/app/groceryPurchases";
import type {
  PreferenceState,
  StoredPantryItem,
  StoredSession,
} from "../src/app/planning";
import {
  parseSavedForm,
  recipeDraftSchema,
  type DraftState,
  type Ingredient,
  type StoredRecipe,
} from "../src/app/schema";

const origin = "https://cookd.test";
const provider = "https://auth.test";
const alice = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "alice@example.test",
};
const bob = {
  id: "00000000-0000-4000-8000-000000000002",
  email: "bob@example.test",
};
const baseUrl = process.env.COOKD_TEST_POSTGRES_URL;
const admin = baseUrl && new URL(baseUrl);

function psql(url: URL, sql: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.env.COOKD_PSQL || "psql",
      [
        "-X",
        "-qAt",
        "--no-password",
        "--set=ON_ERROR_STOP=1",
        "--set=VERBOSITY=verbose",
        "--dbname",
        url.href,
      ],
      {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        env: { ...process.env, PGCLIENTENCODING: "UTF8" },
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (data) => {
      stdout += data;
    });
    child.stderr.setEncoding("utf8").on("data", (data) => {
      stderr += data;
    });
    child.once("error", reject);
    child.stdin.on("error", reject);
    child.once("close", (code) =>
      code === 0 ? resolve(stdout.trim()) : reject(new Error(stderr.trim())),
    );
    child.stdin.end(sql + "\n", "utf8");
  });
}

before(async () => {
  assert.ok(
    admin &&
      ["postgresql:", "postgres:"].includes(admin.protocol) &&
      ["localhost", "127.0.0.1", "[::1]"].includes(admin.hostname) &&
      !admin.search,
    "Set COOKD_TEST_POSTGRES_URL to an isolated local Postgres admin URL with no query parameters.",
  );
  await psql(
    admin,
    `
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
    end;
    $$;
  `,
  );
});

function parameter(key: string, value: unknown): string {
  if (value === null) return "null";
  if (key === "p_item_ids")
    return (
      "array(select jsonb_array_elements_text(" +
      parameter("json", value) +
      ")::uuid)"
    );
  if (typeof value === "boolean") return String(value);
  if (
    key !== "p_amount" &&
    typeof value === "number" &&
    Number.isSafeInteger(value)
  )
    return String(value);
  const uuid = [
    "p_id",
    "p_ingredient_id",
    "p_recipe_id",
    "p_line_id",
    "p_shopping_run_id",
  ].includes(key);
  const cast = uuid
    ? "uuid"
    : [
          "p_unit",
          "p_query",
          "p_after_title",
          "p_display_name",
          "p_note",
          "p_state",
        ].includes(key)
      ? "text"
      : "jsonb";
  const text = cast === "jsonb" ? JSON.stringify(value) : String(value);
  return (
    "convert_from(decode('" +
    Buffer.from(text).toString("hex") +
    "', 'hex'), 'UTF8')::" +
    cast
  );
}

async function fixture(
  t: TestContext,
  initialize = true,
  beforeMigration?: (
    filename: string,
    sql: (statement: string) => Promise<string>,
  ) => Promise<void>,
) {
  assert.ok(admin);
  const database = "cookd_test_" + crypto.randomUUID().replaceAll("-", "");
  await psql(
    admin,
    "create database " + database + " template template0 encoding 'UTF8';",
  );
  t.after(() => psql(admin, "drop database " + database + ";"));
  const url = new URL(admin);
  url.pathname = "/" + database;
  const sql = (statement: string) => psql(url, statement);

  // Model the Supabase-owned tables and JWT claims which PostgREST
  // sets on each request. Run the application migrations unmodified.
  await sql(`
    create schema auth;
    create table auth.users (
      id uuid primary key, is_anonymous boolean not null default false, raw_user_meta_data jsonb
    );
    insert into auth.users (id) values ('${alice.id}'), ('${bob.id}');
    create schema storage;
    create table storage.buckets (
      id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
    );
    create table storage.objects (bucket_id text, name text, owner_id text, updated_at timestamptz);
    alter table storage.objects enable row level security;
    create function auth.jwt() returns jsonb language sql stable as $$
      select nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select (auth.jwt()->>'sub')::uuid;
    $$;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
  `);
  const migrations = new URL("../supabase/migrations/", import.meta.url);
  for (const filename of readdirSync(migrations)
    .filter((file) => file.endsWith(".sql"))
    .sort()) {
    await beforeMigration?.(filename, sql);
    await sql(readFileSync(new URL(filename, migrations), "utf8"));
  }

  const env: Env = {
    ASSETS: { fetch: async () => new Response("assets") },
    SUPABASE_URL: provider,
    SUPABASE_PUBLISHABLE_KEY: "test-public-key",
  };

  function asUser(
    user: typeof alice | null,
    statement: string,
    isAnonymous = false,
  ) {
    const claims = user
      ? JSON.stringify({
          sub: user.id,
          role: "authenticated",
          is_anonymous: isAnonymous,
        })
      : "{}";
    return sql(
      "set role " +
        (user ? "authenticated" : "anon") +
        "; set request.jwt.claims = '" +
        claims +
        "'; " +
        statement,
    );
  }

  function direct(
    user: typeof alice | null,
    name: string,
    args: Record<string, unknown> = {},
  ) {
    assert.match(name, /^[a-z_]+$/);
    const argumentsSql = Object.entries(args).map(([key, value]) => {
      assert.match(key, /^p_[a-z_]+$/);
      return key + " => " + parameter(key, value);
    });
    return asUser(
      user,
      "select to_jsonb(public.cookd_" +
        name +
        "(" +
        argumentsSql.join(", ") +
        "));",
    );
  }

  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(new URL(url).origin, provider);
    assert.equal(init.redirect, "manual");
    const headers = new Headers(init.headers);
    assert.equal(headers.get("apikey"), "test-public-key");
    const payload = init.body ? JSON.parse(String(init.body)) : undefined;
    const access = headers.get("Authorization");
    const user =
      access === "Bearer alice_access" ||
      access === "Bearer alice_second_device"
        ? alice
        : access === "Bearer bob_access"
          ? bob
          : null;
    if (url.startsWith(provider + "/rest/v1/rpc/cookd_")) {
      assert.equal(init.method, "POST");
      assert.ok(user, "Each RPC uses the signed-in user's access token");
      try {
        const data = await direct(user, url.split("/rpc/cookd_")[1], payload);
        return Response.json(JSON.parse(data));
      } catch (error) {
        const message = String(error);
        const failure = /ERROR:\s+([0-9A-Z]{5}): (.*)/.exec(message);
        if (!failure) throw error;
        const [, code, description] = failure;
        const status = code.startsWith("PT")
          ? Number(code.slice(2))
          : code.startsWith("22")
            ? 400
            : 500;
        if (status === 500) t.diagnostic(message);
        return Response.json({ code, message: description }, { status });
      }
    }

    assert.ok(url.startsWith(provider + "/auth/v1/"));
    if (
      url.endsWith("grant_type=password") ||
      url.endsWith("grant_type=refresh_token")
    ) {
      const identity =
        payload.email === alice.email ||
        payload.refresh_token === "alice_refresh"
          ? alice
          : bob;
      if (
        url.endsWith("grant_type=password") &&
        payload.password !== "test-password"
      )
        return Response.json({ code: "invalid_credentials" }, { status: 400 });
      return Response.json({
        access_token: identity === alice ? "alice_access" : "bob_access",
        refresh_token: identity === alice ? "alice_refresh" : "bob_refresh",
        expires_in: 3600,
        user: { ...identity, is_anonymous: false },
      });
    }
    if (url.endsWith("/logout?scope=local"))
      return new Response(null, { status: 204 });
    assert.ok(url.endsWith("/user"));
    return user
      ? Response.json({ ...user, is_anonymous: false })
      : Response.json({ code: "bad_jwt" }, { status: 401 });
  });

  async function response(
    path: string,
    cookie: string,
    method = "GET",
    body?: unknown,
    from = origin,
  ) {
    const headers = new Headers({ Cookie: cookie, Origin: from });
    if (body !== undefined) headers.set("Content-Type", "application/json");
    return handle(
      new Request(origin + "/api/" + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
    );
  }

  async function api<T>(
    path: string,
    cookie: string,
    method = "GET",
    body?: unknown,
    status = 200,
  ): Promise<T> {
    const result = await response(path, cookie, method, body);
    assert.equal(result.status, status, await result.clone().text());
    assert.equal(result.headers.get("Cache-Control"), "no-store");
    return result.json() as Promise<T>;
  }

  if (initialize) await Promise.all([api("me", a), api("me", b)]);
  return { api, response, sql, direct, asUser };
}

function sessionCookies(access: string) {
  const session = crypto.randomUUID();
  return `cookd_session=${session}; cookd_access_${session}=${access}`;
}

const a = sessionCookies("alice_access");
const b = sessionCookies("bob_access");
const aliceSecondDevice = sessionCookies("alice_second_device");
const custom = (name = "Safran") => ({
  id: crypto.randomUUID(),
  name,
  defaultUnit: "g",
  packageAmount: null,
  conversionRates: [],
});
function ready(ingredientId: string, title = "Crêpes"): RecipeForm {
  const form = newForm();
  return {
    ...form,
    title,
    portions: "4",
    ingredients: [
      {
        ...form.ingredients[0],
        ingredientId,
        amount: "1/2",
        unit: "g" as const,
      },
    ],
    steps: [{ ...form.steps[0], text: "Mélanger." }],
  };
}

test("recipe upgrades preserve notes, times and cooking sessions", async (t) => {
  const ingredient = custom("Farine");
  const form = ready(ingredient.id);
  const repeatedId = crypto.randomUUID();
  const scaling = { method: "portions", portions: 8 };
  const inputDraft = {
    method: "portions",
    portions: "1/",
    ingredientId: "",
    amount: "",
    unit: "g",
  };
  const {
    ingredients: _ingredients,
    steps: _steps,
    prepMinutes: _prepMinutes,
    cookMinutes: _cookMinutes,
    ...fields
  } = form;
  const legacyDraft = {
    ...fields,
    description: "Description du brouillon",
    notes: "Notes du brouillon",
    source: "Recopié d’un carnet",
    tags: "Brouillon, Crêpes",
  };
  const { api, sql } = await fixture(t, true, async (filename, sql) => {
    if (filename === "20261221001600_recipe_notes_and_attribution.sql") {
      await sql(`
    insert into cookd_private.ingredients(account_id, id, name, normalized_name, default_unit, version)
      values ('${alice.id}', '${ingredient.id}', 'Farine', 'farine', 'g', 1);
    insert into cookd_private.recipes
      (account_id, id, title, portions, description, notes, source, favourite, tags, updated_at, version)
      values
        ('${alice.id}', '${form.id}', 'Crêpes', 4, 'Ancienne description', 'Anciennes notes', 'Carnet de Louise',
          true, '["Déjeuner"]', 1, 1),
        ('${alice.id}', '${repeatedId}', 'Galettes', 4, 'Texte en double', 'Texte en double', '',
          false, '[]', 1, 1);
    insert into cookd_private.drafts(account_id, revision, recipe_id, base_version, form)
      values ('${alice.id}', 4, '${form.id}', 1, ${parameter("p_form", legacyDraft)});
    insert into cookd_private.draft_lines(account_id, id, position, ingredient_id, kind, amount, unit)
      values ('${alice.id}', '${form.ingredients[0].id}', 1, '${ingredient.id}', 'amount', '1/2', 'g');
    insert into cookd_private.draft_steps(account_id, id, position, text)
      values ('${alice.id}', '${form.steps[0].id}', 1, 'Mélanger.');
      `);
    }
    if (filename === "20261221001700_drop_recipe_attribution_and_tags.sql") {
      await sql(`
        update cookd_private.recipes
        set author = 'Louise', source = 'Carnet familial', tags = '["Catégorie retirée"]'
        where id = '${form.id}';
        update cookd_private.drafts
        set form = form || '{"author":"Louise","source":"Carnet familial","tags":"Catégorie retirée"}'::jsonb
        where recipe_id = '${form.id}';
      `);
    }
    if (filename === "20261221002700_require_recipe_time_fields.sql") {
      await sql(`
        update cookd_private.recipes set prep_minutes = 15, cook_minutes = 30
        where id = '${form.id}';
        update cookd_private.drafts set form = form || '{"prepMinutes":""}'::jsonb
        where recipe_id = '${form.id}';
      `);
    }
    if (
      filename === "20261221002800_remove_cooking_session_shopping_flag.sql"
    ) {
      await sql(`
        insert into cookd_private.cooking_sessions
          (account_id, recipe_id, version, included_in_shopping, portions, input_draft)
        values ('${alice.id}', '${form.id}', 3, true, ${scaling.portions},
          ${parameter("p_form", inputDraft)});
      `);
    }
  });
  const path = "recipes/" + form.id;
  const saved = await api<StoredRecipe>(path, a);
  assert.equal(
    saved.notes,
    "Ancienne description\n\nAnciennes notes\n\nSource ou auteur : Carnet de Louise",
  );
  for (const field of ["author", "source", "tags", "description"]) {
    assert.equal(field in saved, false);
  }
  assert.equal(
    await sql(`
    select count(*) from information_schema.columns
    where table_schema = 'cookd_private' and table_name = 'recipes'
      and column_name in ('author', 'source', 'tags');
  `),
    "0",
  );
  assert.deepEqual(await api("recipes?q=Categorie%20retiree", a), {
    items: [],
    nextCursor: null,
  });
  const repeated = await api<StoredRecipe>("recipes/" + repeatedId, a);
  assert.equal(repeated.notes, "Texte en double");

  const current = await api<DraftState>("draft/" + form.id, a);
  assert.equal(current.revision, 7);
  assert.ok(current.draft);
  assert.equal(current.draft.form.prepMinutes, "");
  assert.equal(current.draft.form.cookMinutes, "30");
  assert.equal(
    current.draft.form.notes,
    "Description du brouillon\n\nNotes du brouillon\n\nSource ou auteur : Recopié d’un carnet",
  );
  for (const field of ["author", "source", "tags", "description"]) {
    assert.equal(field in current.draft.form, false);
  }
  const edited = await api<{ recipe: StoredRecipe }>(path, a, "PUT", {
    revision: current.revision,
    draft: current.draft,
  });
  assert.equal(edited.recipe.notes, current.draft.form.notes);
  assert.equal(edited.recipe.prepMinutes, null);
  assert.equal(edited.recipe.cookMinutes, 30);
  assert.deepEqual(await api("shopping/" + form.id, a), {
    recipeId: form.id,
    version: 3,
    scaling,
    inputDraft,
  });
});

test("recipe book pages use French titles and stable IDs, including accent ties", async (t) => {
  const { api } = await fixture(t);
  const item = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    custom("Cœur de palmier"),
    201,
  );
  const titles = [
    "Zeste",
    "Éclair",
    "Eclair",
    "Éclair",
    "Abricot",
    "Chou",
    "Œufs",
    "Biscuit",
  ];
  const forms = titles.map((title) => ready(item.id, title));
  for (const form of forms) {
    const draft = { base: null, form };
    await api("draft/" + form.id, a, "PUT", { revision: 0, draft });
    await api("recipes", a, "POST", { revision: 1, draft }, 201);
  }
  const compare = new Intl.Collator("fr-CA", { sensitivity: "base" });
  const expected = [...forms].sort(
    (a, b) => compare.compare(a.title, b.title) || a.id.localeCompare(b.id),
  );
  type Page = {
    items: { id: string; title: string }[];
    nextCursor: string | null;
  };
  const first = await api<Page>("recipes?q=COEUR", a);
  assert.equal(first.items.length, 6);
  assert.ok(first.nextCursor);
  const next = await api<Page>(
    "recipes?q=COEUR&cursor=" + encodeURIComponent(first.nextCursor),
    a,
  );
  assert.equal(next.nextCursor, null);
  assert.deepEqual(
    [...first.items, ...next.items].map(({ id }) => id),
    expected.map(({ id }) => id),
  );
  const match = await api<Page>("recipes?q=oeufs", a);
  assert.deepEqual(
    match.items.map(({ title }) => title),
    ["Œufs"],
  );
  assert.deepEqual(await api("recipes?q=COEUR", b), {
    items: [],
    nextCursor: null,
  });
});

test("pasted ingredient creation rolls back as a batch and resolves retries by name", async (t) => {
  const { api } = await fixture(t);
  const item = custom("Œufs");
  await api(
    "ingredients/paste",
    a,
    "POST",
    [item, { ...item, name: "Farine" }],
    409,
  );
  assert.deepEqual(await api("ingredients", a), []);
  const first = await api<Ingredient[]>("ingredients/paste", a, "POST", [item]);
  const retry = await api<Ingredient[]>("ingredients/paste", a, "POST", [
    custom("oeufs"),
  ]);
  assert.deepEqual(first, retry);
  assert.equal(first[0].id, item.id);
  assert.deepEqual(await api("ingredients", b), []);
});

test("ingredient aliases resolve pasted recipe lines and stay within their account", async (t) => {
  const { api } = await fixture(t);
  const potato = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    custom("Pomme de terre"),
    201,
  );
  const carrot = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    custom("Carotte"),
    201,
  );
  const saved = await api<Ingredient>("ingredients/" + potato.id, a, "PATCH", {
    version: potato.version,
    changes: { aliases: ["patate"], packageAmount: 2270 },
  });
  assert.deepEqual(saved.aliases, ["patate"]);
  const form = ready(potato.id, "Gratin");
  const draft = { form, base: null };
  const started = await api<DraftState>("draft/" + draft.form.id, a, "PUT", {
    revision: 0,
    draft,
  });
  await api("recipes", a, "POST", { revision: started.revision, draft }, 201);
  const search = "recipes?q=" + encodeURIComponent("Pâtates");
  assert.deepEqual(
    (await api<{ items: StoredRecipe[] }>(search, a)).items.map(({ id }) => id),
    [form.id],
  );
  const pasted = custom("Pâtates");
  assert.deepEqual(await api("ingredients/paste", a, "POST", [pasted]), [
    saved,
  ]);
  assert.equal(
    (await api<Ingredient[]>("ingredients/paste", b, "POST", [pasted]))[0].id,
    pasted.id,
  );
  await api(
    "ingredients/" + carrot.id,
    a,
    "PATCH",
    {
      version: carrot.version,
      changes: { aliases: ["Patates"] },
    },
    422,
  );
  await api(
    "ingredients/" + potato.id,
    a,
    "PATCH",
    {
      version: saved.version,
      changes: { aliases: ["Carottes"] },
    },
    422,
  );
  const removed = await api<Ingredient>(
    "ingredients/" + potato.id,
    a,
    "PATCH",
    {
      version: saved.version,
      changes: { aliases: [] },
    },
  );
  assert.deepEqual(removed.aliases ?? [], []);
  assert.equal(removed.packageAmount, 2270);
  assert.deepEqual((await api<{ items: StoredRecipe[] }>(search, a)).items, []);
  assert.equal(
    (await api<Ingredient[]>("ingredients/paste", a, "POST", [pasted]))[0].id,
    pasted.id,
  );
});

test("quantity commits save conversion and stock or grocery changes together", async (t) => {
  const { api } = await fixture(t);
  const item = custom("Bière");
  const pantryPath = "pantry/" + item.id;
  const first = await api<{ stock: StoredPantryItem; ingredient: Ingredient }>(
    pantryPath,
    a,
    "PUT",
    {
      version: null,
      stock: { mode: "measured", quantities: [{ amount: 0, unit: "ml" }] },
      ingredient: { create: item },
    },
  );
  const conversionRates = [{ from: "cup", to: "g", factor: 120 }];
  const pantryChanges = {
    stock: { mode: "measured", quantities: [{ amount: 0.5, unit: "cup" }] },
    ingredient: { version: first.ingredient.version, conversionRates },
  };
  await api(pantryPath, a, "PUT", { version: null, ...pantryChanges }, 409);
  assert.deepEqual(await api("ingredients", a), [first.ingredient]);
  assert.deepEqual(await api("pantry", a), [first.stock]);
  const updated = await api<{
    stock: StoredPantryItem;
    ingredient: Ingredient;
  }>(pantryPath, a, "PUT", { version: first.stock.version, ...pantryChanges });
  assert.deepEqual(updated.ingredient.conversionRates, conversionRates);
  assert.deepEqual(await api("pantry", a), [updated.stock]);

  const groceryPath = "grocery-list/" + crypto.randomUUID();
  const article = {
    ingredientId: item.id,
    label: item.name,
    amount: 200,
    unit: "g",
  };
  const list = await api<GroceryList>(groceryPath, a, "PUT", {
    version: 0,
    item: article,
  });
  const result = await api<GroceryList & { savedIngredient: Ingredient }>(
    groceryPath,
    a,
    "PUT",
    {
      version: list.version,
      item: { ...article, amount: 2, unit: "package" },
      conversion: {
        id: item.id,
        version: updated.ingredient.version,
        conversionRates: [
          ...conversionRates,
          { from: "package", to: "g", factor: 250 },
        ],
      },
    },
  );
  const saved = result.items[0];
  assert.ok("amount" in saved);
  assert.equal(saved.amount, 2);
  assert.equal(result.version, list.version + 2);
  assert.deepEqual(await api("ingredients", a), [result.savedIngredient]);
});

test("deleting ingredients preserves pantry, grocery, draft and recipe references", async (t) => {
  const { api } = await fixture(t);
  const ingredient = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    custom("Farine"),
    201,
  );
  const unused = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    {
      ...custom("Origan"),
      conversionRates: [{ from: "tsp", to: "g", factor: 10 }],
    },
    201,
  );
  const path = "ingredients/" + ingredient.id;
  const unusedPath = "ingredients/" + unused.id;
  await api(unusedPath, b, "DELETE", { version: unused.version }, 404);
  assert.deepEqual(
    await api(unusedPath, a, "DELETE", { version: unused.version }),
    { deleted: true },
  );
  const refuse = async () => {
    const result = await api<{ error: string }>(
      path,
      a,
      "DELETE",
      { version: ingredient.version },
      422,
    );
    assert.match(result.error, /encore utilisé/);
  };

  const pantryPath = "pantry/" + ingredient.id;
  const stock = await api<StoredPantryItem>(pantryPath, a, "PUT", {
    version: null,
    stock: { mode: "measured", quantities: [{ amount: 0, unit: "g" }] },
  });
  await refuse();
  assert.deepEqual(await api("pantry", a), [stock]);
  await api(pantryPath, a, "DELETE", { version: stock.version });

  const groceryPath = "grocery-list/" + crypto.randomUUID();
  const groceries = await api<GroceryList>(groceryPath, a, "PUT", {
    version: 0,
    item: {
      ingredientId: ingredient.id,
      label: ingredient.name,
      amount: null,
      unit: "g",
    },
  });
  await refuse();
  assert.deepEqual(await api("grocery-list", a), groceries);
  await api(groceryPath, a, "DELETE", { version: groceries.version });

  const draft = { form: ready(ingredient.id), base: null };
  const started = await api<DraftState>("draft/" + draft.form.id, a, "PUT", {
    revision: 0,
    draft,
  });
  await refuse();
  assert.deepEqual(await api("draft/" + draft.form.id, a), started);
  const { recipe } = await api<{ recipe: StoredRecipe }>(
    "recipes",
    a,
    "POST",
    { revision: started.revision, draft },
    201,
  );
  await refuse();
  assert.deepEqual(await api("recipes/" + recipe.id, a), recipe);
  assert.deepEqual(await api("ingredients", a), [ingredient]);
});

test("upgrading a grocery list keeps previous shopping details in its note", async (t) => {
  const rowId = crypto.randomUUID();
  const secondRowId = crypto.randomUUID();
  const { api } = await fixture(t, true, async (filename, sql) => {
    if (filename !== "20261221001900_grocery_list_note.sql") return;
    await sql(`
      insert into cookd_private.grocery_lists(account_id) values ('${alice.id}');
      insert into cookd_private.grocery_items(account_id, id, position, label, amount, unit, description) values
        ('${alice.id}', '${rowId}', 1, 'Dentifrice', 2, 'piece', 'Tubes sans menthe'),
        ('${alice.id}', '${secondRowId}', 2, 'Farine', null, 'g', 'Sans gluten');
    `);
  });
  const migrated = await api<GroceryList>("grocery-list", a);
  assert.match(migrated.shoppingRunId ?? "", /^[\da-f-]{36}$/);
  assert.deepEqual(migrated, {
    version: 3,
    shoppingRunId: migrated.shoppingRunId,
    state: "EDIT",
    note: "Dentifrice : Tubes sans menthe\nFarine : Sans gluten",
    items: [
      {
        id: rowId,
        ingredientId: null,
        label: "Dentifrice",
        amount: 2,
        unit: "piece",
      },
      {
        id: secondRowId,
        ingredientId: null,
        label: "Farine",
        amount: null,
        unit: "g",
      },
    ],
  });
});

test("saved grocery items and the list note sync across devices and enforce list versions and ownership", async (t) => {
  const { api, direct, sql, asUser } = await fixture(t);
  const path = "grocery-list";
  const toothpaste = {
    ingredientId: null,
    label: "Dentifrice",
    amount: 2,
    unit: "piece",
  };
  const toothpasteId = crypto.randomUUID();
  const milkId = crypto.randomUUID();
  const milk = { ...custom("Lait"), defaultUnit: "ml" };
  const milkItem = {
    ingredientId: milk.id,
    label: milk.name,
    amount: null,
    unit: milk.defaultUnit,
  };

  const empty = await api<GroceryList>(path, aliceSecondDevice);
  assert.deepEqual(empty, {
    version: 0,
    shoppingRunId: null,
    items: [],
    note: "",
    state: "EDIT",
  });
  await api(path, "", "GET", undefined, 401);
  await assert.rejects(direct(null, "get_grocery_list"), /42501/);
  await assert.rejects(
    direct(null, "set_grocery_note", { p_version: 0, p_note: "Privée" }),
    /42501/,
  );
  await assert.rejects(
    asUser(alice, "select * from cookd_private.grocery_items"),
    /42501/,
  );
  await api("ingredients", a, "POST", milk, 201);

  const noted = await api<GroceryList>(path, a, "PATCH", {
    version: empty.version,
    note: "  Tubes sans menthe\nAcheter du lait  ",
  });
  assert.equal(noted.note, "Tubes sans menthe\nAcheter du lait");
  assert.deepEqual(await api(path, aliceSecondDevice), noted);
  await api(
    path,
    a,
    "PATCH",
    { version: noted.version, note: "x".repeat(20_001) },
    422,
  );
  await assert.rejects(
    direct(alice, "set_grocery_note", {
      p_version: noted.version,
      p_note: "x".repeat(20_001),
    }),
    /PT422/,
  );

  const first = await api<GroceryList>(`${path}/${toothpasteId}`, a, "PUT", {
    version: noted.version,
    item: toothpaste,
  });
  assert.equal(first.note, noted.note);
  assert.deepEqual(first.items, [{ id: toothpasteId, ...toothpaste }]);
  assert.deepEqual(await api(path, aliceSecondDevice), first);

  const edited = {
    ...toothpaste,
    amount: null,
    label: "Dentifrice format voyage",
  };
  const second = await api<GroceryList>(
    `${path}/${toothpasteId}`,
    aliceSecondDevice,
    "PUT",
    { version: first.version, item: edited },
  );
  assert.deepEqual(second.items, [{ id: toothpasteId, ...edited }]);
  await api(
    path,
    a,
    "PATCH",
    { version: first.version, note: "Ancienne note" },
    409,
  );
  await api(
    `${path}/${toothpasteId}`,
    a,
    "PUT",
    { version: first.version, item: toothpaste },
    409,
  );
  await api(
    `${path}/${toothpasteId}`,
    a,
    "DELETE",
    { version: first.version },
    409,
  );
  assert.deepEqual(await api(path, a), second);
  for (const amount of [0, -1]) {
    const item = { ...toothpaste, amount };
    await api(
      `${path}/${toothpasteId}`,
      a,
      "PUT",
      { version: second.version, item },
      422,
    );
    await assert.rejects(
      direct(alice, "change_grocery_item", {
        p_id: toothpasteId,
        p_version: second.version,
        p_item: item,
      }),
      /PT422/,
    );
  }

  assert.deepEqual(await api(path, b), empty);
  await api(
    `${path}/${toothpasteId}`,
    b,
    "DELETE",
    { version: empty.version },
    404,
  );
  await api(
    `${path}/${milkId}`,
    b,
    "PUT",
    { version: empty.version, item: milkItem },
    422,
  );
  assert.deepEqual(await api(path, b), empty);

  const third = await api<GroceryList>(`${path}/${milkId}`, a, "PUT", {
    version: second.version,
    item: milkItem,
  });
  assert.deepEqual(third.items, [...second.items, { id: milkId, ...milkItem }]);
  const orderPath = path + "/order";
  const itemIds = [milkId, toothpasteId];
  const reordered = await api<GroceryList>(orderPath, a, "PUT", {
    version: third.version,
    itemIds,
  });
  assert.ok(reordered.version > third.version);
  assert.equal(reordered.note, third.note);
  assert.deepEqual(reordered.items, [...third.items].reverse());
  assert.deepEqual(await api(path, aliceSecondDevice), reordered);
  assert.deepEqual(
    await api(orderPath, a, "PUT", { version: reordered.version, itemIds }),
    reordered,
  );
  await api(
    orderPath,
    aliceSecondDevice,
    "PUT",
    {
      version: third.version,
      itemIds: [...itemIds].reverse(),
    },
    409,
  );
  for (const invalid of [
    [milkId],
    [milkId, milkId],
    [milkId, crypto.randomUUID()],
  ]) {
    await api(
      orderPath,
      a,
      "PUT",
      { version: reordered.version, itemIds: invalid },
      422,
    );
  }
  await api(orderPath, b, "PUT", { version: empty.version, itemIds }, 422);
  await assert.rejects(
    direct(null, "set_grocery_order", { p_version: 0, p_item_ids: [] }),
    /42501/,
  );
  assert.deepEqual(await api(path, a), reordered);

  const fourth = await api<GroceryList>(
    `${path}/${toothpasteId}`,
    a,
    "DELETE",
    { version: reordered.version },
  );
  assert.deepEqual(fourth.items, [{ id: milkId, ...milkItem }]);

  await sql(
    `delete from cookd_private.ingredients where id = '${milk.id}' and account_id = '${alice.id}'`,
  );
  const detached = await api<GroceryList>(path, aliceSecondDevice);
  assert.ok(detached.version > fourth.version);
  assert.deepEqual(detached.items, [
    { id: milkId, ...milkItem, ingredientId: null },
  ]);
  await api(`${path}/${milkId}`, a, "DELETE", { version: fourth.version }, 409);
  const removed = await api<GroceryList>(`${path}/${milkId}`, a, "DELETE", {
    version: detached.version,
  });
  assert.deepEqual(removed.items, []);
  assert.ok(removed.version > detached.version);
  assert.deepEqual(await api(path, aliceSecondDevice), removed);
  assert.equal(removed.note, noted.note);
  const cleared = await api<GroceryList>(path, aliceSecondDevice, "PATCH", {
    version: removed.version,
    note: "",
  });
  assert.equal(cleared.note, "");
  await api(
    `${path}/${toothpasteId}`,
    a,
    "PUT",
    { version: removed.version, item: toothpaste },
    409,
  );
});

test("grocery paste, recipe rows and shopping mode share one account version", async (t) => {
  const { api, direct } = await fixture(t);
  const path = "grocery-list";
  const milk = { ...custom("Lait"), defaultUnit: "ml" };
  const salt = custom("Sel");
  await api("ingredients", a, "POST", milk, 201);
  await api("ingredients", a, "POST", salt, 201);
  const form = ready(milk.id);
  form.ingredients[0] = { ...form.ingredients[0], amount: "250", unit: "ml" };
  const saltLine = crypto.randomUUID();
  form.ingredients.push({
    id: saltLine,
    ingredientId: salt.id,
    kind: "taste",
    amount: "",
    unit: "g",
  });
  const draft = { base: null, form };
  await api("draft/" + draft.form.id, a, "PUT", { revision: 0, draft });
  await api("recipes", a, "POST", { revision: 1, draft }, 201);

  const toothpaste = {
    id: crypto.randomUUID(),
    ingredientId: null,
    label: "Dentifrice",
    unit: "piece",
    amount: null,
  };
  const reviewed = {
    ...toothpaste,
    id: crypto.randomUUID(),
    label: "2 oz de cacao",
    source: "2 oz de cacao",
  };
  await api(
    path,
    a,
    "POST",
    { version: 0, items: [toothpaste, toothpaste] },
    422,
  );
  assert.deepEqual((await api<GroceryList>(path, a)).items, []);
  const pasted = await api<GroceryList>(path, a, "POST", {
    version: 0,
    items: [toothpaste, reviewed],
  });
  assert.deepEqual(pasted.items, [toothpaste, reviewed]);
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  const recipeRow = { recipeId: form.id, scale: 1 };
  await api(`${path}/${first}`, b, "PUT", { version: 0, item: recipeRow }, 404);
  const added = await api<GroceryList>(`${path}/${first}`, a, "PUT", {
    version: pasted.version,
    item: recipeRow,
  });
  const both = await api<GroceryList>(`${path}/${second}`, a, "PUT", {
    version: added.version,
    item: recipeRow,
  });
  const itemIds = [second, toothpaste.id, first, reviewed.id];
  const reordered = await api<GroceryList>(path + "/order", a, "PUT", {
    version: both.version,
    itemIds,
  });
  assert.deepEqual(
    reordered.items.map(({ id }) => id),
    itemIds,
  );
  const recipe = reordered.items[0];
  assert.ok("recipeId" in recipe);
  assert.equal(recipe.recipe.title, form.title);
  assert.equal(recipe.recipe.portions, 4);
  assert.deepEqual(
    recipe.recipe.ingredients.map(({ name, amount }) => [name, amount]),
    [
      ["Lait", 250],
      ["Sel", null],
    ],
  );

  async function state(list: GroceryList, state: GroceryList["state"]) {
    return api<GroceryList>(path + "/state", a, "PUT", {
      version: list.version,
      state,
    });
  }
  const shopping = await state(reordered, "READY");
  assert.equal(shopping.state, "READY");
  assert.ok(shopping.shopping);
  assert.equal(
    groceryPurchases({
      ...shopping.shopping,
      items: shopping.items,
    }).lines.find(({ key }) => key === `${milk.id}:ml`)?.amount,
    500,
  );
  await api(
    path,
    a,
    "PATCH",
    { version: shopping.version, note: "Bloquée" },
    422,
  );
  await api(
    path + "/order",
    a,
    "PUT",
    { version: shopping.version, itemIds },
    422,
  );
  await api(
    path,
    a,
    "POST",
    { version: shopping.version, items: [reviewed] },
    422,
  );
  await api(
    `${path}/${first}`,
    a,
    "PUT",
    { version: shopping.version, item: recipeRow },
    422,
  );
  await api(
    `${path}/${toothpaste.id}`,
    a,
    "DELETE",
    { version: shopping.version },
    422,
  );
  await api(
    path + "/state",
    a,
    "PUT",
    {
      version: reordered.version,
      state: "EDIT",
    },
    409,
  );
  assert.deepEqual(await api(path, aliceSecondDevice), shopping);
  const editing = await state(shopping, "EDIT");
  const scaled = await api<GroceryList>(`${path}/${first}`, a, "PUT", {
    version: editing.version,
    item: { ...recipeRow, scale: 2 },
  });
  const resumed = await state(scaled, "READY");
  assert.deepEqual(
    resumed.items.map(({ id }) => id),
    itemIds,
  );
  assert.deepEqual(
    resumed.items.filter((item) => "scale" in item).map(({ scale }) => scale),
    [1, 2],
  );
  // A saved recipe change invalidates grocery writes and updates the live baseline.
  const changed = {
    base: { recipeId: form.id, version: 1 },
    form: {
      ...form,
      ingredients: [
        { ...form.ingredients[0], amount: "250.0001" },
        form.ingredients[1],
      ],
    },
  };
  await api("draft/" + form.id, a, "PUT", { revision: 2, draft: changed });
  await api("recipes/" + form.id, a, "PUT", { revision: 3, draft: changed });
  await api(
    path + "/state",
    a,
    "PUT",
    {
      version: resumed.version,
      state: "EDIT",
    },
    409,
  );
  const latest = await api<GroceryList>(path, a);
  assert.ok(latest.shopping);
  const updatedMilk = groceryPurchases({
    ...latest.shopping,
    items: latest.items,
  }).lines.find(({ key }) => key === `${milk.id}:ml`);
  assert.ok(updatedMilk?.amount && updatedMilk.amount > 750);
  assert.deepEqual((await api<GroceryList>(path, b)).items, []);
  await assert.rejects(
    direct(null, "set_grocery_state", {
      p_version: 0,
      p_state: "READY",
    }),
    /42501/,
  );
  await assert.rejects(
    direct(alice, "set_grocery_state", {
      p_version: latest.version,
      p_state: "ARCHIVED",
    }),
    /PT422/,
  );

  await api("recipes/" + form.id, a, "DELETE", { version: 2 });
  const removed = await api<GroceryList>(path, aliceSecondDevice);
  assert.ok(removed.version > latest.version);
  assert.deepEqual(removed.items, [toothpaste, reviewed]);
});

test("a grocery paste resolves unique titles in order and keeps ambiguous names editable", async (t) => {
  const { api } = await fixture(t);
  const ingredient = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    custom("Farine"),
    201,
  );
  const form = ready(ingredient.id, "Crêpes du dimanche");
  const draft = { form, base: null };
  await api("draft/" + draft.form.id, a, "PUT", { revision: 0, draft });
  await api("recipes", a, "POST", { revision: 1, draft }, 201);
  const article = {
    id: crypto.randomUUID(),
    ingredientId: ingredient.id,
    amount: 125,
    unit: "g",
    label: "Farine",
  };
  const title = {
    id: crypto.randomUUID(),
    ingredientId: null,
    amount: null,
    unit: "piece",
    label: "Crepes du dimanche",
    recipeMatch: {
      title: "Crepes du dimanche",
      source: "- Crepes du dimanche",
    },
  };
  const list = await api<GroceryList>("grocery-list", a, "POST", {
    version: 0,
    items: [article, title],
  });
  assert.deepEqual(list.items[0], article);
  const recipe = list.items[1];
  assert.ok("recipeId" in recipe);
  assert.equal(recipe.recipeId, form.id);
  assert.equal(recipe.scale, 1);
  assert.equal(recipe.id, title.id);

  const privateList = await api<GroceryList>("grocery-list", b, "POST", {
    version: 0,
    items: [title],
  });
  assert.ok("label" in privateList.items[0]);
  const collision = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    custom(form.title),
    201,
  );
  const another = {
    ...title,
    id: crypto.randomUUID(),
    ingredientId: collision.id,
    label: collision.name,
  };
  const updated = await api<GroceryList>("grocery-list", a, "POST", {
    version: list.version,
    items: [another],
  });
  const ambiguous = updated.items.at(-1);
  assert.ok(ambiguous && "label" in ambiguous);
  assert.equal(ambiguous.ingredientId, null);
  assert.equal(ambiguous.source, title.recipeMatch.source);
  assert.deepEqual(await api("grocery-list", aliceSecondDevice), updated);
});

test("grocery snapshots supply current stock and settings for the browser checklist", async (t) => {
  const { api } = await fixture(t);
  const path = "grocery-list";
  const milk = { ...custom("Lait"), defaultUnit: "ml" };
  await api("ingredients", a, "POST", milk, 201);
  const form = ready(milk.id);
  form.ingredients[0] = { ...form.ingredients[0], amount: "2", unit: "cup" };
  const draft = { base: null, form };
  await api("draft/" + draft.form.id, a, "PUT", { revision: 0, draft });
  await api("recipes", a, "POST", { revision: 1, draft }, 201);

  const linked = {
    id: crypto.randomUUID(),
    ingredientId: milk.id,
    label: "Lait",
    amount: 250,
    unit: "ml",
  };
  const blank = { ...linked, id: crypto.randomUUID(), amount: null };
  const free = { ...linked, id: crypto.randomUUID(), ingredientId: null };
  const recipeId = crypto.randomUUID();
  const milkKey = `${milk.id}:ml`;
  const stock = [
    { amount: null, unit: "ml" },
    { amount: 100, unit: "g" },
    { amount: 1.2, unit: "cup" },
  ];
  const pantry = await api<StoredPantryItem>("pantry/" + milk.id, a, "PUT", {
    version: null,
    stock: { mode: "measured", quantities: stock },
  });
  const pasted = await api<GroceryList>(path, a, "POST", {
    version: 0,
    items: [blank, free, linked],
  });
  const added = await api<GroceryList>(path + "/" + recipeId, a, "PUT", {
    version: pasted.version,
    item: { recipeId: form.id, scale: 1 },
  });
  const original = await api<GroceryList>(path + "/state", a, "PUT", {
    version: added.version,
    state: "READY",
  });
  function plan(list: GroceryList, subtractPantry?: boolean) {
    assert.ok(list.shopping);
    return groceryPurchases(
      { ...list.shopping, items: list.items },
      subtractPantry,
    );
  }
  const milkPurchase = (list: GroceryList, subtractPantry?: boolean) =>
    plan(list, subtractPantry).lines.find(({ key }) => key === milkKey);
  assert.equal(milkPurchase(original)?.amount, 750);
  assert.equal(milkPurchase(original)?.toBuy, 450);
  assert.deepEqual(
    plan(original).lines.map(({ key }) => key),
    [blank.id, free.id, milkKey],
  );
  assert.equal(milkPurchase(original, false)?.toBuy, 750);
  assert.equal(
    (await api<PreferenceState>("preferences", a)).preferences.subtractPantry,
    true,
  );
  assert.deepEqual(await api(path, aliceSecondDevice), original);

  const changed = await api<StoredPantryItem>(
    "pantry/" + milk.id,
    aliceSecondDevice,
    "PUT",
    {
      version: pantry.version,
      stock: { mode: "measured", quantities: [{ amount: 400, unit: "ml" }] },
    },
  );
  await api(
    path + "/state",
    a,
    "PUT",
    { version: original.version, state: "EDIT" },
    409,
  );
  const latest = await api<GroceryList>(path, a);
  assert.equal(milkPurchase(latest)?.toBuy, 350);
  assert.deepEqual(await api("pantry", a), [changed]);
  assert.equal((await api<GroceryList>(path, b)).shopping, undefined);
});

test("retiring server checklists keeps the grocery list and removes the former API and RPCs", async (t) => {
  const item = crypto.randomUUID();
  const second = crypto.randomUUID();
  const ingredient = crypto.randomUUID();
  const { api, sql } = await fixture(t, true, async (filename, sql) => {
    if (filename !== "20261221002600_retire_server_shopping_checklists.sql")
      return;
    await sql(`
      insert into cookd_private.ingredients(account_id, id, name, normalized_name, default_unit, version)
        values ('${alice.id}', '${ingredient}', 'Aubergines', 'aubergines', 'piece', 1);
      insert into cookd_private.grocery_lists(account_id, state, note)
        values ('${alice.id}', 'READY', E'Prendre un sac\nAcheter du savon');
      insert into cookd_private.grocery_items(account_id, id, position, ingredient_id, label, amount, unit)
        values ('${alice.id}', '${item}', 1, '${ingredient}', 'Aubergines', 2, 'piece'),
          ('${alice.id}', '${second}', 2, '${ingredient}', 'Aubergines', 2, 'piece');
      update cookd_private.grocery_lists set checks = jsonb_build_object(
        '${item}', jsonb_build_object('identity', jsonb_build_array('${ingredient}'), 'amount', 2, 'unit', 'piece'),
        '${second}', jsonb_build_object('identity', jsonb_build_array('${ingredient}'), 'amount', 2, 'unit', 'piece')
      ) where account_id = '${alice.id}';
    `);
  });
  const list = await api<GroceryList>("grocery-list", a);
  assert.equal(list.state, "READY");
  assert.equal(list.note, "Prendre un sac\nAcheter du savon");
  assert.equal(list.items.length, 2);
  assert.equal("checked" in list, false);
  assert.deepEqual(Object.keys(list.shopping ?? {}).sort(), [
    "ingredients",
    "pantry",
    "settings",
  ]);
  await api("grocery-list/checks", a, "PUT", {}, 404);
  await api("grocery-list/deductions", a, "PUT", {}, 404);
  await api("shopping", a, "GET", undefined, 404);
  await api("shopping/checks", a, "PUT", {}, 404);
  assert.equal(
    await sql(`
    select count(*) from unnest(array[
      'public.cookd_replace_grocery_checks(bigint,jsonb)',
      'public.cookd_prune_grocery_checks(bigint,text[])',
      'public.cookd_set_grocery_deductions(bigint,boolean,text[])',
      'public.cookd_set_grocery_state(bigint,text,text[])',
      'public.cookd_get_shopping()',
      'public.cookd_set_shopping_check(uuid,text,jsonb)',
      'public.cookd_list_recipes(integer,bigint,uuid,text,boolean)'
    ]) as signatures(signature)
    where to_regprocedure(signature) is not null
  `),
    "0",
  );
});

test("finishing shopping atomically rotates the run and preserves the saved list", async (t) => {
  const { api, direct } = await fixture(t);
  const path = "grocery-list";
  const items = ["Lait", "Pain"].map((label) => ({
    id: crypto.randomUUID(),
    label,
    ingredientId: null,
    amount: 2,
    unit: "piece",
  }));
  const pasted = await api<GroceryList>(path, a, "POST", { version: 0, items });
  const noted = await api<GroceryList>(path, a, "PATCH", {
    version: pasted.version,
    note: "Prendre un sac",
  });
  const ready = await api<GroceryList>(path + "/state", a, "PUT", {
    version: noted.version,
    state: "READY",
  });
  assert.equal(ready.shoppingRunId, noted.shoppingRunId);
  const target = {
    version: ready.version,
    shoppingRunId: ready.shoppingRunId,
  };
  await api(path + "/finish", "", "POST", target, 401);
  await api(path + "/finish", b, "POST", target, 409);
  await api(
    path + "/finish",
    aliceSecondDevice,
    "POST",
    { ...target, version: noted.version },
    409,
  );
  await api(
    path + "/finish",
    a,
    "POST",
    { ...target, shoppingRunId: crypto.randomUUID() },
    409,
  );
  await assert.rejects(
    direct(null, "finish_grocery_shopping", {
      p_version: target.version,
      p_shopping_run_id: target.shoppingRunId,
    }),
    /42501/,
  );
  assert.deepEqual(await api(path, aliceSecondDevice), ready);
  const finished = await api<GroceryList>(path + "/finish", a, "POST", target);
  assert.equal(finished.version, ready.version + 1);
  assert.notEqual(finished.shoppingRunId, ready.shoppingRunId);
  assert.equal(finished.state, "EDIT");
  assert.deepEqual(finished.items, items);
  assert.equal(finished.note, noted.note);
  assert.deepEqual(await api(path, aliceSecondDevice), finished);
  const next = await api<GroceryList>(path + "/state", a, "PUT", {
    version: finished.version,
    state: "READY",
  });
  await api(path + "/finish", aliceSecondDevice, "POST", target, 409);
  assert.equal(next.shoppingRunId, finished.shoppingRunId);
  assert.deepEqual(await api(path, aliceSecondDevice), next);
});

test("pantry state and cooking sessions survive across devices and stay account scoped", async (t) => {
  const { api, direct, asUser } = await fixture(t);
  const anotherDevice = aliceSecondDevice;
  const flour = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    custom("Farine"),
    201,
  );
  const bobIngredient = await api<Ingredient>(
    "ingredients",
    b,
    "POST",
    custom(),
    201,
  );
  const pantry = `pantry/${flour.id}`;
  const measured = (amount: number | null) => ({
    mode: "measured",
    quantities: [{ amount, unit: "g" }],
  });

  assert.deepEqual(await api("pantry", a), []);
  const unknown = await api<StoredPantryItem>(pantry, a, "PUT", {
    version: null,
    stock: measured(null),
  });
  assert.deepEqual(await api("pantry", anotherDevice), [unknown]);
  const zero = await api<StoredPantryItem>(pantry, a, "PUT", {
    version: unknown.version,
    stock: measured(0),
  });
  assert.deepEqual(zero, {
    ingredientId: flour.id,
    version: zero.version,
    ...measured(0),
  });
  await api(pantry, anotherDevice, "DELETE", { version: unknown.version }, 409);
  const unchecked = await api<StoredPantryItem>(pantry, a, "PUT", {
    version: zero.version,
    stock: { ...measured(150), inStock: false },
  });
  assert.deepEqual(await api("pantry", anotherDevice), [unchecked]);
  assert.deepEqual(unchecked, {
    ingredientId: flour.id,
    version: unchecked.version,
    ...measured(150),
    inStock: false,
  });
  const qualitative = await api<StoredPantryItem>(pantry, a, "PUT", {
    version: unchecked.version,
    stock: { mode: "availability", availability: "low" },
  });
  assert.deepEqual(await api("pantry", a), [qualitative]);
  await api(pantry, a, "DELETE", { version: qualitative.version });
  assert.deepEqual(await api("pantry", a), []);
  assert.deepEqual(await api("ingredients", a), [flour]);
  const stock = await api<StoredPantryItem>(pantry, a, "PUT", {
    version: null,
    stock: measured(150),
  });
  await api(
    pantry,
    anotherDevice,
    "PUT",
    { version: zero.version, stock: measured(75) },
    409,
  );

  const first = ready(flour.id);
  first.ingredients[0].amount = "100";
  const second = ready(flour.id, "Pain");
  second.ingredients[0].amount = "100";
  for (const form of [first, second]) {
    const draft = { form, base: null };
    const started = await api<DraftState>("draft/" + form.id, a, "PUT", {
      revision: 0,
      draft,
    });
    await api("recipes", a, "POST", { revision: started.revision, draft }, 201);
  }
  const firstSession = `shopping/${first.id}`;
  const secondSession = `shopping/${second.id}`;
  assert.equal(await api(firstSession, a), null);
  const portionScale = {
    scaling: { method: "portions", portions: 8 },
    inputDraft: null,
  };
  await api(
    firstSession,
    a,
    "PUT",
    { version: null, ...portionScale, includedInShopping: true },
    422,
  );
  const firstSaved = await api<StoredSession>(firstSession, a, "PUT", {
    version: null,
    ...portionScale,
  });
  assert.deepEqual(await api(firstSession, anotherDevice), firstSaved);
  assert.equal(await api(firstSession, b), null);
  const scaled = (ingredientId: string, amount: number | null) => ({
    scaling: {
      method: "ingredient",
      ingredientId,
      target: { amount, unit: "g" },
    },
    inputDraft: null,
  });
  await api(
    secondSession,
    a,
    "PUT",
    { version: null, ...scaled(flour.id, null) },
    422,
  );
  await assert.rejects(
    direct(alice, "put_cooking_session", {
      p_id: second.id,
      p_version: null,
      p_session: scaled(flour.id, 0),
    }),
    /PT422/,
  );
  const secondSaved = await api<StoredSession>(secondSession, a, "PUT", {
    version: null,
    ...scaled(flour.id, 50),
  });

  const unfinished = {
    method: "ingredient",
    ingredientId: flour.id,
    portions: "",
    unit: "g",
    amount: "1/",
  };
  await api(secondSession, a, "PUT", {
    version: secondSaved.version,
    ...scaled(flour.id, 50),
    inputDraft: unfinished,
  });
  assert.deepEqual(
    (await api<StoredSession>(secondSession, anotherDevice)).inputDraft,
    unfinished,
  );
  await api(
    secondSession,
    anotherDevice,
    "PUT",
    { version: secondSaved.version, ...scaled(flour.id, 80) },
    409,
  );

  const restocked = await api<StoredPantryItem>(pantry, anotherDevice, "PUT", {
    version: stock.version,
    stock: measured(160),
  });
  assert.deepEqual(await api("pantry", a), [restocked]);

  await api(pantry, b, "PUT", { version: null, stock: measured(10) }, 404);
  await api(firstSession, b, "PUT", { version: null, ...portionScale }, 404);
  await api(
    firstSession,
    a,
    "PUT",
    { version: firstSaved.version, ...scaled(bobIngredient.id, 10) },
    422,
  );
  await api(
    firstSession,
    a,
    "PUT",
    {
      version: firstSaved.version,
      ...portionScale,
      inputDraft: { ...unfinished, ingredientId: bobIngredient.id },
    },
    404,
  );
  assert.deepEqual(await api("pantry", b), []);
  for (const table of [
    "pantry_items",
    "pantry_quantities",
    "cooking_sessions",
  ]) {
    await assert.rejects(
      asUser(alice, `delete from cookd_private.${table}`),
      /42501/,
    );
  }
  await api(`recipes/${first.id}`, a, "DELETE", { version: 1 });
  assert.equal(await api(firstSession, a), null);
  assert.equal(
    (await api<StoredSession>(secondSession, a)).recipeId,
    second.id,
  );
});

test("password sessions initialize one private empty kitchen per provider identity", async (t) => {
  const { api, response, sql } = await fixture(t, false);
  assert.equal(await sql("select count(*) from cookd_private.drafts"), "0");
  await api("me", "", "GET", undefined, 401);
  await api("me", "cookd_access=alice_access", "GET", undefined, 401);
  await api("me", sessionCookies("forged"), "GET", undefined, 401);
  await api(
    "auth/sign-in",
    "",
    "POST",
    { email: alice.email, password: "wrong-password" },
    401,
  );
  const signedIn = await response("auth/sign-in", "", "POST", {
    email: alice.email,
    password: "test-password",
  });
  assert.equal(signedIn.status, 200);
  assert.deepEqual(await signedIn.json(), {
    ...alice,
    displayName: "Compte " + alice.id,
    avatarVersion: null,
  });
  assert.equal(
    await sql("select account_id from cookd_private.preferences"),
    alice.id,
  );
  const cookies = signedIn.headers.getSetCookie();
  assert.equal(cookies.length, 3);
  assert.ok(
    cookies.every(
      (cookie) => cookie.includes("HttpOnly") && cookie.includes("Secure"),
    ),
  );
  const session = cookies.map((cookie) => cookie.split(";")[0]).join("; ");
  assert.equal(
    (await response("auth/refresh", session, "POST", {})).status,
    204,
  );
  assert.equal(
    (await response("auth/sign-out", session, "POST", {})).status,
    204,
  );
  const first = await api<{ id: string }>("me", session);
  assert.equal(first.id, alice.id);
  assert.deepEqual(await api("me", a), first);
  assert.notDeepEqual(await api("me", b), first);
  assert.equal(await sql("select count(*) from cookd_private.accounts"), "2");
  assert.deepEqual(await api("recipes", a), { items: [], nextCursor: null });
  assert.equal(
    await sql(
      "select to_regprocedure('public.cookd_list_recipes(integer,bigint,uuid)') is null",
    ),
    "t",
  );
  assert.deepEqual(await api("ingredients", a), []);
  assert.deepEqual(await api("draft", a), []);
  assert.deepEqual(await api("preferences", a), {
    version: 1,
    preferences: defaultPreferences(),
  });
  const crossOrigin = await response(
    "ingredients",
    a,
    "POST",
    custom(),
    "https://unrelated.test",
  );
  assert.equal(crossOrigin.status, 403);
});

test("prepared account deletion blocks avatar writes and cascades through the kitchen", async (t) => {
  const { api, sql, asUser, direct } = await fixture(t);
  const flour = await api<Ingredient>("ingredients", a, "POST", custom(), 201);
  const form = ready(flour.id);
  const fresh = { form, base: null };
  const path = "draft/" + form.id;
  await api(path, a, "PUT", { revision: 0, draft: fresh });
  await api("recipes", a, "POST", { revision: 1, draft: fresh }, 201);
  const editing = { form, base: { recipeId: form.id, version: 1 } };
  await api(path, a, "PUT", { revision: 2, draft: editing });
  await api("pantry/" + flour.id, a, "PUT", {
    version: null,
    stock: { mode: "measured", quantities: [{ unit: "g", amount: 100 }] },
  });
  await api("shopping/" + form.id, a, "PUT", {
    version: null,
    scaling: { method: "portions", portions: 8 },
    inputDraft: null,
  });
  await api("grocery-list/" + crypto.randomUUID(), a, "PUT", {
    version: 0,
    item: { ingredientId: flour.id, label: flour.name, amount: 125, unit: "g" },
  });
  await api("grocery-list", b, "PATCH", { version: 0, note: "Cuisine de Bob" });

  const prepare = `select public.cookd_prepare_account_deletion('${alice.id}');`;
  const avatar = `insert into storage.objects (bucket_id, name) values ('cookd-avatars', auth.uid() || '/avatar');`;
  await sql(
    "grant usage on schema storage to authenticated; grant insert on storage.objects to authenticated;",
  );
  await asUser(alice, avatar);
  await assert.rejects(asUser(alice, prepare), /42501/);
  assert.equal(await sql("set role service_role; " + prepare), "t");
  await assert.rejects(asUser(alice, avatar), /42501/);
  await asUser(bob, avatar);
  assert.equal(await sql("set role service_role; " + prepare), "t");
  assert.deepEqual(await api(path, a), { revision: 3, draft: editing });

  await sql(`
    delete from storage.objects where name = '${alice.id}/avatar';
    delete from auth.users where id = '${alice.id}';
  `);
  for (const table of [
    "preferences",
    "recipes",
    "recipe_ingredients",
    "recipe_steps",
    "drafts",
    "draft_lines",
    "draft_steps",
    "ingredients",
    "pantry_items",
    "pantry_quantities",
    "cooking_sessions",
    "grocery_lists",
    "grocery_items",
  ]) {
    assert.equal(
      await sql(
        `select count(*) from cookd_private.${table} where account_id = '${alice.id}';`,
      ),
      "0",
      table,
    );
  }
  assert.equal(await sql("select id from cookd_private.accounts;"), bob.id);
  assert.equal(
    await sql("select account_id from cookd_private.grocery_lists;"),
    bob.id,
  );
  assert.equal(
    await sql("select name from storage.objects;"),
    bob.id + "/avatar",
  );
  await assert.rejects(direct(alice, "profile"), /PT401/);
  await assert.rejects(direct(alice, "get_draft", { p_id: form.id }), /PT401/);
  await assert.rejects(asUser(alice, avatar), /42501/);
  assert.equal((await api<{ id: string }>("me", b)).id, bob.id);
});

test("each recipe draft resumes across devices and save or discard affects only that draft", async (t) => {
  const { api } = await fixture(t);
  const flour = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    { ...custom(), ...ingredientSuggestions[0] },
    201,
  );
  const other = await api<Ingredient>("ingredients", a, "POST", custom(), 201);
  const form = ready(flour.id);
  form.ingredients[0].amount = "1/";
  form.ingredients.push({
    ...newForm().ingredients[0],
    ingredientId: other.id,
  });
  form.ingredients.push(newForm().ingredients[0]);
  form.portions = "";
  form.steps[0].text = "";
  form.notes = "Pâte, ";
  const draft = { form, base: null };
  const path = "draft/" + form.id;
  const secondDraft = {
    base: null,
    form: { ...ready(flour.id, "Pain"), id: crypto.randomUUID() },
  };
  // Even the same line IDs in separate drafts belong to separate forms.
  secondDraft.form.ingredients[0].id = form.ingredients[0].id;
  secondDraft.form.steps[0].id = form.steps[0].id;
  const secondPath = "draft/" + secondDraft.form.id;
  const thirdDraft = { base: null, form: ready(flour.id, "Galettes") };
  const thirdPath = "draft/" + thirdDraft.form.id;
  await Promise.all([
    api(path, a, "PUT", { revision: 0, draft }),
    api(secondPath, aliceSecondDevice, "PUT", {
      revision: 0,
      draft: secondDraft,
    }),
    api(thirdPath, a, "PUT", { revision: 0, draft: thirdDraft }),
  ]);
  const listed = await api<{ id: string; title: string }[]>(
    "draft",
    aliceSecondDevice,
  );
  assert.deepEqual(
    listed.map(({ id, title }) => [id, title]).sort(),
    [form, secondDraft.form, thirdDraft.form]
      .map(({ id, title }) => [id, title])
      .sort(),
  );
  assert.deepEqual(await api("draft", b), []);
  assert.deepEqual(await api(path, b), { revision: 0, draft: null });
  assert.deepEqual(await api(path, aliceSecondDevice), {
    revision: 1,
    draft,
  });
  await api("recipes", a, "POST", { revision: 1, draft: secondDraft }, 201);
  assert.deepEqual(await api(secondPath, a), { revision: 2, draft: null });
  assert.deepEqual(await api(path, a), { revision: 1, draft });
  assert.deepEqual(await api(path, a, "DELETE", { revision: 1 }), {
    revision: 2,
    draft: null,
  });
  await api(path, a, "PUT", { revision: 1, draft }, 409);
  assert.deepEqual(await api(thirdPath, a), { revision: 1, draft: thirdDraft });
  assert.deepEqual(await api("draft", a), [
    { id: thirdDraft.form.id, title: "Galettes" },
  ]);
  assert.deepEqual(
    (await api<Ingredient[]>("ingredients", a)).map(({ id }) => id).sort(),
    [flour.id, other.id].sort(),
  );
});

test("final saves enforce shared validation, preserve order and prevent late autosaves", async (t) => {
  const { api, response } = await fixture(t);
  const first = await api<Ingredient>("ingredients", a, "POST", custom(), 201);
  const second = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    custom("Sel"),
    201,
  );
  const form = newForm();
  Object.assign(form, ready(first.id));
  form.notes = "Une pâte légère\n\nServir tiède.";
  form.favourite = true;
  form.prepMinutes = " 15 ";
  form.cookMinutes = "30";
  form.ingredients.push({
    ...newForm().ingredients[0],
    ingredientId: second.id,
    kind: "taste",
  });
  form.steps.push({ id: crypto.randomUUID(), text: "Servir." });
  const draft = { form, base: null };
  const draftPath = "draft/" + form.id;
  await api(draftPath, a, "PUT", { revision: 0, draft });
  for (const invalid of [
    { prepMinutes: "15,5" },
    { cookMinutes: "-1" },
    { notes: "x".repeat(60_101) },
    { ingredients: [{ ...form.ingredients[0], amount: "1/" }] },
    { ingredients: [{ ...form.ingredients[0], unit: "" }] },
    { steps: [{ ...form.steps[0], text: "  " }] },
  ]) {
    await api(
      "recipes",
      a,
      "POST",
      { revision: 1, draft: { ...draft, form: { ...form, ...invalid } } },
      422,
    );
    assert.deepEqual(await api(draftPath, aliceSecondDevice), {
      revision: 1,
      draft,
    });
  }
  assert.deepEqual(await api("recipes", a), { items: [], nextCursor: null });
  const result = await api<{ recipe: StoredRecipe; revision: number }>(
    "recipes",
    a,
    "POST",
    { revision: 1, draft },
    201,
  );
  assert.equal(result.revision, 2);
  assert.deepEqual(await api(draftPath, a), { revision: 2, draft: null });
  await api(draftPath, a, "PUT", { revision: 1, draft }, 409);
  assert.deepEqual(await api("recipes/" + form.id, a), result.recipe);
  assert.equal(result.recipe.prepMinutes, 15);
  assert.equal(result.recipe.cookMinutes, 30);
  assert.equal(result.recipe.notes, form.notes);
  assert.equal(result.recipe.ingredients[0].amount, 0.5);
  assert.deepEqual(result.recipe.ingredients[1], {
    id: form.ingredients[1].id,
    ingredientId: second.id,
    kind: "taste",
    amount: null,
    unit: null,
  });
  const list = await api<{ items: Record<string, unknown>[] }>("recipes", a);
  assert.equal(list.items[0].steps, undefined);
  assert.equal(list.items[0].ingredients, undefined);
  assert.equal(list.items[0].ingredientCount, 2);
  assert.equal(list.items[0].prepMinutes, 15);
  assert.equal(list.items[0].cookMinutes, 30);
  assert.equal(list.items[0].notesPreview, "Une pâte légère");
  assert.deepEqual(list.items[0].ingredientPreview, [first.id, second.id]);
  const secondDraft = { form: ready(first.id, "Pain"), base: null };
  await api("draft/" + secondDraft.form.id, a, "PUT", {
    revision: 0,
    draft: secondDraft,
  });
  await api("recipes", a, "POST", { revision: 1, draft: secondDraft }, 201);
  const page = await api<{
    items: Record<string, unknown>[];
    nextCursor: string;
  }>("recipes?limit=1", a);
  assert.equal(page.items.length, 1);
  const next = await api<typeof page>(
    "recipes?limit=1&cursor=" + encodeURIComponent(page.nextCursor),
    a,
  );
  assert.equal(next.items.length, 1);
  assert.notEqual(next.items[0].id, page.items[0].id);
  assert.equal(next.nextCursor, null);

  // The matching recipe is older than the first unfiltered page.
  for (const query of ["crepes", "PATE LEGERE", "sel"]) {
    const result = await api<typeof page>(
      `recipes?limit=1&q=${encodeURIComponent(query)}`,
      a,
    );
    assert.deepEqual(
      result.items.map((item) => item.id),
      [form.id],
    );
    assert.equal(result.nextCursor, null);
  }
  const favourites = await api<typeof page>(
    "recipes?limit=1&favourites=true",
    a,
  );
  assert.deepEqual(
    favourites.items.map((item) => item.id),
    [form.id],
  );
  assert.deepEqual(await api("recipes?q=pain&favourites=true", a), {
    items: [],
    nextCursor: null,
  });
  assert.deepEqual(await api("recipes?q=sel&favourites=true", b), {
    items: [],
    nextCursor: null,
  });

  const path = "recipes/" + form.id;
  const { cookMinutes: _cookMinutes, ...incompleteForm } = form;
  const editing = {
    form: {
      ...form,
      title: "Recette modifiée",
      steps: [...form.steps].reverse(),
      prepMinutes: "",
    },
    base: { recipeId: form.id, version: 1 },
  };
  await api(
    draftPath,
    a,
    "PUT",
    {
      revision: 2,
      draft: { ...editing, form: incompleteForm },
    },
    422,
  );
  await api(draftPath, a, "PUT", { revision: 2, draft: editing });
  const writes = await Promise.all([
    response(path, a, "PUT", { revision: 3, draft: editing }),
    response(path, aliceSecondDevice, "PUT", {
      revision: 3,
      draft: editing,
    }),
  ]);
  assert.deepEqual(writes.map(({ status }) => status).sort(), [200, 409]);
  const updated = await api<StoredRecipe>(path, a);
  assert.equal(updated.title, editing.form.title);
  assert.equal(updated.version, 2);
  assert.deepEqual(updated.steps, editing.form.steps);
  assert.equal(updated.prepMinutes, null);
  assert.equal(updated.cookMinutes, 30);
  const updatedList = await api<typeof list>("recipes?favourites=true", a);
  assert.equal(updatedList.items[0].prepMinutes, null);
  assert.equal(updatedList.items[0].cookMinutes, 30);
  assert.deepEqual(await api(draftPath, a), { revision: 4, draft: null });
  await api(draftPath, a, "PUT", { revision: 3, draft: editing }, 409);
});

test("a favourite change updates the filter and preserves the current draft and recipe", async (t) => {
  const { api } = await fixture(t);
  const ingredient = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    custom(),
    201,
  );
  const draft = { form: ready(ingredient.id), base: null };
  const draftPath = "draft/" + draft.form.id;
  await api(draftPath, a, "PUT", { revision: 0, draft });
  const { recipe } = await api<{ recipe: StoredRecipe }>(
    "recipes",
    a,
    "POST",
    { revision: 1, draft },
    201,
  );
  const path = "recipes/" + recipe.id;
  const editing = {
    base: { recipeId: recipe.id, version: recipe.version },
    form: { ...draft.form, notes: "Notes en cours" },
  };
  await api(draftPath, a, "PUT", { revision: 2, draft: editing });

  const toggle = { version: recipe.version, favourite: true };
  await api(path, b, "PATCH", toggle, 404);
  const changed = await api<{ recipe: StoredRecipe; draftState: DraftState }>(
    path,
    a,
    "PATCH",
    toggle,
  );
  assert.deepEqual(changed.recipe, { ...recipe, favourite: true, version: 2 });
  assert.deepEqual(changed.draftState, {
    revision: 4,
    draft: {
      base: { ...editing.base, version: 2 },
      form: { ...editing.form, favourite: true },
    },
  });
  assert.deepEqual(await api(path, aliceSecondDevice), changed.recipe);
  const filtered = await api<{ items: StoredRecipe[] }>(
    "recipes?favourites=true",
    a,
  );
  assert.deepEqual(
    filtered.items.map((item) => item.id),
    [recipe.id],
  );
  await api(path, a, "PATCH", toggle, 409);
  await api(draftPath, a, "PUT", { revision: 3, draft: editing }, 409);
  assert.deepEqual(await api(draftPath, aliceSecondDevice), changed.draftState);

  const unfavourited = await api<{
    recipe: StoredRecipe;
    draftState: DraftState;
  }>(path, a, "PATCH", { version: 2, favourite: false });
  assert.equal(unfavourited.recipe.favourite, false);
  assert.equal(unfavourited.draftState.draft?.form.favourite, false);
  assert.deepEqual(await api("recipes?favourites=true", a), {
    items: [],
    nextCursor: null,
  });
});

test("display names are required and case-insensitively unique at registration and rename", async (t) => {
  const { api, direct, sql } = await fixture(t);
  const newId = crypto.randomUUID();
  const duplicateId = crypto.randomUUID();
  await sql(`insert into auth.users (id, raw_user_meta_data)
    values ('${newId}', '{"display_name":"Jules"}');`);
  await assert.rejects(
    sql(`insert into auth.users (id, raw_user_meta_data)
      values ('${duplicateId}', '{"display_name":" jULES "}');`),
    /23505.*accounts_display_name_ci/,
  );
  assert.equal(
    await sql(`select count(*) from auth.users where id = '${duplicateId}'`),
    "0",
  );
  await assert.rejects(
    sql(`insert into auth.users (id, raw_user_meta_data)
      values ('${duplicateId}', jsonb_build_object('display_name', ' ' || chr(9))); `),
    /23514.*valid_display_name/,
  );
  await assert.rejects(
    direct(alice, "rename_profile", { p_display_name: "　" }),
    /PT422/,
  );
  await api("me", a, "PATCH", { displayName: "jules" }, 409);
  await api("me", a, "PATCH", { displayName: " " }, 422);
  const renamed = await api("me", a, "PATCH", { displayName: "  Anaïs  " });
  assert.deepEqual(renamed, {
    ...alice,
    displayName: "Anaïs",
    avatarVersion: null,
  });
  await api("me", b, "PATCH", { displayName: "ANAÏS" }, 409);
  assert.deepEqual(await api("me", a), renamed);
  assert.deepEqual(await api("me", b), {
    ...bob,
    displayName: "Compte " + bob.id,
    avatarVersion: null,
  });
});

test("version races, rollback and cross-account references leave both kitchens intact", async (t) => {
  const { api, response, sql } = await fixture(t);
  const flour = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    custom("Farine"),
    201,
  );
  const bobIngredient = await api<Ingredient>(
    "ingredients",
    b,
    "POST",
    custom(),
    201,
  );
  const bobDraft = { form: ready(bobIngredient.id, "Bob"), base: null };
  await api("draft/" + bobDraft.form.id, b, "PUT", {
    revision: 0,
    draft: bobDraft,
  });
  await api("recipes", b, "POST", { revision: 1, draft: bobDraft }, 201);
  const fresh = { form: ready(flour.id), base: null };
  const draftPath = "draft/" + fresh.form.id;
  await api(draftPath, a, "PUT", { revision: 0, draft: fresh });
  const saved = await api<{ recipe: StoredRecipe }>(
    "recipes",
    a,
    "POST",
    { revision: 1, draft: fresh },
    201,
  );
  const path = "recipes/" + saved.recipe.id;
  const editing = {
    form: { ...fresh.form, title: "Nouveau titre" },
    base: { recipeId: fresh.form.id, version: 1 },
  };
  await api(path, b, "GET", undefined, 404);
  await api(path, b, "PUT", { revision: 2, draft: editing }, 404);
  await api(path, b, "DELETE", { version: 1 }, 404);
  await api(
    "ingredients/" + flour.id,
    b,
    "PATCH",
    { version: 1, changes: { name: "Intrus" } },
    404,
  );
  await api(draftPath, b, "PUT", { revision: 2, draft: editing }, 404);
  const foreignDraft = { ...fresh, form: ready(bobIngredient.id) };
  await api(
    "draft/" + foreignDraft.form.id,
    a,
    "PUT",
    { revision: 0, draft: foreignDraft },
    404,
  );

  const writes = await Promise.all([
    response(draftPath, a, "PUT", { revision: 2, draft: editing }),
    response(draftPath, a, "PUT", {
      revision: 2,
      draft: { ...editing, form: { ...editing.form, title: "Course" } },
    }),
  ]);
  assert.deepEqual(writes.map(({ status }) => status).sort(), [200, 409]);
  const current = await api<DraftState>(draftPath, a);
  const foreignLine = {
    ...editing.form.ingredients[0],
    ingredientId: bobIngredient.id,
  };
  // The FK fails after the parent update and child deletes have executed in the transaction.
  await api(
    path,
    a,
    "PUT",
    {
      revision: 3,
      draft: {
        ...editing,
        form: { ...editing.form, ingredients: [foreignLine] },
      },
    },
    404,
  );
  assert.deepEqual(await api(path, a), saved.recipe);
  assert.deepEqual(await api(draftPath, a), current);
  const unrelated = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    custom("Beurre"),
    201,
  );
  await api("ingredients/" + unrelated.id, a, "PATCH", {
    version: 1,
    changes: { name: "Beurre salé" },
  });
  await api(
    "ingredients/" + unrelated.id,
    a,
    "PATCH",
    { version: 1, changes: { name: "Ancien" } },
    409,
  );
  for (const conversionRates of [
    [
      { from: "g", to: "ml", factor: 2 },
      { from: "ml", to: "piece", factor: 3 },
      { from: "g", to: "piece", factor: 5 },
    ],
    [
      { from: "package", to: "g", factor: 10 },
      { from: "g", to: "package", factor: 0.2 },
    ],
  ])
    await api(
      "ingredients/" + unrelated.id,
      a,
      "PATCH",
      { version: 2, changes: { conversionRates } },
      422,
    );

  const before = await api<{ items: { id: string }[] }>("recipes", b);
  assert.deepEqual(
    before.items.map(({ id }) => id),
    [bobDraft.form.id],
  );
  assert.deepEqual(
    (await api<typeof before>("recipes", a)).items.map(({ id }) => id),
    [fresh.form.id],
  );

  await sql(
    "update cookd_private.recipes set version = 2 where id = " +
      parameter("p_id", fresh.form.id),
  );
  await api(path, a, "PUT", { revision: 3, draft: editing }, 409);
  assert.deepEqual(await api(draftPath, a), current);
  await api(draftPath, a, "DELETE", { revision: 3 });
  await api(path, a, "DELETE", { version: 1 }, 409);
  await api(path, a, "DELETE", { version: 2 });
  await api(path, a, "GET", undefined, 404);
  assert.deepEqual(await api("recipes", b), before);
  assert.equal(recipeDraftSchema.safeParse(editing).success, true);
});

test("RLS and RPC grants prevent direct table writes and enforce the same ownership and validation", async (t) => {
  const { api, sql, asUser, direct } = await fixture(t);
  assert.equal(
    await sql(`
    select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'cookd_private' and relkind = 'r' and relrowsecurity
      and not has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
  `),
    "15",
  );
  await assert.rejects(direct(null, "list_ingredients"), /42501/);
  await assert.rejects(direct(null, "account"), /42501/);
  for (const name of [
    "account",
    "profile",
    "list_drafts",
    "get_grocery_list",
  ]) {
    await assert.rejects(
      asUser(alice, `select public.cookd_${name}();`, true),
      /PT401.*session_required/,
    );
  }
  await assert.rejects(
    direct(null, "discard_draft", { p_id: alice.id, p_revision: 0 }),
    /42501/,
  );
  await assert.rejects(
    asUser(alice, "update cookd_private.drafts set revision = 999;"),
    /42501/,
  );
  await assert.rejects(
    asUser(
      alice,
      "insert into cookd_private.ingredients(account_id, id) values (auth.uid(), gen_random_uuid());",
    ),
    /42501/,
  );
  await assert.rejects(
    asUser(bob, "delete from cookd_private.accounts where id = auth.uid();"),
    /42501/,
  );
  await assert.rejects(
    asUser(
      alice,
      "select cookd_private.clear_draft(auth.uid(), gen_random_uuid());",
    ),
    /42501/,
  );

  // Exercise RLS independently of the baseline schema/table grant protections.
  for (const cookie of [a, b]) {
    const form = newForm();
    await api("draft/" + form.id, cookie, "PUT", {
      revision: 0,
      draft: { form, base: null },
    });
  }
  await sql(
    "grant usage on schema cookd_private to authenticated; grant select, update on cookd_private.drafts to authenticated;",
  );
  assert.equal(
    await asUser(alice, "select account_id from cookd_private.drafts;"),
    alice.id,
  );
  assert.equal(
    await asUser(bob, "select account_id from cookd_private.drafts;"),
    bob.id,
  );
  assert.equal(
    await asUser(
      alice,
      "update cookd_private.drafts set revision = 999 returning revision;",
    ),
    "",
  );
  assert.equal(
    await sql("select max(revision) from cookd_private.drafts;"),
    "1",
  );
  await sql(
    "revoke usage on schema cookd_private from authenticated; revoke select, update on cookd_private.drafts from authenticated;",
  );

  const ingredient = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    custom(),
    201,
  );
  const foreign = await api<Ingredient>(
    "ingredients",
    b,
    "POST",
    custom(),
    201,
  );
  const form = ready(ingredient.id);
  const maybeDraft = recipeDraftSchema.parse({ form, base: null });
  const parsed = parseSavedForm(maybeDraft.form);
  assert.ok(parsed.success);
  const plan = { p_revision: 0, p_recipe_id: null, p_base_version: null };
  await assert.rejects(
    direct(alice, "put_draft", {
      ...plan,
      p_id: form.id,
      p_form: { ...form, account_id: bob.id },
    }),
    /PT422/,
  );
  await direct(alice, "put_draft", { ...plan, p_id: form.id, p_form: form });
  const save = { ...plan, p_revision: 1 };
  for (const invalid of [
    { portions: 0 },
    { notes: "😀".repeat(30_051) },
    { tags: ["Ancien mot-clé"] },
    { ingredients: [{ ...parsed.data.ingredients[0], unit: null }] },
    { ingredients: [{ ...parsed.data.ingredients[0], amount: null }] },
    { ingredients: [{ ...parsed.data.ingredients[0], kind: "taste" }] },
    { steps: [{ ...form.steps[0], text: "\u00a0" }] },
    { steps: [] },
  ])
    await assert.rejects(
      direct(alice, "save_recipe", {
        ...save,
        p_recipe: { ...parsed.data, ...invalid },
      }),
      /PT422/,
    );
  await assert.rejects(
    direct(alice, "save_recipe", {
      ...save,
      p_recipe: {
        ...parsed.data,
        ingredients: [
          { ...parsed.data.ingredients[0], ingredientId: foreign.id },
        ],
      },
    }),
    /PT404/,
  );
  await assert.rejects(
    direct(alice, "discard_draft", { p_id: form.id, p_revision: null }),
    /PT422/,
  );
  await assert.rejects(
    direct(alice, "discard_draft", { p_id: form.id, p_revision: 0 }),
    /PT409/,
  );
  await assert.rejects(
    direct(bob, "write_ingredient", {
      p_id: ingredient.id,
      p_version: 1,
      p_fields: { name: "Renamed" },
    }),
    /PT404/,
  );
  assert.deepEqual(await api("draft/" + form.id, a), {
    revision: 1,
    draft: maybeDraft,
  });
  assert.deepEqual(await api("recipes", a), { items: [], nextCursor: null });
  await direct(alice, "save_recipe", { ...save, p_recipe: parsed.data });
  await assert.rejects(direct(bob, "get_recipe", { p_id: form.id }), /PT404/);
  await assert.rejects(
    direct(bob, "delete_recipe", { p_id: form.id, p_version: 1 }),
    /PT404/,
  );
});

test("Postgres validates household conversions and serializes preferences with ingredient updates", async (t) => {
  const { api, response, direct } = await fixture(t);
  const milk = await api<Ingredient>(
    "ingredients",
    a,
    "POST",
    { ...custom("Lait"), defaultUnit: "ml" },
    201,
  );
  const initial = defaultPreferences();
  const revised = { ...initial, measures: { ...initial.measures, cup: 240 } };
  const edits = await Promise.all([
    response("ingredients/" + milk.id, a, "PATCH", {
      version: 1,
      changes: { conversionRates: [{ from: "cup", to: "ml", factor: 250 }] },
    }),
    response("preferences", a, "PUT", { version: 1, preferences: revised }),
  ]);
  assert.deepEqual(edits.map(({ status }) => status).sort(), [200, 422]);
  const saved = await api<{ version: number; preferences: typeof initial }>(
    "preferences",
    a,
  );
  assert.deepEqual(saved.preferences, edits[1].ok ? revised : initial);
  if (edits[1].ok)
    await assert.rejects(
      direct(alice, "write_ingredient", {
        p_id: milk.id,
        p_version: 1,
        p_fields: { conversionRates: [{ from: "cup", to: "ml", factor: 250 }] },
      }),
      /PT422/,
    );
  else
    await assert.rejects(
      direct(alice, "put_preferences", { p_version: 1, p_settings: revised }),
      /PT422/,
    );
  await assert.rejects(
    direct(alice, "put_preferences", { p_version: 0, p_settings: initial }),
    /PT422/,
  );
  assert.deepEqual(await api("preferences", b), {
    version: 1,
    preferences: initial,
  });
});
