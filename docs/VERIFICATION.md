# Verification record

The migration-isolation and discard policy passes **146 tests**, TypeScript and the production build. Current code recognizes only v5; legacy detection, conversion and import handling are isolated in `domain/migrations.ts`. Focused checks verify successful migration, whole-kitchen replacement on v4 source/conversion/current-validation failure, saved discard-notice markup and persistence through reload/dismissal, quota failure while writing that notice, transaction abort after writing a replacement, storage-read and transaction-creation failures, blocked-upgrade retry, and concurrent loads. Both successful-migration and discard writes roll back on storage failure. Existing valid v5 data loads without writes, invalid v5 data is not automatically reset, and invalid v4 backup imports leave the current kitchen and source unchanged. Recovery checks accept only v5 text-step records and do not read legacy parts or string steps. Existing obsolete-database cleanup checks still pass. These tests use synthetic data through fake-indexeddb and React server-rendered notice markup. No live user database was opened or cleared, and browser checks were not repeated.

The entries below describe earlier implementations and their verification at that time.

Recipe-information caching was verified with **134 passing tests**, TypeScript and the production build. Four additional checks cover reuse across cloned preference updates, preparation and ingredient invalidation without relying on timestamps, structured-step edits, removal of stale cache entries and isolation between app sessions. The cache survives view navigation in memory; temperature preferences and portions remain live display inputs.

Recipe information panels were checked on **2026-11-01** with **130 passing tests**, TypeScript and the production build. Twelve focused checks cover compact/spaced minute and C/F formats, Unicode unit boundaries, missing and repeated occurrences, independent time/temperature visibility, preference conversion and rounding, distinct ingredient IDs including taste rows, muted currentColor SVG markup, text-only preparation controls, original structured values and recipe/backup preservation. No storage or schema code changed. Browser viewport checks were not run because starting the isolated local preview server was declined.

Ingredient quantity previews were checked on **2026-11-01** with **118 passing tests**, TypeScript and a production build. A separate Vite origin at `http://127.0.0.1:4391/` was tested in the connected Chromium browser with synthetic data: clicking an ingredient opened its quantity, changing 2 portions to 4 updated 125 g to 250 g, repeat-click/outside-click/Escape dismissed the popup, keyboard focus opened it, and incomplete session input replaced the amount with “Session à compléter”. At 390 × 844 the popup stayed within the viewport. Browser logs contained no warnings or errors. This was responsive viewport testing, not a physical-phone test. The screenshot is an optional local artifact under `artifacts/`; this does not repeat all of the historical Wrangler flows below.

The historical Wrangler record describes the earlier v3 build. An earlier Cookd 4.0.0 release aligned the kitchen schema, backups and IndexedDB structure to v4 through `src/version.ts` and the versionless database name `cookd-kitchen`. On **2026-11-01**, the current automated suite passed **111 tests**, TypeScript and the production Vite build, including retirement of all obsolete `cookd`/`cookd-*` databases while preserving `cookd-kitchen`, preservation of unrelated databases and current data on reopening/upgrading, blocked-deletion feedback and retry, consistent package/lockfile/runtime versions, rejection of older backups, strict current fields and unchanged source quantities with live conversion rates. The browser checks below have not been repeated for v4.

Date: **2026-10-25** (America/Toronto). Windows, Node **22.22.0**, npm **11.7.0**, Wrangler **4.152.0**, and the connected in-app Chromium browser. Work stayed on **`no-pwa`**, preserving the existing local Cloudflare preparation changes. No branches were created, switched or deleted. No commit, push, Cloudflare authentication, live deployment, remote resource creation or remote settings change was performed.

## Installation and commands

Installed the official npm package with:

```powershell
npm install --save-dev --save-exact wrangler@4.152.0 --no-audit --no-fund
```

`package.json` and `package-lock.json` consistently pin the development dependency and its dependency tree. A package-by-package comparison against the lockfile before installation found **no existing dependency version changes**. The application dependencies were not upgraded. The documented dashboard deploy command now uses the installed CLI through `npm exec -- wrangler deploy`.

| Command/check                                                 | Result                                                                                  |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `npm exec -- wrangler --version`                              | Installed CLI reports 4.152.0                                                           |
| `npm run build`                                               | Pass: all 50 existing tests, typecheck, then the production Vite build                  |
| `npm exec -- wrangler deploy --dry-run`                       | Exit 0; no bindings; `--dry-run: exiting now.`; nothing published                       |
| `npm exec -- wrangler dev --local --ip 127.0.0.1 --port 4217` | Served production assets locally; browser checks below passed; server stopped afterward |
| Generated state                                               | `.wrangler/` is ignored and has no tracked files                                        |
| Formatting and `git diff --check`                             | Pass                                                                                    |

