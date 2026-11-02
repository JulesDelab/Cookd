import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { openDB } from "idb";
import {
  MAX_PREPARATION_TEXT_LENGTH,
  recipeToForm,
  newForm,
} from "../src/domain/model";
import { validateKitchen } from "../src/domain/validation";
import { fullBackup, recipeBackup, parseBackup } from "../src/domain/backup";
import {
  parsePreparationText,
  appendPreparationSteps,
} from "../src/domain/pastedPreparation";
import { recoverRecipes } from "../src/domain/recovery";
import { InstructionEditor } from "../src/ui/Instructions";
import { IndexedDBRepository } from "../src/storage/repository";
import { fixture } from "./fixtures";

const atLimit = "x".repeat(MAX_PREPARATION_TEXT_LENGTH),
  tooLong = atLimit + "x";
test("exactly 20,000 characters remain valid in saved recipes, active drafts and backups", async () => {
  assert.equal(MAX_PREPARATION_TEXT_LENGTH, 20000);
  const source = fixture();
  source.recipes[0].steps[0].text = atLimit;
  source.draft = {
    form: recipeToForm(source.recipes[0]),
    updatedAt: source.recipes[0].updatedAt,
  };
  const repo = new IndexedDBRepository(crypto.randomUUID());
  const saved = await repo.replaceKitchen(source, 0);
  assert.equal(validateKitchen(saved).recipes[0].steps[0].text.length, 20000);
  assert.equal((await repo.load()).draft!.form.steps[0].text, atLimit);
  assert.equal(
    parseBackup(JSON.stringify(fullBackup(saved))).data.draft!.form.steps[0]
      .text,
    atLimit,
  );
  assert.equal(
    parseBackup(JSON.stringify(recipeBackup(saved, saved.recipes[0]))).data
      .recipes[0].steps[0].text,
    atLimit,
  );
  repo.close();
});

test("20,001-character recipe and draft saves are rejected without changing stored records", async () => {
  const repo = new IndexedDBRepository(crypto.randomUUID());
  const before = await repo.replaceKitchen(fixture(), 0);
  const recipe = {
    ...before.recipes[0],
    steps: [{ id: "long", text: tooLong }],
  };
  const draft = { form: recipeToForm(recipe), updatedAt: recipe.updatedAt };
  await assert.rejects(() =>
    repo.commitChanges({ recipes: { put: [recipe] } }, before.revision),
  );
  assert.deepEqual(await repo.readRaw(), before);
  await assert.rejects(() => repo.commitChanges({ draft }, before.revision));
  assert.deepEqual(await repo.readRaw(), before);
  await assert.rejects(() =>
    repo.replaceKitchen({ ...before, recipes: [recipe] }, before.revision),
  );
  assert.deepEqual(await repo.readRaw(), before);
  assert.equal(recipe.steps[0].text, tooLong);
  assert.equal(draft.form.steps[0].text, tooLong);
  repo.close();
});

test("oversized recipe and draft imports fail without truncating files or changing the kitchen", async () => {
  const repo = new IndexedDBRepository(crypto.randomUUID());
  const saved = await repo.replaceKitchen(fixture(), 0);
  for (const kind of ["recipe", "draft"] as const) {
    const backup =
      kind === "recipe"
        ? recipeBackup(saved, saved.recipes[0])
        : fullBackup(saved);
    if (kind === "recipe") backup.data.recipes[0].steps[0].text = tooLong;
    else
      backup.data.draft = {
        form: { ...newForm(), steps: [{ id: "long", text: tooLong }] },
        updatedAt: saved.recipes[0].updatedAt,
      };
    const raw = JSON.stringify(backup);
    assert.throws(() => parseBackup(raw));
    assert.equal(JSON.stringify(backup), raw);
    assert.deepEqual(await repo.readRaw(), saved);
  }
  repo.close();
});

test("loading oversized stored steps fails without repair while recovery preserves all text", async () => {
  for (const kind of ["recipe", "draft"] as const) {
    const name = crypto.randomUUID(),
      repo = new IndexedDBRepository(name);
    const saved = await repo.replaceKitchen(fixture(), 0);
    const db = await openDB(name);
    if (kind === "recipe")
      await db.put(
        "recipes",
        { ...saved.recipes[0], steps: [{ id: "long", text: tooLong }] },
        saved.recipes[0].id,
      );
    else
      await db.put(
        "draft",
        {
          form: { ...newForm(), steps: [{ id: "long", text: tooLong }] },
          updatedAt: saved.recipes[0].updatedAt,
        },
        "current",
      );
    const raw = await repo.readRaw();
    await assert.rejects(() => repo.load());
    assert.deepEqual(await repo.readRaw(), raw);
    assert.ok(
      recoverRecipes(raw).recipes.some((recipe) =>
        recipe.text.includes(tooLong),
      ),
    );
    db.close();
    repo.close();
  }
});

test("the editor always uses the fixed cap without truncating a supplied value during rendering", () => {
  for (const text of [atLimit, tooLong]) {
    const markup = renderToStaticMarkup(
      createElement(InstructionEditor, {
        step: { id: "long", text },
        index: 0,
        onChange() {},
      }),
    );
    assert.match(markup, /maxlength="20000"/i);
    assert.ok(markup.includes(text));
  }
});

test("paste input and preview retain their existing 20,000-character rejection behavior", () => {
  assert.equal(parsePreparationText(atLimit)[0], atLimit);
  assert.equal(
    appendPreparationSteps(newForm(), atLimit).form.steps[0].text,
    atLimit,
  );
  assert.throws(() => parsePreparationText(tooLong), /20 000/);
  assert.throws(() => appendPreparationSteps(newForm(), tooLong), /20 000/);
  assert.equal(tooLong.length, 20001);
});
