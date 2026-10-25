# Architecture and data model

## Layers

| Source                                           | Responsibility                                                       |
| ------------------------------------------------ | -------------------------------------------------------------------- |
| `domain/model.ts`                                | Current types, empty state, raw forms, recipe validation and copying |
| `domain/ingredients.ts`                          | Identity, explicit aliases and reviewed suggestions                  |
| `domain/units.ts`                                | Captured conversions and purchase definitions                        |
| `domain/sessions.ts`                             | Pure scaling and unfinished-input resolution                         |
| `domain/shopping.ts`                             | Combined requirements, measured stock subtraction and suggestions    |
| `domain/instructions.ts`                         | Structured field editing and display formatting                      |
| `domain/schema.ts`, `domain/backup.ts`           | Bounded schemas, references, import decisions and validation         |
| `storage/repository.ts`, `storage/useKitchen.ts` | Atomic persistence, serialized writes and revision conflicts         |
| `ui/`                                            | React controls, French explanations and presentation                 |

Domain functions do not access storage, React or services. The UI reports durable saves only after the transaction completes. No dependencies or runtime services were added for these features.

## Current payload: v3 only

Ingredients retain stable IDs, original names, explicit aliases and distinct raw/cooked/dried forms. A preferred `purchasePackage` has its own definition ID, label, optional net content, optional usable content and an explicit quantity basis. An unspecified basis remains unspecified; net content never supplies a missing usable or drained weight.

Recipe lines, measured pantry entries and ingredient scaling targets use `{amount, unit, conversionSnapshot}`. A snapshot stores the configurable conversion factor, base unit and source definition. Packages include label, contents and basis; a conversion through pieces captures the piece weight too. Intrinsic metric quantities need no snapshot. Defaults apply when the user selects a new unit/ingredient. Editing only an amount retains its snapshot. Applying the current definition is a separate explicit action showing the effect.

Recipes contain stable ingredient-row IDs, one row per ingredient in complete recipes, and ordered stable-ID steps. A step is ordinary text or ordered text/duration/temperature parts. Every structured part has an ID; durations use s/min/h, temperatures C/F. Missing values are null, never zero. `cardInstructionStepId` selects one step, default null. Copying a recipe remaps all step/part IDs and the card reference together. Deleting a selected step clears the reference; reorder follows its ID.

The active editor stores raw numeric strings and stable IDs. Saved incomplete recipes retain null values; raw unfinished typing remains in the active draft. Complete recipes require positive quantities, unique ingredient IDs and complete structured fields. Draft duplicates can be reviewed and consolidated without silently dropping rows.

Pantry has one record per ingredient: measured entries, including deliberate zero or unknown amounts, or availability (`available`, `low`, `unavailable`, `unknown`). Multiple measured entries are preserved and shown before replacement. No record means untracked, not unlimited or zero.

`selection` contains one cooking session per recipe with explicit shopping inclusion, a portions or ingredient-target scaling choice, and an optional raw input draft. Derived totals are never stored. An invalid active draft suspends that session's calculations. Preferences include household measures, pantry subtraction and temperature display (`entered` by default).

## Calculation rules

Portion factor = requested portions / saved portions. Ingredient factor = compatible target amount / saved ingredient amount. Duplicate, missing, qualitative or incompatible anchors return structured issues. Every measured row scales by the factor; qualitative rows, steps, times and temperatures remain unchanged. Sessions read the latest saved recipe. Opening a recipe alone does not add it to groceries.

g/kg and ml/l normalize intrinsically. Household measures, packages and mass-per-piece use captured definitions. There is no density, cooking-yield or inferred cross-dimension conversion. Undefined quantities stay unresolved, even if a new default is subsequently defined.

Shopping aggregates included sessions by ingredient and compatible base unit, then subtracts measured pantry entries once. Availability alone does not establish measured coverage. Unknown stock yields a quantity not covered by known stock, with a conditional purchase suggestion. Explicit absence yields a known shortage. Partial exports retain all unresolved issues.

Purchase suggestions use the current compatible preferred package or explicit piece weight, then ceiling rounding. Recipe quantities remain precise fractions. Twelve significant digits suppress floating-point overbuying without rounding tiny nonzero quantities to zero. Hypothetical remaining stock is separate from actual inventory. Planning, checking and cooking never consume stock.

