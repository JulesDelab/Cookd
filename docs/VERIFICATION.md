# Verification record

## One source temperature unit per preparation — 2026-11-02

Preparation now converts every recognized temperature only when all preparation steps use the same source unit. Mixing C and F leaves every temperature exactly literal, including original spacing and precision. Tests cover mixed units across steps, around ingredient hints and within ranges; repeated C-only/F-only values; and descriptions/notes excluded from the decision. Written shared-unit ranges (`180 à 200°C`, including et/to/and separators) convert both endpoints together. The recipe information panel retains its exactly-one-value rule.

All **160 tests**, TypeScript and the production build passed (`artifacts/temperature-unit-rule-build.log`). Actual Library and InstructionView rendering are covered by server-rendered component tests. The browser checks below predate this rule; no additional browser check, storage change, migration or deployment was performed for this update.

## Inline preparation temperatures and strict text limits — 2026-11-02

The focused change adds a shared 20,000-character preparation limit and a shared source-span temperature recognizer for recipe information and displayed instructions. Tests cover compact/spaced C/F values, signs, comma/dot decimals, Unicode boundaries, malformed tokens, ranges, repeated/paired values, every existing rounding increment, ingredient hints, escaped HTML, and unchanged surrounding text. A storage integration check changes only display preferences and observes writes only to preferences/revision while recipes keep their original references and source text. Descriptions, notes, editing, full/individual backups and text recovery retain the source values.

Boundary checks accept exactly 20,000 characters, reject 20,001 for recipe/draft saves and imports without changing stored data, verify failed loads leave oversized records intact and fully recoverable, and assert a fixed textarea limit without truncation. Existing paste input/preview rejection behavior remains unchanged. Data version 5, database structure 6, autosave and persistence APIs are unchanged. Final validation passed **158 tests**, TypeScript and the production Vite build. Browser checks on the isolated synthetic-data origin `http://127.0.0.1:4289/` verified Celsius display, changing to Fahrenheit at five-degree rounding (`200°C` → `390 °F`, `180–200°C` → `355–390 °F`), then one-degree rounding (`392 °F`, `356–392 °F`). Notes and description stayed literal. The flour hint opened with its unchanged 100 g quantity. Editing showed the exact original Celsius text and `maxlength="20000"`; the new help text was visible. Browser logs contained no warnings/errors. Screenshot: `artifacts/temperature-text-render.png`. No existing kitchen was opened/reset and no deployment occurred.

## Current-format storage and delayed autosave — 2026-11-02

The preceding storage cleanup passed **144 tests**, TypeScript and the production Vite build. Structure version 6 uses separate records while data/backup formats remain version 5. Storage migration and old-backup conversion code, automatic discard/reset policy, startup migration notices and obsolete-database cleanup have been removed. Current tests cover atomic fresh initialization, creation quota failures and transaction aborts, current-record persistence/order/raw inputs, failed-write rollback and retry, dependency validation/index updates, damaged metadata and recovery, cross-window/reset conflicts, and merge/replacement backup compatibility.

Negative compatibility tests verify that database structures 4, 5, incompatible 6 and future 7 remain unchanged on failure, and only an explicit reset recreates them. Unsupported backup versions are rejected without conversion or current-data changes. Opening Cookd does not enumerate/delete other databases. Confirmed resets of current records remain atomic; recreating an unsupported database after explicit confirmation deletes its data before the fresh database is created.

The 1,000-recipe test instruments IndexedDB operations and rejects whole-kitchen validation/cloning and unrelated recipe access during draft saves. Its observed draft operations are exactly `metadata.get(revision)`, `draft.put(current)` and `metadata.put(revision)`. A recipe save writes only its changed recipe, draft/checkmark state and revision; unchanged recipe records retain identity. Controllable-clock tests verify 600 ms debounce, the five-second continuous-typing deadline, flushing, slow-write coalescing, explicit-save timer cancellation, ordinary failure retry and conflict blocking.

After removing migration code, a fresh browser check on `http://127.0.0.1:4288/` passed current-format initialization, draft editing, immediate navigation flush, reload and resume with exact saved notes. No console warnings/errors were reported. Screenshot: `artifacts/current-format-preview.png`. No existing user kitchen was reset.

Earlier storage-refactor browser verification used synthetic data on the isolated local preview origin `http://127.0.0.1:4287/`; it does not open the production kitchen. Browser checks passed for ingredient creation, immediate-navigation draft flushing, reload/resume with exact latest text, explicit recipe saving before the debounce expires, export with no resurrected draft, importing a new copy through the normal file chooser, and preservation after reload. A second tab loaded an older revision; its write was rejected, it retained its editable form and rescue button, and its downloaded rescue backup contained the latest unsaved notes. Reloading the first tab recovered the newer persisted draft. Both tabs reported no console warnings/errors. Exported JSON was checked for version 5 and the expected recipe/draft text. Screenshots are saved in `artifacts/storage-refactor-preview.png` and `artifacts/storage-refactor-conflict.png` (ignored local QA files). No commit, push or deployment is part of this refactor. Physical device termination, power loss and browser storage eviction are not simulated.

## Historical hosting verification

The following record describes the earlier hosting checks as they were performed. Its former storage layout is historical and is not supported by the current code.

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

`src/`, tests, public assets and source HTML are unchanged. The existing IndexedDB database remains **`cookd-kitchen-v3`**, structural version **1**, store **`kitchen`**, key **`current`**, with payload/backup format **v3**. Those historical commands did not introduce data/cache deletion code. Existing tests cover recipes, ingredients, pantry, planning, shopping, import/export, draft recovery, atomic commits, invalid data, concurrent-window conflicts and repository reopen.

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
