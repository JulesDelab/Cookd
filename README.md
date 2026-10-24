# Cookd

A personal recipe book that starts empty. Add your own recipes, keep a local kitchen, and turn selected recipes into one shopping list. Required accounts, backend services and recurring costs: **none**. Nothing has been deployed.

L’interface est en français canadien (`fr-CA`). Entrez vos recettes et vos ingrédients dans vos propres mots : Cookd ne les traduit pas. Aucun service de traduction ni sélecteur de langue n’est utilisé. L’application utilise uniquement le format de données et de sauvegarde actuel, version 3.

## Run locally

Use Node.js **22.12 or newer** and npm. On Windows PowerShell, use `npm.cmd` if script execution policy blocks `npm`.

```powershell
npm ci
npm run dev
```

Open the loopback address printed by Vite (normally http://127.0.0.1:5173). This local development server serves files; it is not an application backend. Development mode does not install the offline worker.

```powershell
npm test
npm run typecheck
npm run test:pwa
npm run preview
```

`test:pwa` builds the production app and tests the generated worker. `npm run build` also produces a standalone production build in `dist/`. Preview runs at http://127.0.0.1:4173. Use this production preview to prepare offline files. Do not open `index.html` as a file: PWA installation and service workers require a secure web origin (localhost is allowed for development).

`npm run format` formats source, tests and documentation. Icons are already bundled; their optional Windows generator is `scripts/make-icons.ps1`.

## What works

- Create, view, search, edit, duplicate, favourite and delete your own recipes.
- One quantity per shared ingredient in a complete recipe. Ordered free-text or structured preparation steps, with labelled duration/temperature fields, insertion at the text cursor and a sentence preview.
- Explicit recipe/draft saves, field validation, continuously saved unfinished editor, recovery after navigation and protection while changes are pending.
- Shared ingredients with editable names, aliases, distinct forms, explicit piece weights and one preferred purchase format. Usable contents and optional net contents are separate. Existing quantities retain their captured conversion definitions.
- Full kitchen and individual recipe JSON backups, validated before an atomic merge or deliberate replacement.
- Manifest, bundled icons and assets, an offline-ready signal, browser-specific installation help and a user-controlled update flow.
- Independent cooking sessions scaled by portions or one ingredient, without changing saved recipes or cooking times/temperatures. Explicit inclusion in a combined shopping list, optional stock subtraction once, purchase rounding, checkboxes and text export.
- Measured pantry totals (including zero or unknown) or availability-only tracking. Availability alone never proves measured coverage.
- Explicit selection of one preparation step on each library card, and temperature display conversion that preserves entered values and distinguishes oven rounding.
- Saved-recipe suggestions for a pantry ingredient, with available quantities, shortages and a plain-language ranking reason.

No samples are inserted. Test fixtures are confined to `tests/` and are never imported by the app. Only v3 data is supported: there are no older-schema readers or migrations. The app uses its own `cookd-kitchen-v3` database and never opens or erases earlier databases. Unsupported backup versions fail validation without changing the kitchen.

## Everyday use

1. Select **Ajouter votre première recette**. Give it a title and portions.
2. Choose or create each ingredient, enter an amount/unit or select **Au goût**, and write preparation steps.
3. Select **Enregistrer la recette** when complete, or **Garder en brouillon** to finish later. Only ready recipes appear in planning.
4. Use **Garde-manger → Gérer les noms d’ingrédients** for aliases, distinct raw/cooked/dried forms, piece weights and purchase formats. Define household measures in **Ma cuisine**. Choose quantity or availability tracking in the pantry.
5. In recipe details or **Repas et épicerie**, use **Adapter les quantités**, then **Par portions** or **Par ingrédient**. Add the session to groceries explicitly. Checking items never changes stock.
6. Export regular backups from **Ma cuisine**. Export one recipe from its detail screen.

Unknown amounts stay unknown. Cups, tablespoons and teaspoons have no assumed size. Grams/kilograms and millilitres/litres combine; mass, volume and count remain separate unless an ingredient has an explicit applicable definition.

## Data and sharing

Recipes live in IndexedDB in this browser, on this origin. No login, analytics, cloud sync, scraped recipes, AI service, external fonts or runtime recipe APIs are used. The browser only requests local app files and checks for updated app files.

Browser data can be lost through clearing site data, private browsing or storage eviction. Export backups to a location you control. Different hostnames, ports, browsers and devices have separate kitchens. Sending the app does not send your recipes; sending a recipe JSON does.

For a phone-installable link later, serve the complete `dist/` directory on an **HTTPS static host**. Hosting can use a free tier; no host or account is required now. A ZIP is a build-transfer artifact, not equivalent to phone installation.

Read [installation and sharing](docs/SHARING.md), [architecture and data model](docs/ARCHITECTURE.md), [service decisions](docs/STACK-AND-SERVICES.md) and the [verification record and limitations](docs/VERIFICATION.md).

## Boundaries

This version has one recoverable active editor, plus saved drafts and unfinished session inputs. Merge imports add recipes/ingredients while keeping the current pantry, sessions, preferences and active editor; full replacement restores the entire backup after a typed confirmation. Captured package and household conversions travel with quantities. There is no silent overwrite.

Native phone installation and cold offline relaunch still need device verification; direct offline reloads were blank in the available embedded browser, so that acceptance check remains open. See the exact local browser results in the verification record. Cloud sync, native/Capacitor builds, automatic pantry transactions, expiry reminders, substitutions, advanced optimization and nutrition tracking remain outside this version.