## Instructions

The composer uses ordinary controls and a live sentence preview. Insertion splits the focused text block at the stored caret; without a position, insertion is at the end. Fields can move, be removed, or become ordinary text. Adjacent text merges without rewriting content. Parts render as escaped text, never executable expressions or HTML.

Temperature conversion uses affine formulas while retaining the original input. Ma cuisine controls the reading unit (Celsius by default) and independent nearest-multiple rounding for structured temperatures and metric quantities (both default to 5). Conversion precedes temperature rounding; ties choose the numerically higher multiple. Counts, portions, multipliers, household measures and fractional packages display at most one decimal, with `<0,1` for positive values that would round to zero. Metric amounts that would round to zero retain their normalized positive value. Display helpers normalize floating-point noise to twelve significant digits without modifying calculations or source data. Editor inputs/previews, conversion definitions, durations and free-text instructions retain their existing formatting. No step duration is treated as total recipe time, and no durations are automatically summed.

Cards show the chosen instruction as “Repère de cuisson · Étape N”, clamped visually to two lines with full accessible text. Editing follows the step ID. Missing/incomplete values are visibly incomplete; no replacement step is chosen automatically.

## Persistence and backups

`KitchenRepository.load()`, `commit(next, expectedRevision)` and `close()` remain the adapter boundary for possible future storage. The current IndexedDB database is `cookd-kitchen-v3`, structural database version 1, store `kitchen`, key `current`. Structural database version is separate from payload version. Each commit validates the snapshot, checks the expected revision inside a read/write transaction, and writes everything with a monotonic revision. Failed validation or stale writes leave existing data intact. Invalid stored data never resets the kitchen.

Only v3 payloads and backup envelopes are accepted. Within v3, the optional rounding block falls back to nearest-five defaults when absent; supplied blocks are strict and complete. Legacy `temperatureDisplay: "entered"` resolves to Celsius while explicit C/F choices are preserved. No earlier-version reader or database reset is used. Earlier databases are neither opened nor erased. Unsupported backups receive an error before any changes. The user's supplied recipe exports were converted once into deliverable JSON outside app source; this is not a runtime import path.

Full exports preserve all supported data including drafts and session inputs. Individual exports preserve the original recipe and referenced definitions, captured conversions, steps and card reference, excluding stock and sessions. Imports validate bounded values, units, IDs, references, conversion consistency and complete-recipe rules before committing. Same-ID identical definitions may be reused automatically. Conflicts and likely name matches require deliberate mapping. Local defaults do not reinterpret imported snapshots. Cross-form mappings and mappings creating duplicate recipe rows are rejected.

Merge preserves local pantry, sessions, preferences and active draft. Replacement restores the full snapshot after typed confirmation. The preview revision must still match; the repository rechecks atomically. No silent recipe overwrite occurs.

## Website hosting and lifecycle

Vite builds static HTML, hashed JavaScript and CSS, and an ordinary SVG favicon with base `/`. Navigation uses React view state without changing the pathname, so hosting needs no route fallback. `npm run build` runs the existing tests and typecheck before Vite. Cloudflare Workers Builds installs from the lockfile with `npm ci`, runs that build, and deploys only the static directory `./dist` configured in `wrangler.jsonc`.

The Wrangler configuration has no `main`, custom Worker script or runtime bindings. Cloudflare serves static files only. Wrangler 4.152.0 is an exact development dependency pinned by the lockfile. Both local verification and the dashboard deploy command use `npm exec -- wrangler` to select that installed CLI; the application build itself performs no deployment. `.node-version` selects Node 22.22.0, above the existing 22.12 minimum. Generated `.wrangler/` state is ignored by Git and is separate from browser IndexedDB.

The browser uses normal HTTP caching. Cookd has no service worker, manifest, installation flow or application-managed asset cache. Reloading loads the published website. No worker retirement code is needed because this project has not been deployed; no cache deletion or database migration is performed.

IndexedDB persistence is independent of website assets and survives ordinary browser restarts. The database name, structural version, store and key are unchanged. Each device/browser profile/origin has its own kitchen. Clearing site data removes that kitchen. Changing from localhost to a hosted URL, or from `workers.dev` to a custom domain, requires export at the old origin and import at the new one to transfer the kitchen. There is no backend, account or cross-device synchronization.
