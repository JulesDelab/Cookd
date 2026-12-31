# Cookd architecture

Vite builds the React app served at / by Cloudflare Static Assets. The Worker handles /api requests, verifies the signed-in session with Supabase Auth, and calls Postgres functions with the same session. Postgres stores data by account and checks ownership and versions on writes.

See the [README](../README.md) for setup and verification. The [roadmap](ROADMAP.md) and [design notes](DESIGN.md) cover proposed changes.

## Code map

| Location                                       | Responsibility                                                                 |
| ---------------------------------------------- | ------------------------------------------------------------------------------ |
| [src/app](../src/app/)                         | Sign-in, navigation, API client, and schemas shared with the Worker            |
| [src/ui](../src/ui/)                           | Editor, pantry, shopping, and French Canadian display                          |
| [src/domain](../src/domain/)                   | Recipe parsing, conversions, scaling, shopping calculations, and rescue export |
| [src/storage](../src/storage/)                 | Draft autosave scheduling and conflict handling                                |
| [src/worker](../src/worker/)                   | Authenticated API routes and Postgres calls                                    |
| [supabase/migrations](../supabase/migrations/) | Account-scoped tables, validation, and transactional writes                    |

## Recipes and drafts

A recipe requires a title, positive portions, at least one ingredient, and at least one preparation step. Each ingredient appears once with a positive quantity or “au goût”. Ingredients keep their own IDs, default units, optional usual package amounts, and conversion rates.

Each recipe ID can have one active draft per account. The cookbook lists drafts independently of saved recipes. Autosave keeps raw input, including incomplete fractions. Leaving the editor flushes pending changes. Final save checks the recipe and draft versions, writes the recipe, and clears its draft in one transaction. Saving or discarding keeps the empty draft's revision so a stale editor cannot revive it. A conflict pauses autosave until the cook loads the latest copy of that draft.

If saving fails, **Télécharger une copie du brouillon (JSON)** downloads the current form, including unsaved input, in the version 5 rescue format. The file includes the ingredients, settings and any saved recipe already loaded in the editor. Use it to recover the draft text and quantities manually.

## Account deletion and retention

- **Ma cuisine → Supprimer mon compte** requires typing `SUPPRIMER` in a confirmation dialog. The Worker verifies the active account and same-origin request before using its server-only Supabase key. It blocks further avatar uploads for the account, removes the avatar through Storage, then permanently deletes the Auth user. A transient error can be retried from **Ma cuisine**. Success is shown after both deletions complete.
- Auth deletion removes identities, sessions and refresh tokens. The account foreign key cascades to the Cookd profile, preferences, recipes, drafts, ingredients, pantry, cooking sessions and grocery list. Old access tokens cannot use Cookd's Data API after the account row is gone. The initiating browser clears its session cookies and attempts to remove the account’s local timers and grocery settings and checks. Copies on other devices and files the cook downloaded are controlled by the browser or cook.
- Keep database snapshots, point-in-time recovery history and manual release backups for at most **30 days**. Limit backup access to operators and use copies only for disaster recovery. Before reopening a restored database, reconcile its Auth users against the surviving account list or verified deletion records and reapply erasures that occurred after the restore point. Keep a restored copy offline if those erasures cannot be reconciled. Supabase database backups carry Storage metadata. [Supabase database backups](https://supabase.com/docs/guides/platform/backups)
- Security and operational logs may contain account identifiers, IP addresses and event metadata. Provider-managed logs follow the provider’s configured retention. Retain any Cookd-controlled log copies for at most **30 days**, including existing Auth audit rows in PostgreSQL. Disable the optional PostgreSQL audit log copy in hosted Auth and use the provider log store for new audit events. [Supabase Auth audit logs](https://supabase.com/docs/guides/auth/audit-logs)

## Pantry and shopping

Pantry tracking is independent of the ingredient picker. Measured quantities can be unknown or zero, and an ingredient can also have a qualitative availability. A missing entry means the ingredient is untracked.

Sessions scale recipes by portions or by a target amount for one measured ingredient. The grocery list stores articles, recipe rows, their order, and a note. During shopping, the browser combines compatible quantities and can deduct measured stock once from the total. Checkmarks are stored in the browser for the current shopping run and are kept while the purchase identity and amount match. Finishing shopping starts a new run and returns the list to edit mode.

## Preparation and display

Preparation steps and pasted previews support up to 20,000 characters. The editor retains the text and units as entered. Recognized temperatures can be converted for display when the saved steps use one source unit. Ingredient hints use the saved recipe’s ingredients. Settings control temperature display, rounding, and the volumes used for a cup, tablespoon, and teaspoon.
