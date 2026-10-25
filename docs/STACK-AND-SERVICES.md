# Stack and service decisions

## Required stack

| Area                     | Choice                                  | Reason                                                      |
| ------------------------ | --------------------------------------- | ----------------------------------------------------------- |
| UI                       | React + TypeScript                      | Component-based forms with explicit data types              |
| Tooling                  | Vite                                    | Reproducible development and static production builds       |
| Persistence              | IndexedDB through idb                   | Structured local storage, transactions, database versioning |
| Validation               | Zod                                     | One bounded import/storage validation boundary              |
| Hosting                  | GitHub Pages, project path `/Cookd/`    | Static website built and deployed by GitHub Actions         |
| Matching and calculation | Pure TypeScript                         | Deterministic, testable and independent of UI/storage       |
| Tests                    | Node test runner + tsx + fake-indexeddb | No hosted test service                                      |
| Assets                   | Bundled favicon, CSS and system fonts   | No external fonts or runtime asset service                  |
| Formatting               | Prettier, development only              | Readable and consistent source                              |

Use Node.js 22.12 or newer; the workflow uses Node 22. Install exact resolved versions using `npm ci` and the committed `package-lock.json`. React, React DOM, idb and Zod are bundled at build time; no package registry is contacted by the running website.

## Services

The beta uses browser storage with no backend, accounts, cloud database or cross-device synchronization. There is no recipe scraping/API/AI service, analytics, automatic off-device backup or native build service. GitHub Pages serves only public website files; local recipes are not uploaded. No deployment has been performed during this preparation.

The development/preview server serves files and stores no kitchen data. The website needs its hosted files to open; it has no application-managed offline cache. Normal HTTP caching is allowed. Saved kitchens survive ordinary browser restarts, but clearing site data removes them. See the [README](../README.md) for GitHub settings, data boundaries and backup instructions.

## Future boundaries

A `KitchenRepository` interface isolates persistence. A future native adapter could implement it using SQLite without rewriting recipe, ingredient or shopping logic. Native transaction/revision semantics would need to match the current repository. No native scaffolding or plugins are included.

Stable ingredient IDs, explicit units, portions and a versioned schema support later nutrition work. Unknown nutrition must remain absent/null, never be inferred as zero. This release has no nutrient fields or health integrations.

Cloud sharing/sync would require an explicit conflict/security model. Keep full-kitchen export available if sync is added later.
