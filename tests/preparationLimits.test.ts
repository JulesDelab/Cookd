import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MAX_PREPARATION_TEXT_LENGTH,
  recipeToForm,
  newForm,
} from "../src/domain/model";
import { parseSavedForm, recipeDraftSchema } from "../src/app/schema";
import { fullBackup } from "../src/domain/backup";
import {
  parsePreparationText,
  appendPreparationSteps,
} from "../src/domain/pastedPreparation";
import { InstructionEditor } from "../src/ui/Instructions";
import { fixture } from "./fixtures";

const atLimit = "x".repeat(MAX_PREPARATION_TEXT_LENGTH);
const tooLong = atLimit + "x";

function draftAtLimit() {
  const form = newForm();
  form.title = "Crêpes";
  form.portions = "2";
  form.ingredients[0].ingredientId = crypto.randomUUID();
  form.ingredients[0].amount = "100";
  form.steps[0].text = atLimit;
  return recipeDraftSchema.parse({ form, base: null });
}

test("20,000-character steps survive draft validation, final save and rescue export", () => {
  assert.equal(MAX_PREPARATION_TEXT_LENGTH, 20000);
  const draft = draftAtLimit();
  assert.equal(draft.form.steps[0].text, atLimit);
  const saved = parseSavedForm(draft.form);
  assert.ok(saved.success);
  assert.equal(saved.data.steps[0].text, atLimit);

  const kitchen = fixture();
  kitchen.recipes[0].steps[0].text = atLimit;
  kitchen.draft = {
    form: recipeToForm(kitchen.recipes[0]),
    updatedAt: kitchen.recipes[0].updatedAt,
  };
  const rescued = fullBackup(kitchen).data;
  assert.equal(rescued.recipes[0].steps[0].text, atLimit);
  assert.equal(rescued.draft?.form.steps[0].text, atLimit);
});

test("20,001-character recipe and draft submissions are rejected without truncation", () => {
  const draft = draftAtLimit();
  draft.form.steps[0].text = tooLong;
  assert.equal(recipeDraftSchema.safeParse(draft).success, false);
  assert.equal(parseSavedForm(draft.form).success, false);
  assert.equal(draft.form.steps[0].text, tooLong);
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
