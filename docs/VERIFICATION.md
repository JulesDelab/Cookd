# Browser website verification

Date: **2026-10-24** (America/Toronto). Windows, Node **22.22.0**, npm **11.7.0**, and the connected in-app Chromium browser. Work stayed on **`no-pwa`**. The working tree was clean before editing; no branches were created, switched or deleted. Nothing was pushed or deployed.

## Automated checks

| Check               | Result                                                    |
| ------------------- | --------------------------------------------------------- |
| `npm test`          | All 50 existing domain/storage tests pass                 |
| `npm run typecheck` | Pass                                                      |
| `npm run build`     | Pass; static production files in `dist/`                  |
| Formatting          | Changed source/config/docs/workflow checked with Prettier |
| `git diff --check`  | Pass                                                      |

The sandbox initially blocked Node/Vite child processes with `spawn EPERM`. Tests, production build and preview succeeded when rerun with the required execution permission. No dependency versions or lockfile contents changed.

The production output contains only `index.html`, `icon.svg`, and hashed JavaScript/CSS assets. The old generated worker, manifest and installation icons are absent. Source and built-asset searches found no worker registration, installation events, readiness messages or update activation code. IndexedDB repository code, database identity/version, save queue, domain logic, recipe editor and non-worker tests are unchanged.

Existing coverage includes atomic saves/imports, invalid data without resets, concurrent-window conflicts, repository close/reopen, recovered drafts, backup round trips, quantities, conversions, stock subtraction, purchase rounding and cooking sessions. Fixtures remain confined to tests and are not bundled into the website.

## Production browser checks under `/Cookd/`

The production preview ran at **http://127.0.0.1:4186/Cookd/**, a separate origin from the normal development/preview kitchens. Only disposable test data was created there.

| Flow               | Observed result                                                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Initial load       | Empty library rendered with the ordinary website header and navigation                                                           |
| Asset paths        | HTML, SVG favicon, JavaScript and CSS returned HTTP 200; asset URLs all begin with `/Cookd/` and have the expected content types |
| Recipe creation    | Created an ingredient and saved a complete recipe with 2 portions, 150 g, and a preparation step through the normal editor       |
| Navigation         | Recipe library, planning/groceries, pantry and settings all rendered at the unchanged `/Cookd/` pathname                         |
| Planning and stock | Selected the saved recipe for groceries, recorded 50 g pantry stock, and saw 150 g required minus 50 g stock = 100 g to obtain   |
| Close/reopen       | Closed the tab, opened a new tab at the same URL, and recovered both the saved recipe and an unfinished editor                   |
| Draft recovery     | Resumed the unfinished editor; its title and notes were preserved, then saved it as a draft                                      |
| Reload             | Reloaded the website; the saved plan and 50 g stock still produced the same 100 g shopping result                                |
| Export             | Downloaded a full kitchen JSON through settings and validated it with the current backup parser                                  |
| Import             | Reviewed and applied that JSON as a merge through settings; the website confirmed a successful atomic import                     |
| Settings           | Backup and household-measure controls remained; installation, readiness and worker-update controls were absent                   |
| Console            | No warnings or errors were observed during the checked flows                                                                     |

Screenshot: [planning and grocery result after reload](../artifacts/cookd-pages-planning.jpg). This is local QA evidence; `artifacts/` remains ignored by Git.

## Deployment and data boundaries

The remote is `https://github.com/JulesDelab/Cookd.git`, so Vite’s base is **`/Cookd/`** and the prepared Pages URL is **https://julesdelab.github.io/Cookd/**. Navigation is in-page React state, so there are no history-route rewrites or 404 fallbacks to depend on. The workflow publishes only from `no-pwa`, installs with `npm ci` on Node 22, runs checks, builds and uploads only `dist/` using the official Pages actions. Its configuration was checked against the official GitHub/Vite guidance linked in the README.

Prior repository documentation explicitly recorded that nothing had been deployed, and no previous deployment workflow was present. No worker retirement or migration code was added. No recipe data or unrelated site caches were cleared.

Saved kitchens use the existing persistent IndexedDB database independently of asset caching. Ordinary browser restarts do not intentionally remove them. Clearing site data removes the saved kitchen; devices, browser profiles and origins have separate kitchens. There is no backend, account or cross-device synchronization. Export/import remains the transfer mechanism.

GitHub’s hosted Actions execution, repository settings and live Pages deployment have not been exercised because publishing was excluded from this task. A full browser-process restart, physical mobile browsers, storage eviction and power-loss behaviour were not simulated. Tab close/reopen, page reload and repository close/reopen persistence were verified. Follow the README’s exact GitHub setup steps when ready to publish.
