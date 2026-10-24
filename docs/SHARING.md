# Installation, offline use and sharing

## Local production preview

```powershell
npm ci
npm run build
npm run preview
```

Open http://127.0.0.1:4173, then wait for **Prêt hors ligne** in the header and **Prêt à utiliser hors ligne** in Ma cuisine. This signal checks the worker's full application cache, not just whether a home-screen icon exists. App data is stored separately in IndexedDB.

Development mode at port 5173 deliberately does not register the offline worker. Keep using the same hostname and port for a given kitchen. Export before changing origins.

## Install on a phone later

A phone needs an accessible **HTTPS static-hosted link**. Desktop localhost points to the desktop, not the phone; an ordinary HTTP LAN address is not equivalent to a secure PWA host.

- Android: open the link in a browser with PWA support. Use its install button or menu → Install app / Add to Home screen.
- iPhone/iPad: open the link in Safari, then Share → Add to Home Screen. Enable Open as Web App if offered.
- Desktop: Chrome/Edge can offer an install button. Safari on macOS can offer File → Add to Dock. Installation options vary by browser.

Wait for offline readiness, launch from the installed icon once, then test airplane mode: close/reopen, view a saved recipe, create a recipe and edit it. A shortcut alone does not establish offline readiness. Physical-device installation and cold offline launch are not yet verified in this project.

The app also works in a regular supported browser without installation. Offline availability depends on retained browser caches and data. Private browsing is unsuitable for keeping the only copy of a kitchen.

## Updates

Deploy the complete new `dist/` as one release to the same origin and path. Avoid stale long-lived caching for `index.html` and `sw.js`; hashed assets may be cached immutably. Use a static host's atomic release mechanism so a worker never downloads a mixed release.

New files download in the background. **Enregistrer et mettre à jour** waits for local writes, activates the waiting worker and reloads. Saved data is not deleted by worker activation. If saving fails, the update is paused; use the backup/rescue controls before reloading. Close other Cookd windows when updating or after a conflict.

## Backup and restore

**Ma cuisine → Exporter toute la cuisine** includes ingredients, recipes, saved drafts, the unfinished editor, pantry, cooking sessions (including unfinished inputs), checks and preferences. Recipe-detail export includes the original recipe, ingredient definitions, captured conversions, structured steps and the selected card-step reference. It excludes pantry and sessions.

Import is staged for review. Nothing is committed until the user applies it.

- **Merge:** keeps current pantry, sessions, preferences and active editor; adds recipes and ingredients. Same-ID recipes can be kept or copied with new recipe/row/step/field IDs and remapped card references. Ingredient conflicts require an explicit reuse/new choice. Reusing an ingredient keeps local defaults, while imported quantities retain their captured conversions. Distinct forms cannot be mapped together. A mapping that would create duplicate ingredient rows is rejected for review.
- **Replace:** available only for full-kitchen backups. Typing REMPLACER is required. It replaces the current kitchen in a single transaction. Export the current kitchen first if you want to retain it.
- **Current format only:** the app accepts v3 kitchen and recipe files. There is no migration or compatibility reader for any earlier version. Invalid or stale previews change nothing.

Backups are plain JSON and can contain personal notes or attribution. Share them deliberately. There are no automatic uploads or automatic off-device backups.

## Hosting and transfer

No deployment or account creation was performed. A future free static host can serve `dist/`; choose one whose current free-plan limits fit the audience. A custom domain is optional. Do not add a backend for this version.

A ZIP of `dist/` is useful for handing the build to a host or developer. It is **not** a phone installation method. Double-clicking an extracted HTML file does not provide the secure origin needed by the PWA.

Browser guidance: [MDN: installable PWAs](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable) and [using service workers](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers).
