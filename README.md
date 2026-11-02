# Cookd

A personal recipe book that starts empty. Add your own recipes, keep a local kitchen, and turn selected recipes into one shopping list. This beta is a regular browser website with **no backend, accounts or cross-device synchronization**. Nothing has been pushed or deployed as part of this preparation.

L’interface est en français canadien (`fr-CA`). Entrez vos recettes et vos ingrédients dans vos propres mots : Cookd ne les traduit pas. Aucun service de traduction ni sélecteur de langue n’est utilisé. L’application utilise uniquement le format de données et de sauvegarde actuel, version 5.

## Development

Use Node.js **22.12 or newer** and npm. `.node-version` selects **22.22.0**, the version verified locally and specified for Cloudflare Builds. Install the exact dependencies from the committed `package-lock.json` with `npm ci`. On Windows PowerShell, use `npm.cmd` if script execution policy blocks `npm`.

```powershell
npm ci
npm run dev
```

Open **http://127.0.0.1:5173/**. Vite serves the website files; it is not an application backend.

```powershell
npm test
npm run typecheck
npm run build
npm run preview
```

`npm run build` runs all existing tests, then typecheck, then Vite. A failing check stops the build before deployment. The production output is `dist/`. Preview it at **http://127.0.0.1:4173/**. Use an HTTP server rather than opening `index.html` as a file. Preview is for local verification, not production hosting. `npm run format` formats source, tests, configuration and documentation.

Vite’s base is `/`: JavaScript, CSS and the ordinary SVG favicon load at the domain root. Navigation switches views inside the page without changing the pathname, so recipe, pantry, planning and settings views need no route rewrites or SPA fallback.

### Local Cloudflare verification

Wrangler **4.152.0** is an exact development dependency installed by `npm ci`; the lockfile pins its dependency tree. Use the project’s installed CLI:

```powershell
npm exec -- wrangler --version
npm run build
npm exec -- wrangler deploy --dry-run
npm exec -- wrangler dev --local --ip 127.0.0.1 --port 4217
```

Use a free dedicated test port, then open **http://127.0.0.1:4217/**. `--dry-run` checks the deployment configuration without publishing. `dev --local` serves the production assets locally, without a remote preview or tunnel. Neither command requires a Cloudflare login for this static-only configuration. Stop only that terminal’s test server with Ctrl+C when finished. The verification run disables Wrangler metrics with the process environment variable `WRANGLER_SEND_METRICS=false`.

`.wrangler/` is ignored by Git. Wrangler’s generated local state is separate from the kitchen in browser IndexedDB; do not clear browser site data to reset a test. A different test port gives a separate kitchen. See the [verification record](docs/VERIFICATION.md) for the checked flows and remaining live-deployment limitations.

## Cloudflare Workers Static Assets setup

Cloudflare hosts only the static files in `dist/`. `wrangler.jsonc` contains the name `cookd`, a compatibility date and the asset directory. There is no custom Worker script, runtime binding, backend or Cloudflare Vite plugin. Nothing has been committed, pushed, deployed or authenticated during this preparation.

When you are ready to publish:

1. Merge changes into the production branch **`main`** when ready to publish. Pull requests from other branches run preview builds. Keep **JulesDelab/Cookd private**; the integration does not require making the repository public.
2. In Cloudflare, open **Workers & Pages → Create application → GitHub** (the import/connect-repository flow). Use Workers with Static Assets. Connect the existing **JulesDelab/Cookd** repository.
3. In the GitHub authorization screen for **Cloudflare Workers and Pages**, choose **Only select repositories**, and select **Cookd** only. If that GitHub App is already installed, use **GitHub → Settings → Applications → Installed GitHub Apps → Cloudflare Workers and Pages → Configure → Repository access** to check its scope. Do not choose access to all repositories.
4. Enter the following settings. The Worker name must match `wrangler.jsonc`. Build settings can be revised under the Worker’s **Settings → Build/Builds**; environment variables below belong in **Build variables and secrets**, not runtime bindings.