Wrangler’s Node child process was blocked by the sandbox with `spawn EPERM`, so CLI verification and the existing build pipeline ran with the required execution permission. Wrangler metrics were disabled with `WRANGLER_SEND_METRICS=false`; the dry-run and server used `CI=true` and no authentication flow. The dry-run’s “Total Upload” line is a size estimate, not a publication.

`src/`, tests, public assets and source HTML are unchanged. The existing IndexedDB database remains **`cookd-kitchen-v3`**, structural version **1**, store **`kitchen`**, key **`current`**, with payload/backup format **v3**. No migration or data/cache deletion code was added. Existing tests cover recipes, ingredients, pantry, planning, shopping, import/export, draft recovery, atomic commits, invalid data, concurrent-window conflicts and repository reopen.

## Browser checks through Wrangler at `/`

Wrangler’s **local-only** static asset server ran at **http://127.0.0.1:4217/**. This dedicated port was checked as free before starting, giving a separate origin from the normal development/preview kitchens. Every check below used the Wrangler-served production website, not Vite preview. Only synthetic test data was created there.

| Flow                 | Observed result                                                                                                                                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Root and assets      | `/`, `/icon.svg`, `/assets/index-DXqaUOPl.js` and `/assets/index-BIWlt1Ym.css` returned HTTP 200 with expected content types                                                                                   |
| Recipe save/reload   | Created a complete synthetic recipe with 2 portions, 200 g and a preparation step through the normal editor; it survived reload                                                                                |
| Navigation           | Recipes, pantry, planning/groceries and settings rendered at the unchanged `/` pathname                                                                                                                        |
| Planning and pantry  | Added the recipe to groceries and saved 80 g stock; shopping showed 200 g minus 80 g = 120 g to obtain                                                                                                         |
| Tab close/reopen     | A new tab at the same root URL showed both the saved recipe and an unfinished editor                                                                                                                           |
| Draft recovery       | Resumed the editor and confirmed its title and exact notes survived, then saved it as a draft                                                                                                                  |
| Shopping persistence | Recipe selection, pantry stock and a checked shopping item survived reload; the same 120 g result remained                                                                                                     |
| Export               | Downloaded full kitchen JSON and grocery text through the website; the current backup parser validated both recipes, recovered notes, pantry, plan and shopping check; grocery text contained the 120 g result |
| Import               | Reviewed that JSON as a merge with new copies; two new records appeared alongside the original two and survived reload; pantry/planning still produced 120 g to obtain                                         |
| PWA absence          | No manifest link or installation/readiness/update controls; `/sw.js` and `/manifest.webmanifest` returned 404; source and built assets contain no worker registration or PWA event code                        |
| Console              | No warnings or errors were observed                                                                                                                                                                            |

Screenshot: [saved recipe and recoverable draft after reopening through Wrangler](../artifacts/cookd-wrangler-local.jpg). Validated test exports were copied to `artifacts/cookd-wrangler-backup.json` and `artifacts/cookd-wrangler-shopping.txt`. These local QA artifacts are ignored by Git.

The temporary browser tab was closed, and only the Wrangler server started for this check was stopped through its own execution session. A subsequent port check confirmed no listener remained on 4217. Generated `.wrangler/` state was left ignored; no browser database or unrelated cache was deleted.

## Hosting and limitations

Vite’s base remains `/`. `wrangler.jsonc` contains only `name`, `compatibility_date` and `assets.directory`, serving `./dist` as `cookd`. There is no custom Worker script, runtime binding, backend, account system, synchronization or browser service worker. The earlier removal of the deployment workflow is preserved. In-page navigation needs no SPA fallback.

The README documents private-repository access restricted to Cookd, production branch `no-pwa`, Node 22.22.0, `npm ci && npm run build`, the installed Wrangler deploy command, default URL and optional custom domain. Local kitchen data is not uploaded. Devices, browser profiles and website origins have separate kitchens. Clearing site data removes the kitchen; changing origins requires export at the old origin and import at the new one.

**This is local verification, not a live Cloudflare deployment.** The installed Wrangler dry-run and local runtime passed. Hosted Cloudflare Builds, production routing/TLS, account permissions, custom domains and dashboard settings were intentionally not exercised. No remote previews or tunnels were used. A full browser-process restart, physical mobile browsers, storage eviction and power-loss behaviour were not simulated. Tab close/reopen, page reload and the existing repository persistence tests passed.
