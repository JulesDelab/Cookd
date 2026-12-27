# Cookd architecture

Vite builds the React app served at / by Cloudflare Static Assets. The Worker handles /api requests, verifies the signed-in session with Supabase Auth, and calls Postgres functions with the same session. Postgres stores data by account and checks ownership and versions on writes.

See the [README](../README.md) for setup and verification. The [roadmap](ROADMAP.md) and [design notes](DESIGN.md) cover proposed changes.

## Code map

| Location                                       | Responsibility                                                                 |
| ---------------------------------------------- | ------------------------------------------------------------------------------ |
| [src/app](../src/app/)                         | Sign-in, navigation, API client, and schemas shared with the Worker            |
| [src/ui](../src/ui/)                           | Editor, pantry, shopping, and French Canadian display                          |
| [src/domain](../src/domain/)                   | Recipe parsing, conversions, scaling, shopping calculations, and rescue export |
| [src/storage](../src/storage/)                 | Draft autosave scheduling and conflict handling                                |
| [src/worker](../src/worker/)                   | Authenticated API routes and Postgres calls                                    |
| [supabase/migrations](../supabase/migrations/) | Account-scoped tables, validation, and transactional writes                    |

## Recipes and drafts

A recipe requires a title, positive portions, at least one ingredient, and at least one preparation step. Each ingredient appears once with a positive quantity or “au goût”. Ingredients keep their own IDs, default units, optional usual package amounts, and conversion rates.

The account has one active draft. Autosave keeps raw input, including incomplete fractions. Leaving the editor flushes pending draft changes. Final save checks the draft revision and writes the recipe and clears the draft in one transaction. A conflict pauses autosave until the cook loads the latest copy.

If saving fails, **Télécharger une copie du brouillon (JSON)** downloads the current form, including unsaved input, in the version 5 rescue format. The file includes the ingredients, settings and any saved recipe already loaded in the editor. Use it to recover the draft text and quantities manually.

## Pantry and shopping

Pantry tracking is independent of the ingredient picker. Measured quantities can be unknown or zero, and an ingredient can also have a qualitative availability. A missing entry means the ingredient is untracked.

Sessions scale recipes by portions or by a target amount for one measured ingredient. Shopping combines compatible units across included recipes and can deduct measured stock once from the total. Incomplete scaling input and unresolved conversions are flagged. A shopping check captures the result for an ingredient and unit. It appears checked when the required quantity, shortage, stock certainty and package count match that result. Checking leaves pantry stock intact.

## Preparation and display

Preparation steps and pasted previews support up to 20,000 characters. The editor retains the text and units as entered. Recognized temperatures can be converted for display when the saved steps use one source unit. Ingredient hints use the saved recipe’s ingredients. Settings control temperature display, rounding, and the volumes used for a cup, tablespoon, and teaspoon.