| Setting                                  | Value                                              |
| ---------------------------------------- | -------------------------------------------------- |
| Worker/project name                      | `cookd`                                            |
| Repository                               | `JulesDelab/Cookd` (private)                       |
| Production/Git branch                    | `main`                                             |
| Root directory                           | Leave blank (repository root)                      |
| Build variable `NODE_VERSION`            | `22.22.0`                                          |
| Build variable `SKIP_DEPENDENCY_INSTALL` | `1`                                                |
| Dependency installation                  | `npm ci`, explicitly included in the build command |
| Build command                            | `npm ci && npm run build`                          |
| Deploy command                           | `npm exec -- wrangler deploy`                      |
| Static asset directory                   | `./dist` (read from `wrangler.jsonc`)              |
| Preview command                          | `npm exec -- wrangler preview`                     |
| Non-production/preview branch builds     | Enabled for pull-request previews                  |

Workers Builds uses a deploy command and the Wrangler asset directory; there is no separate Pages-style build-output-directory field to fill in. Skipping automatic dependency installation makes the explicit `npm ci` the only dependency-install step. It installs Wrangler from the committed development dependencies and lockfile, so the deploy command uses the same CLI version verified locally. Keep development dependencies enabled during the build; do not set `NODE_ENV=production` or `NPM_CONFIG_OMIT=dev` for this build step. Application dependency versions are unchanged.

5. After entering the settings, choose **Save and Deploy** when you want to publish. Later pushes or merges to `main` trigger the configured production build and deploy. Other branches use the preview command. The empty `previews` block in `wrangler.jsonc` enables these previews; assets and compatibility settings stay at the top level. No GitHub Actions deployment workflow is needed.

The dashboard connection supplies deployment authorization; do not put Cloudflare credentials in the repository or in `VITE_*` variables. Keeping the repository private does not make the published static website private. Kitchen contents stay in each visitor’s browser and are never included in `dist/`.

### Website URL and optional custom domain

The default production address is **`https://cookd.<your-account-subdomain>.workers.dev/`**. Cloudflare shows the actual account subdomain after setup; it cannot be determined from this repository. Keep the `workers.dev` route enabled for this address.

For a custom hostname later, use **cookd → Settings → Domains & Routes → Add → Custom Domain**, enter a hostname in a zone you own that is active on Cloudflare, and follow the dashboard prompts. Cloudflare provisions the DNS record and certificate. No domain is configured in the local files. The same `/` base works on either hostname.

**Export your kitchen before switching hostnames, and import that JSON at the new address.** Localhost, `workers.dev`, a custom domain and any other previous origin each have separate browser storage. A redirect or a new deployment cannot transfer IndexedDB across origins.

