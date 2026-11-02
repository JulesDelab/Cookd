# Browser use, sharing and backups

## Open Cookd

Cookd is a regular website hosted at the domain root using Cloudflare Workers Static Assets. Open its published link in a browser. Setup is documented in the [README](../README.md#cloudflare-workers-static-assets-setup).

For a local production preview:

```powershell
npm ci
npm run build
npm run preview
```

Open **http://127.0.0.1:4173/**. Development uses **http://127.0.0.1:5173/**. These ports have separate kitchens. A downloaded ZIP is a build-transfer artifact: serve `dist/` over HTTP rather than double-clicking HTML.

## Saved data

The beta has no backend, accounts or cross-device synchronization. All kitchen data is stored in this browser’s IndexedDB and survives ordinary browser restarts. Wait for pending saves to finish before closing the page. This fresh-data release intentionally clears kitchens created before format v4 once. Later reloads, ordinary updates and normal HTTP asset caching preserve new data. Older backups cannot be imported into v4.

**Clearing site data removes saved recipes, pantry, planning and drafts.** Private browsing or storage eviction can also lose data. Export a backup regularly. Different devices, browser profiles and origins have separate kitchens. Publishing a link does not transfer a local kitchen. For current v4 data, before moving from localhost or another host to `https://cookd.<your-account-subdomain>.workers.dev/`, export your kitchen; import that JSON on the new address. Repeat this when switching to a custom domain. Redirects cannot copy IndexedDB between origins.

Opening or reloading the website needs access to its hosted files. There is no guaranteed offline reopening. Reload to receive a newly published version, after saving any current edits.

## Backup and restore

**Ma cuisine → Exporter toute la cuisine** includes ingredients, recipes, saved drafts, the unfinished editor, pantry, cooking sessions (including unfinished inputs), checks and preferences. Recipe-detail export includes the original recipe, ingredient definitions and reusable rates, structured steps and the selected card-step reference. It excludes pantry and sessions.

Import is staged for review. Nothing is committed until the user applies it.

Individual recipe exports use a filesystem-safe version of the title, such as `crepes-facile.json`. Empty titles use `recette.json`; reserved device names, unsafe characters and excessive length are handled without changing the recipe's title.

- **Merge:** keeps current pantry, sessions, preferences and active editor; adds recipes and ingredients. Same-ID recipes can be kept or copied with new recipe/row/step/field IDs and remapped card references. Ingredient conflicts require an explicit reuse/new choice. Reusing an ingredient keeps its local conversions and package amount; choosing a new ingredient retains the imported rates. Imported quantities retain their source units. Merge uses local household volumes. A mapping that would create duplicate ingredient rows is rejected for review.
- **Replace:** available only for full-kitchen backups. Typing REMPLACER is required. It replaces the current kitchen in a single transaction. Export the current kitchen first if you want to retain it.
- **Current format only:** the website accepts only v4 kitchen and recipe files. Old versions, missing required fields, kg/l quantities and obsolete metadata are rejected. There is no migration or compatibility reader. Invalid or stale previews change nothing.

Backups are plain JSON and can contain personal notes or attribution. Share them deliberately. There are no automatic uploads or automatic off-device backups. Sharing the website link shares only the website; sending a recipe JSON shares that recipe and its ingredient definitions.
