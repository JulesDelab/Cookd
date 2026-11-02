# Architecture and data model

## Layers

| Source                                           | Responsibility                                                       |
| ------------------------------------------------ | -------------------------------------------------------------------- |
| `domain/model.ts`                                | Current types, empty state, raw forms, recipe validation and copying |
| `domain/ingredients.ts`                          | Name-only matching and ingredient editor validation                  |
| `domain/units.ts`                                | Ingredient conversion rates and purchase quantities                  |
| `domain/sessions.ts`                             | Pure scaling and unfinished-input resolution                         |
| `domain/shopping.ts`                             | Combined requirements, measured stock subtraction and suggestions    |
| `domain/instructions.ts`                         | Structured field editing and display formatting                      |
| `domain/schema.ts`, `domain/backup.ts`           | Bounded schemas, references, import decisions and validation         |
| `storage/repository.ts`, `storage/useKitchen.ts` | Atomic persistence, serialized writes and revision conflicts         |
| `ui/`                                            | React controls, French explanations and presentation                 |

Domain functions do not access storage, React or services. The UI reports durable saves only after the transaction completes. No dependencies or runtime services were added for these features.

## Current payload: v4 only

Ingredients contain only `id`, `name`, required `defaultUnit` (g/ml/piece), nullable `packageAmount` in that unit, and required `conversionRates` (from/to/factor). New/edit controls expose name, default unit and usual-package amount. Name-only matching never merges equal names automatically. There are no aliases, form metadata, detailed old package structures or ingredient migrations. Missing fields are rejected rather than inferred.

Recipe lines, measured pantry entries and ingredient scaling targets use `{amount, unit}`; recipe lines add identity and amount/taste fields. All quantities use current ingredient conversion rates at calculation time. Inline controls save rates independently of recipe/pantry quantities. Only ml-based ingredients receive automatic kitchen cup/spoon edges. No conversion snapshots are created, stored, imported or evaluated. Source quantities remain in their chosen units; equivalents are labelled separately.

Recipes contain stable ingredient-row IDs, one row per ingredient in complete recipes, and ordered stable-ID steps. A step is ordinary text or ordered text/duration/temperature parts. Every structured part has an ID; durations use s/min/h, temperatures C/F. Missing values are null, never zero. `cardInstructionStepId` selects one step, default null. Copying a recipe remaps all step/part IDs and the card reference together. Deleting a selected step clears the reference; reorder follows its ID.

The active editor stores raw numeric strings and stable IDs. Saved incomplete recipes retain null values; raw unfinished typing remains in the active draft. Complete recipes require positive quantities, unique ingredient IDs and complete structured fields. Draft duplicates can be reviewed and consolidated without silently dropping rows.

Pantry has one record per ingredient: measured entries, including deliberate zero or unknown amounts, or availability (`available`, `low`, `unavailable`, `unknown`). Multiple measured entries are preserved and shown before replacement. No record means untracked, not unlimited or zero.

`selection` contains one cooking session per recipe with explicit shopping inclusion, a portions or ingredient-target scaling choice, and an optional raw input draft. Derived totals are never stored. An invalid active draft suspends that session's calculations. Preferences include household measures, pantry subtraction, temperature display (Celsius by default), and rounding. The full-width Affichage et mesures card saves volumes, unit and rounding atomically without clearing grocery checkmarks or rewriting other records.

## Calculation rules

Portion factor = requested portions / saved portions. Ingredient factor = compatible target amount / saved ingredient amount. Duplicate, missing, qualitative or incompatible anchors return structured issues. Every measured row scales by the factor; qualitative rows, steps, times and temperatures remain unchanged. Sessions read the latest saved recipe. Opening a recipe alone does not add it to groceries.

Only g, ml, piece, cup, tbsp, tsp and package are supported. Kg/l and legacy fields are rejected at the schema boundary. Unfinished draft numbers keep their original text in the current unit. Native same-unit arithmetic needs no conversion. Compatible rates form bidirectional conversion paths; missing paths leave source quantities visible and mark unresolved comparisons. Regrouping preserves the first source unit. There is no density catalogue, cooking-yield inference or guessed cross-dimension conversion.

Shopping aggregates included sessions by ingredient and compatible base unit, then subtracts measured pantry entries once. Availability alone does not establish measured coverage. Unknown stock yields a quantity not covered by known stock, with a conditional purchase suggestion. Explicit absence yields a known shortage. Partial exports retain all unresolved issues.

Purchase suggestions use only an explicit usual-package amount in the ingredient default unit, after compatible stock subtraction, then ceiling rounding. No package amount means no invented package size or purchase count, including counted items. Twelve significant digits suppress floating-point overbuying without rounding tiny nonzero quantities to zero. Ingredient changes preserve existing checkmark keys and carry fully checked ingredient totals to changed row units. Hypothetical remaining stock is separate from inventory; planning, checking and cooking never consume stock.

## Instructions

The composer uses ordinary controls and a live sentence preview. Insertion splits the focused text block at the stored caret; without a position, insertion is at the end. Fields can move, be removed, or become ordinary text. Adjacent text merges without rewriting content. Parts render as escaped text, never executable expressions or HTML.

