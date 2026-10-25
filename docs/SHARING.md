# Browser use, sharing and backups

## Open Cookd

Cookd is a regular website. Open its published link in a browser. GitHub Pages setup and the `/Cookd/` deployment path are documented in the [README](../README.md#github-pages-setup).

For a local production preview:

```powershell
npm ci
npm run build
npm run preview
```

Open **http://127.0.0.1:4173/Cookd/**. Development uses **http://127.0.0.1:5173/Cookd/**. These ports have separate kitchens. A downloaded ZIP is a build-transfer artifact: serve `dist/` over HTTP rather than double-clicking HTML.

## Saved data

The beta has no backend, accounts or cross-device synchronization. All kitchen data is stored in this browser’s IndexedDB and survives ordinary browser restarts. Wait for pending saves to finish before closing the page. Website updates and normal HTTP asset caching do not reset the database.

**Clearing site data removes saved recipes, pantry, planning and drafts.** Private browsing or storage eviction can also lose data. Export a backup regularly. Different devices, browser profiles and origins have separate kitchens. Publishing a link does not transfer a local kitchen; export and import a backup to move it.

Opening or reloading the website needs access to its hosted files. There is no guaranteed offline reopening. Reload to receive a newly published version, after saving any current edits.

## Backup and restore

**Ma cuisine → Exporter toute la cuisine** includes ingredients, recipes, saved drafts, the unfinished editor, pantry, cooking sessions (including unfinished inputs), checks and preferences. Recipe-detail export includes the original recipe, ingredient definitions, captured conversions, structured steps and the selected card-step reference. It excludes pantry and sessions.

Import is staged for review. Nothing is committed until the user applies it.

- **Merge:** keeps current pantry, sessions, preferences and active editor; adds recipes and ingredients. Same-ID recipes can be kept or copied with new recipe/row/step/field IDs and remapped card references. Ingredient conflicts require an explicit reuse/new choice. Reusing an ingredient keeps local defaults, while imported quantities retain their captured conversions. Distinct forms cannot be mapped together. A mapping that would create duplicate ingredient rows is rejected for review.
- **Replace:** available only for full-kitchen backups. Typing REMPLACER is required. It replaces the current kitchen in a single transaction. Export the current kitchen first if you want to retain it.
- **Current format only:** the website accepts v3 kitchen and recipe files. There is no migration or compatibility reader for any earlier version. Invalid or stale previews change nothing.

Backups are plain JSON and can contain personal notes or attribution. Share them deliberately. There are no automatic uploads or automatic off-device backups. Sharing the website link shares only the website; sending a recipe JSON shares that recipe and its ingredient definitions.
