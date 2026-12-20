# Cookd architecture

Cookd runs in the browser. Vite bundles React, TypeScript, CSS and the icon into static files served at `/`. React switches views in memory. There is no application server, service worker or external data service.

See the [README](../README.md) for setup, backup instructions and verification. The [roadmap](ROADMAP.md) and [design notes](DESIGN.md) cover proposed changes.

## Code map

| Location                                        | Responsibility                                                                                            |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| [App.tsx](../src/App.tsx) and [ui/](../src/ui/) | Navigation, forms, cooking previews and French Canadian display                                           |
| [domain/](../src/domain/)                       | TypeScript models, validation, recipe parsing, calculations and imports, independent of React and storage |
| [storage/](../src/storage/)                     | Serialized updates, draft scheduling and IndexedDB transactions through `idb`                             |
| [tests/](../tests/)                             | Node test runner with `tsx`, `fake-indexeddb` and static React rendering                                  |

## Kitchen model

[model.ts](../src/domain/model.ts) defines the types. [schema.ts](../src/domain/schema.ts) bounds stored values with Zod. [validation.ts](../src/domain/validation.ts) checks uniqueness, references and ready-recipe rules.

- **Ingredients** have stable IDs, a name, a default unit (`g`, `ml` or `piece`), an optional usual package amount in that unit and ingredient-specific conversion rates. Name matches suggest candidates. Equal names can refer to different IDs.
- **Ready recipes** require a title, positive portions, at least one ingredient and at least one nonempty step. Each ingredient appears once with a positive amount or “to taste”. Copies get new recipe, line and step IDs and keep ingredient references.
- **Drafts** have two representations. The single active editor keeps raw strings. Saved incomplete recipes use parsed numbers or null and can contain duplicate lines pending review.
- **Pantry** records hold measured entries or an availability state per ingredient. Zero means known empty, null means unknown and a missing record means untracked.
- **Sessions** keep one scaling choice per recipe, an optional unfinished input and explicit shopping inclusion. Invalid input suspends calculation. A preview can update ingredient hints before persistence finishes.

## Scaling and groceries

[units.ts](../src/domain/units.ts) supports the three default units plus `cup`, `tbsp`, `tsp` and `package`. Same-unit arithmetic needs no conversion. Rates work in both directions. Only ml-based ingredients automatically use kitchen volumes, initially 250, 15 and 5 ml respectively. Calculations use current definitions and preserve source quantities.

[sessions.ts](../src/domain/sessions.ts) divides requested portions by saved portions, or a compatible ingredient target by its original quantity. Only measured lines scale. Steps, times and temperatures stay unchanged.

[shopping.ts](../src/domain/shopping.ts) groups compatible requirements by ingredient and unit, then optionally subtracts measured stock once. Unknown stock makes suggestions conditional. Missing conversions and incompatible quantities remain visible in partial lists and exports.

Purchase counts round uncovered amounts up to whole packages when a usual size is defined. Intermediate rounding to 12 significant digits can produce an extra package at an exact boundary. Shopping totals are derived. Checkmarks persist separately and never consume pantry stock.

## Preparation and display

- Recipes allow up to 500 ingredient lines and 500 ordered `{id, text}` steps. Each step, paste input and paste preview is limited to 20,000 characters. React renders the source as escaped text.
- Ingredient hints match recipe names, prefer longer matches and tolerate case, accents and common plurals. Each hint gives the session total for that ingredient.
- The recipe summary shows a duration or temperature only for a single recognized occurrence of that kind across all steps. It cannot distinguish resting from cooking. A temperature range counts as two occurrences.
- Recognized temperatures convert only when the entire preparation uses one source unit. Mixed Celsius and Fahrenheit stay literal. Display defaults to Celsius and rounds metric amounts and temperatures independently to the nearest five. Editing, notes, backups and recovery retain source text.

## Persistence and recovery

[version.ts](../src/version.ts) separates kitchen and backup format **5** from IndexedDB layout **6**. The database is `cookd-kitchen`.

| Stores                                         | Keys and contents                                                            |
| ---------------------------------------------- | ---------------------------------------------------------------------------- |
| `recipes`, `ingredients`, `pantry`, `sessions` | Recipe ID, ingredient ID, ingredient ID and recipe ID respectively           |
| `draft`, `preferences`, `checked`              | One `current` value per store                                                |
| `metadata`                                     | Layout, schema version, kitchen revision and ordered IDs for each collection |

1. [repository.ts](../src/storage/repository.ts) initializes an empty kitchen atomically. Loading validates the entire snapshot. Incompatible layouts and invalid records stop initialization without automatic deletion.
2. [useKitchen.ts](../src/storage/useKitchen.ts) serializes updates against the latest committed state. [changes.ts](../src/storage/changes.ts) validates changed records and affected references using indexes.
3. A transaction checks the kitchen-wide revision, writes affected records and advances the revision. Even unrelated edits in a stale window conflict. Memory and indexes update only after commit.
4. [autosave.ts](../src/storage/autosave.ts) schedules the latest draft after 600 ms of inactivity or five seconds of continuous edits. Leaving the editor flushes pending work. Explicit save waits for any active write and commits the recipe and draft removal together. Conflicts block retries until reload.

[backup.ts](../src/domain/backup.ts) accepts only v5 files. Import checks the preview revision before an atomic merge or replacement. Merges use local household measures. Conflicting ingredient matches need review, and mappings that collapse distinct ingredients within a recipe are rejected. Same-ID recipes can be kept or copied.

[recovery.ts](../src/domain/recovery.ts) extracts readable current-format recipes and the active draft as text without repairing storage. A confirmed reset replaces supported records atomically. For an incompatible structure, reset deletes the configured database before recreating it. That deletion cannot be rolled back.
