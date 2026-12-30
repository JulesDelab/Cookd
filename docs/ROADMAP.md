# Cookd roadmap

See [Design](DESIGN.md) for constraints and open decisions and [Architecture](ARCHITECTURE.md) for the current implementation.

## Implemented on `grocery-list`

The [cloud baseline milestones](https://chatgpt.com/space/page_36dcb918842c81919e6fccde20879207) delivered registered accounts, private recipe editing, one versioned cross-device draft per account, pantry tracking, recipe scaling and shopping lists.

### Sign-in and profile menu

Email and password signup and sign-in support email confirmation and password reset. Display names are required and unique regardless of case, with the chosen capitalization preserved. The keyboard-accessible profile menu shows a private photo or initials and links to **Ma cuisine**, where cooks can update their name, photo and preferences.

### Paste to fill grocery rows

In EDIT, cooks can paste a multiline list into **+ Nouvel article**. Pasted rows stay editable and retain their order. The parser recognizes supported quantities, fractions and units, links clear ingredient matches, and flags ambiguous lines for review. Name-only items such as **Dentifrice** can stay standalone with a blank quantity.

### Inline recipe rows in Épicerie

The same entry field adds standalone items, ingredients and saved recipes. Each recipe row keeps its own position and scale. In EDIT, cooks can expand a recipe and scale it by portion count or by the target amount of a measured ingredient.

### EDIT and READY shopping flow

EDIT supports adding, reordering and removing rows and editing the shared list note. READY combines compatible requirements into one checklist and can deduct measured pantry stock once from the total. Pantry setup is optional.

Across signed-in devices, Épicerie syncs the grocery list, including row order, recipe scales and the list note, and the EDIT or READY state. Each browser keeps its own checkmarks and pantry deduction setting. Checkmarks survive a reload within the same shopping run while the item and quantity still match. Finishing shopping returns the shared list to EDIT and starts the next run with a clear checklist in each browser.

## Remaining before `main`

Keep feature work on implementation branches and combine it on an integration branch. Give new migrations distinct versions and verify them in integration order. Push to `main` after the complete release passes the local and hosted checks below.

### One draft per recipe

Keep one autosaved draft per recipe within the account. Give each new recipe its own ID when drafting begins, including recipes that have yet to be saved. Opening a recipe for editing resumes that recipe’s draft when it exists. Let cooks return to each unfinished recipe from the cookbook.

Keep version checks, save status, and conflict recovery scoped to the draft being edited. Saving a recipe clears only its own draft. Discarding a draft leaves the saved recipe and the account’s other drafts intact. Make the rescue export accept the same draft input as autosave.

**Done when** two new recipes can have independent drafts before either is saved, a saved recipe resumes its own draft, and a second browser profile can resume a draft with unfinished input such as `1/`. A stale write conflicts only with its own draft, and saving or discarding one draft leaves the other available. Verify that rescue export accepts drafts at the same input limits as autosave.

### Ingredient aliases · `feat/ingredient-aliases`

Own alias editing and matching. Attach alternate names to the existing ingredient ID. Use aliases in the ingredient picker and surface ambiguous matches for the cook to resolve.

**Done when** searching an alias finds the existing ingredient, ambiguous matches can be resolved, and recipes keep their original ingredient references.

### Safe ingredient removal · `feat/ingredient-removal`

Show where an ingredient is in use. Allow removal once blocking references in recipes, drafts, pantry and cooking sessions are cleared. Keep the check and deletion in one database operation. Preserve linked grocery rows as standalone items if their ingredient is removed.

**Done when** a cook can delete an unused ingredient, a referenced ingredient gets a clear explanation, grocery rows survive ingredient deletion, and concurrent edits cannot leave a dangling reference.

### Account deletion · `feat/account-deletion`

Add **Supprimer mon compte** with a confirmation step at the bottom of **Ma cuisine**. Define what is deleted, how sessions end, and how backups and any required retention are handled.

**Done when** a user can confirm deletion of their own account, active sessions stop working, the agreed data lifecycle is verified, and retrying a partial failure leaves the account in a consistent state.

### Release checks before pushing to `main`

1. Integrate the release branches and pass the build, automated tests and isolated Postgres integration suite. Verify the migration chain with existing drafts and grocery lists. Confirm that migration `026` removes old server-side checkmarks while preserving the grocery list and its state.
2. Run browser checks against local Supabase. Verify signup confirmation and password reset in Mailpit, password sign-in, display name validation, photo upload, replacement and removal, and keyboard menu navigation. Check that a stale tab cannot write into a newly signed-in account. Verify cross-device drafts and rescue export, ingredient aliases and removal, and account deletion.
3. Verify Épicerie paste and review, independent recipe scaling, EDIT and READY, and optional pantry deductions. With two browsers signed in to the same account, verify that list edits and the active state sync and that each browser keeps its own checkmarks and deduction setting across reloads. Verify that quantity changes clear affected checkmarks, unchanged quantities retain theirs, and finishing shopping clears the checklist for the next run.
4. Provision hosted Supabase staging, apply the release migrations, and deploy the integrated Worker there. Use test accounts to verify signup confirmation, password sign-in and reset email delivery, draft sync, grocery list and EDIT/READY state sync, account isolation and account deletion.

Production deployment follows the push to `main`. The hosted smoke test runs on the integration build before that push.

## Longer-term product roadmap

### 1. Personal cookbook

The recipe book has favourites, editable notes and a recipe summary that shows portions, ingredient count, and saved preparation and cooking times.

- Move the full ingredient list to the right on wide screens. Hide recipe notes in cooking view and keep them editable. Place the time summary below the recipe.
- Let cooks organize recipes into private collections.

### 2. Recipe capture

The editor supports separate editable previews for pasted ingredients and preparation steps.

- Add a whole-recipe paste preview. Let the cook correct quantities, units, ingredient matches and steps together before saving.
- Add on-device text recognition (OCR) for photos and screenshots. Test French Canadian and English recipes, including fractions and decimal commas.
- Try optional AI-assisted instructions from confirmed cooking facts. Keep manual writing available.

### 3. Account reliability and recovery

Cookd shows draft save status, refreshes sessions, handles cross-device draft conflicts and offers a rescue export. Automated tests cover expired sessions, save retries and draft resume.

### 4. Family and group sharing

Planned.

- Add profiles, groups and bookmarks for selected recipes.
- Require explicit acceptance of the Conditions d’utilisation at signup. Record the accepted version and timestamp.
- Before sharing a recipe for the first time, require the user to confirm « Je confirme que j’ai le droit de partager le texte et les photos de cette recette. »
- Give rights holders a copyright reporting form. Give moderators tools to unpublish and restore shares, notify the person who shared the recipe, review appeals, and restrict repeat infringers.
- Add editable copies once permissions, source measurements and attribution survive copying and export.
- Test withdrawal and group departure across recipes, photos and translations.

### 5. Public discovery

Planned.

- Add deliberate publishing, search and discovery alongside reporting, moderation and removal tools.
- Revisit follows, ratings, comments and monetization after evaluating demand and operating costs.

### Experiments

- **Voice** — Test next step, repeat and reading scaled quantities on phones in noisy kitchens. Measure French Canadian accuracy, download size and response time. Retain touch controls.
- **Translation** — Try on-demand French and English renditions of permitted shares. Check that ingredients, quantities, ranges, temperatures and credits survive translation.
