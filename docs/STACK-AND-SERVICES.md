# Stack and service decisions

## Required stack

| Area                     | Choice                                        | Reason                                                      |
| ------------------------ | --------------------------------------------- | ----------------------------------------------------------- |
| UI                       | React + TypeScript                            | Component-based forms with explicit data types              |
| Tooling                  | Vite                                          | Reproducible development and static production builds       |
| Persistence              | IndexedDB through idb                         | Structured local storage, transactions, database versioning |
| Validation               | Zod                                           | One bounded import/storage validation boundary              |
| PWA                      | Small generated service worker + web manifest | All production assets cached; explicit update activation    |
| Matching and calculation | Pure TypeScript                               | Deterministic, testable and independent of UI/storage       |
| Tests                    | Node test runner + tsx + fake-indexeddb       | No hosted test service                                      |
| Assets                   | Bundled icons, CSS and system fonts           | No CDN, external fonts or asset service                     |
| Formatting               | Prettier, development only                    | Readable and consistent source                              |

Install exact resolved versions using the committed package-lock.json. Node 22.12+ is required. Vite and test tools are development dependencies. React, React DOM, idb and Zod are bundled at build time; no package registry is contacted by the running app.

## Services and cost

| Service                              | Required now?                                   | Cost now        |
| ------------------------------------ | ----------------------------------------------- | --------------- |
| Backend/database server              | No                                              | $0              |
| Authentication/accounts              | No                                              | $0              |
| Recipe scraping/API/AI               | No                                              | $0              |
| Analytics/monitoring                 | No                                              | $0              |
| Cloud storage/sync                   | No                                              | $0              |
| CDN/fonts/images                     | No                                              | $0              |
| Phone app store/native build service | No                                              | $0              |
| Static HTTPS hosting                 | Only for a future shared/installable phone link | None configured |
| Domain name                          | Optional later                                  | None purchased  |

The local Vite server serves app files during development/preview; it stores no kitchen data. No remote service is required for normal use after offline preparation.

## Future boundaries

A `KitchenRepository` interface isolates persistence. A future Capacitor adapter can implement it using native SQLite without rewriting recipe, ingredient or shopping logic. Native transaction/revision semantics must match the current repository. No native scaffolding or plugins are included.

Stable ingredient IDs, explicit units, portions and a versioned schema support later nutrition work. Unknown nutrition must remain absent/null, never be inferred as zero. This release has no nutrient fields or health integrations.

Cloud sharing/sync would require an explicit conflict/security model and is not hidden behind a temporary local abstraction. Keep full-kitchen export available even if sync is added later.