Temperature conversion uses affine formulas while retaining the original input. Ma cuisine controls the reading unit (Celsius by default) and independent nearest-multiple rounding for structured temperatures and metric quantities (both default to 5). Conversion precedes temperature rounding; ties choose the numerically higher multiple. Counts, portions, multipliers, household measures and fractional packages display at most one decimal, with `<0,1` for positive values that would round to zero. Metric amounts that would round to zero retain their normalized positive value. Display helpers normalize floating-point noise to twelve significant digits without modifying calculations or source data. Editor inputs/previews, conversion definitions, durations and free-text instructions retain their existing formatting. No step duration is treated as total recipe time, and no durations are automatically summed.

Cards show the chosen instruction as “Repère de cuisson · Étape N”, clamped visually to two lines with full accessible text. Editing follows the step ID. Missing/incomplete values are visibly incomplete; no replacement step is chosen automatically.

## Persistence and backups

`KitchenRepository.load()`, `readRaw()`, `reset()`, `commit(next, expectedRevision)` and `close()` form the storage boundary. Cookd 4.0.0 uses one shared `DATA_VERSION = 4` from `src/version.ts` for the kitchen schema, backup envelope and IndexedDB structure. `DATABASE_NAME` is the stable versionless identifier `cookd-kitchen`, with store `kitchen`, key `current`. Before opening this default database, Cookd enumerates this origin's IndexedDB databases and deletes names equal to `cookd` or starting with `cookd-`, always excluding `DATABASE_NAME`. No records are read or copied from retired databases, including provisional v4 records under former names. Cleanup is safe to repeat because the current kitchen is excluded. Custom repository names used by tests do not trigger cleanup. Databases outside Cookd's namespace are untouched. New databases start empty; upgrade callbacks only create a missing store and never delete an existing one. Current kitchens survive structural upgrades. Existing cooperating windows close on version-change/deletion requests. A blocked deletion or upgrade reports an error and asks the user to close other windows; remaining deletions stop until retry, which preserves data already in `cookd-kitchen`.

Only v4 payloads and backup envelopes are accepted. Strict schemas reject obsolete fields, unsupported units, missing ingredient fields and missing/null settings. Fresh kitchens receive 250/15/5 ml household measures, rounding 5/5, Celsius and pantry subtraction enabled from `defaultPreferences()`. There are no legacy defaults or temperature mappings. Each normal commit validates the snapshot and checks its revision inside a read/write transaction. The separate user-confirmed recovery reset atomically replaces `current` with an empty kitchen; its new revision prevents stale windows from restoring old data. Failed validation, reads, writes or manual resets never claim success or silently erase the current v4 kitchen.

When loading fails, `domain/recovery.ts` extracts readable recipes and the active draft independently from raw data. It does not call kitchen validation, convert quantities, round numbers, repair records, generate JSON or automatically restore anything. Text includes source wording, names and units, complete readable preparation fields, source and notes, with explicit missing-information markers. One malformed entry cannot block later entries. The recovery screen offers separate text downloads before a cancellable reset confirmation. Unreadable storage disables successful recovery through clear feedback rather than invented results.

Full exports preserve current data including drafts, session inputs and ingredient defaults/rates. Individual exports preserve original recipe units, referenced ingredient definitions, steps and card reference, excluding stock and sessions. Imports validate bounded values, IDs, references and complete-recipe rules before committing; there is no normalization or legacy conversion. Same-ID identical definitions may be reused automatically. Conflicts and likely name matches require deliberate mapping. Reusing an ingredient keeps its local conversions and package amount; choosing a new ingredient retains the imported rates. Household volumes come from local preferences during merge. Mappings creating duplicate ingredient IDs within a recipe are rejected.

Merge preserves local pantry, sessions, preferences and active draft. Replacement restores the full snapshot after typed confirmation. The preview revision must still match; the repository rechecks atomically. No silent recipe overwrite occurs.

## Website hosting and lifecycle

Vite builds static HTML, hashed JavaScript and CSS, and an ordinary SVG favicon with base `/`. Navigation uses React view state without changing the pathname, so hosting needs no route fallback. `npm run build` runs the existing tests and typecheck before Vite. Cloudflare Workers Builds installs from the lockfile with `npm ci`, runs that build, and deploys only the static directory `./dist` configured in `wrangler.jsonc`.

The Wrangler configuration has no `main`, custom Worker script or runtime bindings. Cloudflare serves static files only. Wrangler 4.152.0 is an exact development dependency pinned by the lockfile. Both local verification and the dashboard deploy command use `npm exec -- wrangler` to select that installed CLI; the application build itself performs no deployment. `.node-version` selects Node 22.22.0, above the existing 22.12 minimum. Generated `.wrangler/` state is ignored by Git and is separate from browser IndexedDB.

The browser uses normal HTTP caching. Cookd has no service worker, manifest, installation flow or application-managed asset cache. Reloading loads the published website. No worker retirement or cache deletion code is needed. The one-time IndexedDB release reset is independent of asset caching.

IndexedDB persistence is independent of website assets and survives ordinary browser restarts. The database name, store and key stay stable; the current structure, payload and backups all use version 4. Each device/browser profile/origin has its own kitchen. Clearing site data removes that kitchen. Changing from localhost to a hosted URL, or from `workers.dev` to a custom domain, requires export at the old origin and import at the new one to transfer the kitchen. There is no backend, account or cross-device synchronization.
