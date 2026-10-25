# Cookd

A personal recipe book that starts empty. Add your own recipes, keep a local kitchen, and turn selected recipes into one shopping list. This beta is a regular browser website with **no backend, accounts or cross-device synchronization**. Nothing has been pushed or deployed as part of this preparation.

L’interface est en français canadien (`fr-CA`). Entrez vos recettes et vos ingrédients dans vos propres mots : Cookd ne les traduit pas. Aucun service de traduction ni sélecteur de langue n’est utilisé. L’application utilise uniquement le format de données et de sauvegarde actuel, version 3.

## Development

Use Node.js **22.12 or newer** and npm. The deployment workflow uses Node 22. Install the exact dependencies from the committed `package-lock.json` with `npm ci`. On Windows PowerShell, use `npm.cmd` if script execution policy blocks `npm`.

```powershell
npm ci
npm run dev
```

Open **http://127.0.0.1:5173/Cookd/**. Vite serves the website files; it is not an application backend. The `/Cookd/` base matches the case-sensitive repository name in `origin`: `https://github.com/JulesDelab/Cookd.git`.

```powershell
npm test
npm run typecheck
npm run build
npm run preview
```

The production build is in `dist/`. Preview it at **http://127.0.0.1:4173/Cookd/**. Use an HTTP server rather than opening `index.html` as a file. Preview is for local verification, not production hosting. `npm run format` formats source, tests, configuration, workflow and documentation.

Navigation switches views inside the page without changing the pathname, so recipe, pantry, planning and settings views all work at `/Cookd/` without server rewrites or a custom 404 page. Vite prefixes JavaScript, CSS and the ordinary SVG favicon with `/Cookd/`. If the repository name or hosting location changes, update `base` in `vite.config.ts` before rebuilding.

## GitHub Pages setup

The prepared website URL is **https://julesdelab.github.io/Cookd/**. It will become available only after you publish it. This workflow deliberately publishes from the existing **`no-pwa`** branch.

1. In **JulesDelab/Cookd → Settings → Actions → General**, ensure GitHub Actions is enabled and your action policy permits the official `actions/*` actions used by `.github/workflows/deploy.yml`. No personal access token or repository secret is required; the workflow declares its own token permissions.
2. In **Settings → Pages → Build and deployment → Source**, select **GitHub Actions**. Do not choose branch/folder publishing or generate a second workflow.
3. In **Settings → Environments → github-pages**, if deployment branches are restricted, allow **`no-pwa`**. GitHub can create this environment on the first deployment; if branch protection blocks that deployment, update this setting and rerun it. Leave any required reviewers in place and approve the run when ready.
4. When ready to publish, commit the prepared changes and push **`no-pwa`**. This has not been done for you. The **Deploy Cookd to GitHub Pages** workflow installs locked dependencies with `npm ci`, runs the existing tests and typecheck, builds the website, then uploads only `dist/` and deploys it to the `github-pages` environment.
5. Check the run in **Actions**. After both jobs pass, open the deployment URL above. Enable **Enforce HTTPS** in Pages settings if it is available and not already enabled. No custom domain is needed.

Later pushes to `no-pwa` publish updates automatically after checks pass. If GitHub offers **Run workflow**, select `no-pwa`; GitHub only shows manual dispatch once the workflow also exists on the repository’s default branch. The initial push trigger does not require changing the default branch. To publish from another branch later, update both the workflow’s push filter and build-job branch condition, plus any environment branch restriction.

