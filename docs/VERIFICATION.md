# Current-version verification

Date: **2026-10-20**. Windows, Node 22.22.0, npm and the connected in-app Chromium browser. No dependency installation, external service or deployment was required.

## Automated checks

| Check               | Result                                                   |
| ------------------- | -------------------------------------------------------- |
| `npm test`          | 50 domain/storage tests passed                           |
| `npm run typecheck` | Passed; also included in the final build                 |
| `npm run test:pwa`  | Production build and all 3 generated-worker tests passed |
| Formatting          | Existing Prettier configuration applied                  |

Final production cache: `bcb83baabac6e28b`, 9 precached assets. JS approximately 413 KB (122 KB gzip); CSS approximately 19 KB (4.8 KB gzip). No runtime network requests beyond app assets and update checks were added.

Coverage includes independent scaling methods, qualitative ingredients, invalid/removed/duplicate anchors, incomplete session drafts, recalculation after recipe edits, combined stock subtraction, explicit zero versus unknown/availability, package/piece rounding, tiny quantities, fractional boundaries and unchanged inventory. Captured package/household/piece definitions survive definition changes and imports. Net content does not supply missing usable content.

Instruction checks cover beginning/middle/end insertion, removal and conversion to text, incomplete fields, zero temperature, independent stage values, unmodified free text, source-preserving temperature conversion/rounding, copied IDs and remapped card references. No totals are inferred or times scaled.

Persistence checks cover reopen, raw drafts/session inputs, full and individual backup round trips, bounded validation and references, conflicting definitions, cross-form mappings, duplicate mappings, stale previews, atomic commits and concurrent windows. Invalid stored payloads fail without reset or overwrite. Only current v3 backups are accepted; unsupported versions are rejection tests, not compatibility code.

## Browser checks

Disposable test recipes were imported through the normal reviewed UI on **port 4178**, separate from the user's kitchen. No test data is bundled with the app.

| Flow                    | Observed result                                                                                                                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fresh origin and import | Empty library; reviewed v3 import created two test recipes                                                                                                                         |
| Ingredient scaling      | Saved 150 g / 2 portions remained unchanged; 300 g target showed ×2 and approximately 4 portions                                                                                   |
| Independent sessions    | Another recipe retained portions scaling; inclusion was explicit                                                                                                                   |
| Combined shopping       | 500 g requirement minus 350 g stock gave 150 g to obtain, one 500 g bag and 350 g predicted remainder                                                                              |
| Invalid scaling         | Clearing the target suspended that session, showed a partial list and cleared the stale shopping check; the blank input survived reload                                            |
| Inventory safety        | Planning/checking left the manually recorded 350 g unchanged                                                                                                                       |
| Availability mode       | Mode change displayed the old information and required replacement confirmation; “Disponible” left the measured 500 g unconfirmed, with a conditional buying suggestion            |
| Cooking composer        | Added blank fields, entered independent 30 min / 450 °F and 20 min / 350 °F stages; previews and saved text matched                                                                |
| Custom text insertion   | Keyboard caret insertion split surrounding text, focused the new field and preserved the text; replacing a complete field produced ordinary text                                   |
| Draft and update        | Raw duration text “en cours” survived navigation and controlled production update; it remained editable after recovery                                                             |
| Temperature display     | 450 °F displayed as 232.2 °C conversion with a separate approximately 230 °C oven hint; exported source remained 450 °F                                                            |
| Library connection      | Explicit selected stage appeared on the card; reordering changed its stage number; deleting it cleared the reference and saved no replacement; subsequent selection was explicit   |
| Browser export          | Downloaded full v3 JSON validated with recipe reference amounts, original structured temperatures, converted ordinary text, card references, independent sessions and stock intact |

The two user-supplied exports were converted once into `artifacts/exports/`. All three output files validate against the current parser. A comparison with the originals verified exact preservation of recipe/row IDs, quantities, metadata and free-text preparation. No saved cooking sentences were automatically parsed. No assumptions were added for undefined household measures or for the tuna's supplied piece weight.

## Phone layout and accessibility

Requested viewports of 320 × 740, 390 × 844 and 430 × 860 were checked across the editor, recipe details, library, pantry and planning. The embedded browser reserved a 15 px scrollbar in the measured views (305/375/415 px document width); document scroll width matched visible width. No horizontal overflow was found. Sampled visible pantry buttons were at least 44 CSS px high.

Keyboard insertion focused the new field. Native form controls, per-stage/per-field labels, associated structured-field errors and labelled movement/removal controls were checked in the accessibility/DOM trees. Phone controls stack; the sticky save area remains separate from the fields. Physical mobile keyboards, text zoom and screen-reader announcements still require device checks.

Visual evidence uses disposable test recipes:

- [Cooking session and temperature conversion](../artifacts/cookd-v3-session-phone.jpg)
- [Library card with explicitly selected instruction](../artifacts/cookd-v3-library-phone.jpg)

## Offline result and limits

The production worker reported its full cache ready. Controlled update activation retained recipes, sessions, stock and an unfinished structured draft. With the QA preview stopped and a direct HTTP check confirming it was unavailable, the running app changed the ingredient target to 450 g, saved it and recalculated the shopping list to 650 g required / 350 g stock / 300 g to obtain. After restoring the server, reloading confirmed the 450 g target and the same shopping result persisted. Temporary QA tabs and the port-4178 server were closed, and the viewport override was reset.

**Direct offline reload and a new-tab opening both produced a blank page in the connected embedded browser.** No console error was captured. The same limitation had been observed before these changes. The generated worker's network-failure tests pass, but that does not establish successful cold reopening in a real browser. This acceptance check remains unresolved; the cause has not been established. Do not describe cold offline launch as verified.

Google Chrome and physical Android/iPhone browsers were not connected. Installation, standalone cold launch, airplane-mode reopening, text zoom, screen-reader operation, quota/eviction and power-loss behaviour require further device verification. No unsupported browser-control workaround was used.

No cloud sync, accounts, automatic stock consumption, purchase transactions, nutrition, expiry reminders, AI content, substitutions, native adapter/build or language switch was added. Required services and recurring spending remain zero.
