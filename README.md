# Cookd

Cookd is a personal recipe book with a French Canadian interface. Scale recipes, track pantry stock and combine selected meals into a shopping list. Each kitchen starts empty and stays in the browser. There are no accounts, uploads or automatic backups.

[Architecture](docs/ARCHITECTURE.md) · [Roadmap](docs/ROADMAP.md) · [Design proposals](docs/DESIGN.md)

## Everyday use

1. In **Recettes**, choose **Ajouter votre première recette**. Enter portions, ingredients and steps. Use **Au goût** for ingredients without a measured amount. **Coller des étapes** lets you review pasted instructions before adding one step per line.
2. Enter decimals or fractions such as `0,5`, `1/2`, `½` or `1 1/2`. Use **Mes recettes** to leave and resume the autosaved draft, including unfinished input. Finish or discard it before starting another recipe. Only complete recipes appear in meal planning.
3. In **Garde-manger**, record quantities or availability and find recipes that use an ingredient. Set its usual package size under **Gérer les ingrédients**. Enter missing conversions beside quantities.
4. Use **Adapter les quantités** to scale by portions or one ingredient. Tap an underlined ingredient in the instructions to see its scaled total. Adjust units, rounding and household measures in **Ma cuisine → Affichage et mesures**.
5. In **Repas et épicerie**, select recipes, review unresolved quantities and export the list. Checking items leaves pantry stock unchanged.

## Browser storage and backups

**Clearing site data deletes the kitchen.** Wait for saves to finish and export regularly, especially before changing devices, browsers, profiles or addresses. Each scheme, hostname and port has separate storage. Private browsing and storage eviction can also lose data. Reopening offline is not guaranteed.

- **Ma cuisine → Exporter toute la cuisine** saves recipes, ingredients, pantry, plans, checks, preferences and the active draft.
- **Exporter la recette** saves one recipe, its ingredient definitions and kitchen preferences. Review the plain JSON for private notes and source details before sharing. A website link shares only the app.

In **Ma cuisine**, select a v5 JSON file and review the preview. Large backups need enough browser memory to read the file and enough local storage to restore it. **Verify the restore before removing the original data.**

- **Merge** adds recipes and ingredients while keeping local pantry, plans, preferences and active draft. Review ingredient matches. Reused ingredients keep local conversions and package sizes.
- **Replace** restores a full kitchen. Export your current kitchen first, then type `REMPLACER` to confirm.

If the kitchen fails to open, try **Récupérer mes recettes** to download readable recipes and drafts as text. **Réinitialiser ma cuisine** erases the local kitchen after confirmation. Cookd never automatically clears or migrates incompatible storage.

## Development

Use Node.js 22.12+ (`.node-version` selects 22.22.0) and npm. On Windows, use `npm.cmd` if PowerShell blocks `npm`.

```sh
npm ci
npm run dev
```

Open [the development server](http://127.0.0.1:5173/). For a production preview, run these commands in a separate terminal.

```sh
npm run build
npm run preview
```

The build runs `npm test`, `npm run typecheck` and Vite, in order. [Preview](http://127.0.0.1:4173/) serves `dist/` over HTTP. Its kitchen is separate from development. `npm run format` runs Prettier across the project.

### Local verification

Use synthetic data on a dedicated port. To check the Cloudflare configuration and serve a completed build locally without publishing, use the installed Wrangler CLI.

```sh
npm exec -- wrangler deploy --dry-run
npm exec -- wrangler dev --local --ip 127.0.0.1 --port 4217
```

At [the local Wrangler server](http://127.0.0.1:4217/), check draft recovery after reload, scaling with pantry subtraction, shopping export and a backup round trip. Open two tabs and verify that a stale save preserves the newer data. Local checks do not exercise hosted builds or routing.

## Cloudflare Workers Static Assets setup

Connect the private `JulesDelab/Cookd` repository to Workers Builds, granting access to Cookd only. Use the repository root and keep development dependencies enabled for the build.

| Setting                      | Value                                               |
| ---------------------------- | --------------------------------------------------- |
| Worker and production branch | `cookd` on `main`                                   |
| Build variables              | `NODE_VERSION=22.22.0`, `SKIP_DEPENDENCY_INSTALL=1` |
| Build                        | `npm ci && npm run build`                           |
| Deploy                       | `npm exec -- wrangler deploy`                       |
| Pull request previews        | `npm exec -- wrangler preview`                      |

[`wrangler.jsonc`](wrangler.jsonc) serves only `./dist` at `/`. Keep credentials out of the repository and `VITE_*` variables. Moving from `workers.dev` to a custom domain requires exporting at the old address and importing at the new one.