The workflow follows [GitHub’s custom Pages workflow guidance](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) and [Vite’s project Pages guidance](https://vite.dev/guide/static-deploy.html#github-pages). GitHub Pages availability depends on the repository’s visibility and GitHub plan; check the repository’s Pages settings before publishing.

## What works

- Create, view, search, edit, duplicate, favourite and delete your own recipes.
- One quantity per shared ingredient in a complete recipe. Ordered free-text or structured preparation steps, with labelled duration/temperature fields, insertion at the text cursor and a sentence preview.
- Explicit recipe/draft saves, field validation, continuously saved unfinished editor, recovery after navigation and protection while changes are pending.
- Shared ingredients with editable names, aliases, distinct forms, explicit piece weights and one preferred purchase format. Usable contents and optional net contents are separate. Existing quantities retain their captured conversion definitions.
- Full kitchen and individual recipe JSON backups, validated before an atomic merge or deliberate replacement.
- Independent cooking sessions scaled by portions or one ingredient, without changing saved recipes or cooking times/temperatures. Explicit inclusion in a combined shopping list, optional stock subtraction once, purchase rounding, checkboxes and text export.
- Measured pantry totals (including zero or unknown) or availability-only tracking. Availability alone never proves measured coverage.
- Explicit selection of one preparation step on each library card, and temperature display conversion that preserves entered values and distinguishes oven rounding.
- Saved-recipe suggestions for a pantry ingredient, with available quantities, shortages and a plain-language ranking reason.

No samples are inserted. Test fixtures are confined to `tests/` and are never imported by the website. Only v3 data is supported: there are no older-schema readers or migrations. Cookd retains the existing `cookd-kitchen-v3` IndexedDB database and never opens or erases earlier databases. Unsupported backup versions fail validation without changing the kitchen.

## Everyday use

1. Select **Ajouter votre première recette**. Give it a title and portions.
2. Choose or create each ingredient, enter an amount/unit or select **Au goût**, and write preparation steps.
3. Select **Enregistrer la recette** when complete, or **Garder en brouillon** to finish later. Only ready recipes appear in planning.
4. Use **Garde-manger → Gérer les noms d’ingrédients** for aliases, distinct raw/cooked/dried forms, piece weights and purchase formats. Define household measures in **Ma cuisine**. Choose quantity or availability tracking in the pantry.
5. In recipe details or **Repas et épicerie**, use **Adapter les quantités**, then **Par portions** or **Par ingrédient**. Add the session to groceries explicitly. Checking items never changes stock.
6. Export regular backups from **Ma cuisine**. Export one recipe from its detail screen.

Unknown amounts stay unknown. Cups, tablespoons and teaspoons have no assumed size. Grams/kilograms and millilitres/litres combine; mass, volume and count remain separate unless an ingredient has an explicit applicable definition.

## Browser storage and backups

Saved recipes, pantry, planning, preferences and recovered drafts live in **IndexedDB in this browser**. They survive ordinary tab closure and browser restarts; they do not depend on website asset caching. Wait for saving to finish before closing. **Clearing the site’s data removes saved recipes and the rest of that kitchen.** Private browsing and browser storage eviction can also lose data, so export backups to a location you control.

Each device and browser profile has its own kitchen. There is no backend, login, automatic off-device backup or cross-device synchronization. Different origins (scheme, hostname or port) also have separate storage: the local development kitchen is not automatically transferred to GitHub Pages. Export locally, then import the JSON on the published website if you want to transfer it. Sharing the website link never shares your recipes; sharing a recipe JSON does.

The browser downloads static website files from the host. Cookd does not upload kitchen data, use analytics, call runtime recipe APIs or load external fonts. Reload the page to load a newly published website version. There is no guaranteed offline reopening.

Read [sharing and backups](docs/SHARING.md), [architecture and data model](docs/ARCHITECTURE.md), [service decisions](docs/STACK-AND-SERVICES.md) and the [verification record and limitations](docs/VERIFICATION.md).

## Boundaries

This version has one recoverable active editor, plus saved drafts and unfinished session inputs. Merge imports add recipes/ingredients while keeping the current pantry, sessions, preferences and active editor; full replacement restores the entire backup after a typed confirmation. Captured package and household conversions travel with quantities. There is no silent overwrite.

Cloud sync, native builds, automatic pantry transactions, expiry reminders, substitutions, advanced optimization and nutrition tracking remain outside this beta.