Official references: [static asset configuration](https://developers.cloudflare.com/workers/static-assets/binding/), [Workers Builds setup](https://developers.cloudflare.com/workers/ci-cd/builds/), [build/deploy settings](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/), [Node and dependency-install settings](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/), [GitHub repository access](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/github-integration/), [default URL](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) and [custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).

## What works

- Create, view, search, edit, duplicate, favourite and delete your own recipes.
- One quantity per shared ingredient in a complete recipe. Ordered plain-text preparation steps with a fixed 20,000-character limit per step. A compact panel beside recipe content shows cooking time and oven temperature only when each has exactly one recognized occurrence across all steps, plus stored portions and distinct ingredient IDs (including “Au goût”). Supplied icons inherit the muted text color; phone layouts use a compact grid. No dedicated duration/temperature entry controls are needed.
- Ingredient names in preparation steps are underlined: hover, focus with the keyboard, or tap to see the total quantity for the current cooking session. Accent/case differences and common plurals are recognized, longer names take precedence, and only ingredients from that recipe are matched. Tap again, tap elsewhere or press Escape to close. Unfinished sessions never show stale quantities; recipe text and backups are unchanged.
- Paste preparation text or Markdown, review one sentence per line, and append editable steps. Recognizable headings are removed; quantities, times and temperatures stay in the text. Processing remains in the browser.
- **Ma cuisine → Affichage et mesures** combines household volumes, independent nearest-multiple rounding for metric quantities and displayed temperatures (both default to 5), and Celsius/Fahrenheit display (Celsius by default). Counts, portions, multipliers, cups, spoons and fractional packages show at most one decimal; very small positive values show `<0,1`. Display formatting leaves source values and calculations unchanged.
- Explicit recipe/draft saves, field validation, continuously saved unfinished editor, recovery after navigation and protection while changes are pending.
- A three-field ingredient editor: name, default unit (g/ml/unit), and optional usable amount in a usual package. Search uses names only; equal names never merge IDs automatically. Ingredient-specific rates can be supplied inline and reused immediately without resaving recipes.
- Full kitchen and individual recipe JSON backups, validated before an atomic merge or deliberate replacement.
- If a kitchen cannot open, recover readable recipes and drafts individually as `.txt` files without validating or modifying the full kitchen. A separate confirmed reset clears only Cookd’s local kitchen and opens an empty one with default settings; failed reads/writes remain visible.
- Independent cooking sessions scaled by portions or one ingredient, without changing saved recipes or cooking times/temperatures. Explicit inclusion in a combined shopping list, optional stock subtraction once, purchase rounding, checkboxes and text export.
- Measured pantry totals (including zero or unknown) or availability-only tracking. Availability alone never proves measured coverage.
- Temperatures in displayed preparation steps automatically follow the kitchen’s Celsius/Fahrenheit and rounding preferences. Explicit C/F values and simple trailing-unit ranges are recognized. All values convert when preparation uses only one source unit; if any steps mix C and F, every preparation temperature stays exactly as written. Source text stays unchanged in the editor, backups and recovery files. Descriptions and notes remain literal.
- Saved-recipe suggestions for a pantry ingredient, with available quantities, shortages and a plain-language ranking reason.

No samples are inserted. Test fixtures are confined to `tests/` and are never imported by the website. This is **Cookd 5.0.0**: kitchen data and backups use **v5** (`DATA_VERSION`), while individual-record storage uses structure **6** (`DATABASE_VERSION`). The database name remains **`cookd-kitchen`**. Fresh databases initialize only the current stores and empty kitchen, atomically. Existing databases must already use the supported structure and complete, valid current data. No storage migration, old-backup conversion, automatic clearing, discard fallback or database-name cleanup runs. Incompatible storage stays intact and shows an error with a manual reset option. A confirmed reset of a supported database replaces its kitchen records atomically; a confirmed reset of an unsupported structure deletes only that configured database and creates the current structure. Other databases are never enumerated or deleted. Only v5 kitchen and recipe backups are accepted, without modifying the original file. You can export/import a valid v5 backup after manually resetting old storage.

Recipe input updates immediately and autosaves only the active draft after a 600 ms typing pause, with a five-second scheduling deadline during continuous typing. Saves serialize and preserve the latest input. Leaving the editor flushes pending work; saving a recipe commits that recipe and removes its draft together. The interface reports saved only after persistence, preserves input after errors, and rejects stale-window writes. Abrupt shutdown can still lose edits that have not finished saving.

New kitchens receive concrete defaults: 250/15/5 ml household volumes, nearest-5 quantity and temperature increments, Celsius and pantry subtraction enabled. Stored and imported settings must be complete and valid; missing/null fields are rejected. Ingredients contain only `id`, `name`, required `defaultUnit`, nullable `packageAmount`, and `conversionRates`. Quantities contain only `amount` and `unit` (plus recipe-line identity/kind fields). No aliases, forms, old packaging metadata or captured conversion snapshots are stored. Unknown recipe and pantry amounts remain null.

## Everyday use

1. Select **Ajouter votre première recette**. Give it a title and portions.
2. Choose or create each ingredient, enter an amount/unit or select **Au goût**, and write preparation steps. Under **Préparation**, **Coller des étapes** accepts pasted instructions: preview them, adjust the line breaks, then select **Ajouter les étapes** (with the displayed count). Each nonempty line becomes a step; “puis” clauses stay in the same sentence. Use **Source ou auteur** to keep the source. Each preparation step and each paste input/preview is limited to 20,000 characters, and recipes to 500 steps; excessive text is rejected rather than truncated. During reading, recognized temperatures follow your display settings; editing keeps the original values.
3. Select **Enregistrer la recette** when complete, or **Garder en brouillon** to finish later. Only ready recipes appear in planning.
4. Use **Garde-manger → Gérer les ingrédients** for names, default units and optional usual-package amounts. Add missing ingredient conversions beside recipe or pantry quantities. **Ma cuisine → Affichage et mesures** saves rounding, Celsius/Fahrenheit and household volumes together. Canadian defaults (250 ml/cup, 15 ml/tbsp, 5 ml/tsp) automatically serve ml-based ingredients and can be customized. Choose quantity or availability tracking in the pantry.
5. In recipe details or **Repas et épicerie**, use **Adapter les quantités**, then **Par portions** or **Par ingrédient**. Add the session to groceries explicitly. Checking items never changes stock.
6. Export regular backups from **Ma cuisine**. Export one recipe from its detail screen.

Unknown amounts stay unknown. Recipes and pantry entries retain their selected amounts and units; portion scaling retains those units too. For ml-based ingredients, cups/spoons use current kitchen volumes. Weight- and count-based ingredients require explicit ingredient rates; there is no density catalogue or guessed cup weight. Same-unit quantities can be added without conversions. Shopping subtracts compatible stock before calculating whole usual packages; absent package amounts never imply a purchase count. The only supported units are g, ml, piece, cup, tbsp, tsp and package. Kg/l values and legacy fields are rejected. Unfinished numeric input and all free text remain intact in the current format.

## Browser storage and backups

Saved recipes, pantry, planning, preferences and recovered drafts live in **IndexedDB in this browser**. They survive ordinary tab closure and browser restarts; they do not depend on website asset caching. Wait for saving to finish before closing. **Clearing the site’s data removes saved recipes and the rest of that kitchen.** Private browsing and browser storage eviction can also lose data, so export backups to a location you control.

Each device and browser profile has its own kitchen. There is no backend, login, automatic off-device backup or cross-device synchronization. Different origins (scheme, hostname or port) also have separate storage: the local development kitchen is not automatically transferred to Cloudflare. Before changing origins, export your kitchen and import that JSON on the new website if you want to transfer it. Sharing the website link never shares your recipes; sharing a recipe JSON does.

The browser downloads static website files from the host. Cookd does not upload kitchen data, use analytics, call runtime recipe APIs or load external fonts. Reload the page to load a newly published website version. There is no guaranteed offline reopening.

Read [sharing and backups](docs/SHARING.md), [architecture and data model](docs/ARCHITECTURE.md), [service decisions](docs/STACK-AND-SERVICES.md) and the [verification record and limitations](docs/VERIFICATION.md).

## Boundaries

This version has one recoverable active editor, plus saved drafts and unfinished session inputs. Merge imports add recipes/ingredients while keeping the current pantry, sessions, preferences and active editor; full replacement restores the entire backup after a typed confirmation. Quantities retain source units and use current ingredient rates and kitchen measures. Reusing a local ingredient during import deliberately uses its local conversions. There is no silent overwrite.

Cloud sync, native builds, automatic pantry transactions, expiry reminders, substitutions, advanced optimization and nutrition tracking remain outside this beta.
