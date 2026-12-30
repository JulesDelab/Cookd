# Cookd roadmap

See [Design](DESIGN.md) for constraints and open decisions and [Architecture](ARCHITECTURE.md) for the current implementation.

## Implemented cloud baseline

Both [cloud release milestones](https://chatgpt.com/space/page_36dcb918842c81919e6fccde20879207) are implemented in the repository. The first covers registered accounts, private recipe editing and one cross-device draft with version checks. The second covers pantry tracking, recipe scaling, combined shopping lists and saved checks.

## Cloud release scope for `main`

Deliver the complete private-kitchen cloud release together. It includes password sign-in and profiles, one draft per recipe, Épicerie with paste-to-fill, inline recipe rows and shopping progress, ingredient aliases and safe removal, and account deletion. Keep feature work on implementation branches and combine it on an integration branch for testing. Push to `main` only after the complete release passes the local and hosted checks below.

### Sign-in and profile menu · `feat/profile-menu`

Use email and password for signup and sign-in, with email confirmation and password reset links. Require a display name at signup and include it in the signed-in account response as `displayName`. Keep the email and preferences on **Ma cuisine**, where users can change their name and add, replace or remove a private profile photo. Require a nonblank name and enforce case-insensitive uniqueness across accounts at signup and on profile edits. Preserve the capitalization the user chose. For example, **Jules** is shown as **Jules** and **jules** is unavailable to other accounts.

Show **Se connecter** in the signed-out header. When signed in, show a circular profile button with the account’s photo or initials. Include the display name in the button’s accessible label and offer **Ma cuisine** and **Se déconnecter** in the keyboard-accessible menu.

**Done when** signup confirmation and password reset emails arrive in Mailpit and password sign-in works against local Supabase. Signup and rename reject blank or duplicate names. Names retain their capitalization across sessions. Verify photo upload, replacement, removal, initials, keyboard navigation and isolation between accounts.

### One draft per recipe

Keep one autosaved draft per recipe within the account. Give each new recipe its own ID when drafting begins, including recipes that have yet to be saved. Opening a recipe for editing resumes that recipe’s draft when it exists. Let cooks return to each unfinished recipe from the cookbook.

Keep version checks, save status, and conflict recovery scoped to the draft being edited. Saving a recipe clears only its own draft. Discarding a draft leaves the saved recipe and the account’s other drafts intact. Make the rescue export accept the same draft input as autosave.

**Done when** two new recipes can have independent drafts before either is saved, a saved recipe resumes its own draft, and a second browser profile can resume a draft with unfinished input such as `1/`. A stale write conflicts only with its own draft, and saving or discarding one draft leaves the other available. Verify that a draft at the editor’s tag-text limit can still be exported.

### Release checks before pushing to `main`

1. Integrate all cloud release features and meet their acceptance criteria. Verify that Épicerie fills rows from pasted text, adds recipes from the same entry field, scales expanded recipes, and moves between EDIT and READY. Keep the existing generated-list tools available until the new flow covers their recipe scaling and optional pantry deductions.
2. Pass the build, automated tests and isolated Postgres integration suite. Verify the migration chain and run browser checks against local Supabase. Cover signup, password reset, account switching, cross-device drafts and rescue export, grocery edits and shopping progress on two devices, ingredient removal, and account deletion.
3. Provision a hosted Supabase staging project, apply the release migrations, and connect the integrated Worker build. Use test accounts to verify signup, password sign-in, password reset email delivery, recipe draft and grocery sync, account isolation, and account deletion.

Production deployment follows the push to `main`. The hosted smoke test runs on the integration build before that push.

## Remaining cloud release branches

| Area         | Already implemented                                                                                                                           | New work                                                                                     |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Épicerie     | Saved, reorderable ingredient and free-text rows with a shared note. A separate recipe-generated list supports scaling and pantry deductions. | Fill rows from pasted text, add and scale recipes inline, and switch between EDIT and READY. |
| Garde-manger | Track stock separately from ingredient records.                                                                                               | Add aliases and safe ingredient removal. The grocery list works without pantry setup.        |
| Profile      | Password sign-in, email recovery and a profile menu. Ma cuisine keeps the email, display name, profile photo and preferences.                 | Add account deletion and integrate it with the updated profile page.                         |

Build grocery paste and inline recipe rows on the saved list. Integrate EDIT and READY with both row types. Start independent feature branches from the integration branch. Ingredient aliases, ingredient removal and account deletion can start independently. Add migrations with distinct versions and verify them in integration order. Keep changes to shared navigation and API routing with the branches that introduce the corresponding screens or endpoints.

### Paste to fill grocery rows

Paste a multiline list into **+ Nouvel article** in EDIT. Reuse the recipe editor’s ingredient parser for supported quantities, fractions and units. Add one editable row for each item, in pasted order. Link clear matches to existing ingredients and use standalone rows for unmatched names. Keep ambiguous matches and unrecognized measurements visible for correction, with the original text available for review. Leave quantity blank for name-only lines.

**Done when** pasting `250 ml de lait`, `1/2 tasse de farine` and `Dentifrice` on separate lines fills three rows. The first two show the parsed quantities and units, and **Dentifrice** is a standalone item with a blank quantity. A cook can correct an ambiguous line directly in the list, and the saved rows keep their order after reload.

### Recipe rows in Épicerie · `feat/grocery-recipe-items`

Suggest saved recipes alongside ingredients in **+ Nouvel article** and label each result by type. Keep the existing actions for free-text items and new ingredients. Selecting a recipe adds one row with its title and saved portion count. Place the portion control on that row and let the cook expand it to see the full ingredient list with a small indent. Each recipe row keeps its own portion count and position on the grocery list.

Changing the portions recalculates all measured ingredients in that row. Editing the target quantity of an expanded ingredient scales the entire recipe row, including portions and all other measured ingredients. Reuse the existing scaling rules and unit conversions. Calculate from the saved recipe quantities at full precision and round for display. Keep qualitative amounts such as **Au goût** visible and use measured ingredients as scaling targets.

**Done when** a cook can add a standalone item and two recipes from the same field, then expand either recipe. Changing **Lait** from **250 ml** to **500 ml** in a recipe at **4 portions** doubles the other measured ingredients and changes that row to **8 portions**. Verify that the change applies only to the selected grocery row and that reloading restores the list order and each recipe’s scale.

### Grocery list states · `feat/grocery-shopping-progress`

- **EDIT** is the default, list-building state. Paste text, add or remove rows, reorder items, change standalone quantities, scale recipes and edit the list note.
- **READY** is the shopping state. Show the saved list and let the cook expand recipes and check off items. Provide a clear way back to EDIT when the list needs a change.

Save the active state and shopping progress to the account with the list version. Use the same saved list in both states. When returning to READY, carry over checkmarks where the item and its required quantity still match. Keep pantry use optional.

**Done when** a cook can switch to READY, check off a standalone item or a recipe ingredient, and see the same state and progress on a second signed-in device. After returning to EDIT and rescaling a recipe, verify that READY shows the updated quantities as unchecked and retains the checkmark for a standalone item at its original quantity.

### Ingredient aliases · `feat/ingredient-aliases`

Own alias editing and matching. Attach alternate names to the existing ingredient ID. Use aliases in the ingredient picker and surface ambiguous matches for the cook to resolve.

**Done when** searching an alias finds the existing ingredient, ambiguous matches can be resolved, and recipes keep their original ingredient references.

### Safe ingredient removal · `feat/ingredient-removal`

Own ingredient deletion and its reference checks. Show where an ingredient is in use. Allow removal once blocking references in recipes, drafts, pantry and cooking sessions are cleared. Keep the check and deletion in one database operation. When saved grocery lists are integrated, preserve grocery rows as standalone items if their ingredient is removed.

**Done when** a cook can delete an unused ingredient, a referenced ingredient gets a clear explanation, and concurrent edits cannot leave a dangling reference.

### Account deletion · `feat/account-deletion`

Own the deletion service and a standalone confirmation section. Define what is deleted, how sessions end, and how backups and any required retention are handled. Develop and test the section against the existing account page, then mount **Supprimer mon compte** at the bottom of the updated **Ma cuisine** page after the profile menu merges.

**Done when** a user can confirm deletion of their own account, active sessions stop working, the agreed data lifecycle is verified, and retrying a partial failure leaves the account in a consistent state.

## Longer-term product roadmap

### 1. Personal cookbook

The recipe book has favourites, tags, editable descriptions and a right-hand recipe summary on wide screens. The summary shows portions and ingredient count and can display a duration inferred from a single mention in the steps.

- Move the full ingredient list to the right on wide screens. Hide the description in cooking view and keep it editable. Show confirmed preparation and cooking times below the recipe.
- Let cooks organize recipes into private collections.

### 2. Recipe capture

The editor parses pasted preparation text locally into an editable step preview.

- Expand pasted preparation into a whole-recipe preview. Let the cook correct quantities, units, ingredient matches and steps before saving.
- Add on-device text recognition (OCR) for photos and screenshots. Test French Canadian and English recipes, including fractions and decimal commas.
- Try optional AI-assisted instructions from confirmed cooking facts. Keep manual writing available.

### 3. Account reliability and recovery

Cookd shows draft save status, refreshes sessions, handles cross-device draft conflicts and offers a rescue export. Automated tests cover expired sessions, save retries and draft resume.

- Exercise account switching in a browser before adding sharing. Check that a tab left open on the previous account cannot save into the new account.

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
