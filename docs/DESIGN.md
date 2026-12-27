# Cookd design notes

[Architecture](ARCHITECTURE.md) describes the current app. The [roadmap](ROADMAP.md) tracks implementation and remaining work.

## Existing behavior to preserve

- Ingredient IDs establish identity. Equal names can refer to different ingredients.
- Keep original quantities, units and preparation text. Apply scaling, conversions and display rounding without rewriting the recipe.
- Distinguish unknown amounts, zero stock, availability and “to taste”. Derive groceries from selected sessions and subtract measured stock once. Checking an item never consumes stock.
- Preserve unfinished input with autosave. Offer a rescue export when an editor save fails.
- Show draft save status. On a version conflict, pause autosave and keep local input visible while offering to load the latest copy.
- Keep the public homepage brief. Introduce the private cookbook, portion scaling and grocery planning. Require sign-in to open the kitchen.
- Keep one private kitchen per account. Scope saved recipes, drafts, ingredients, pantry, preferences, plans and shopping checks to that account.
- Calculate cooking quantities in the client. Cloudflare Workers handles the API and Supabase provides authentication and Postgres storage. Postgres checks ownership and write versions.
- Parse pasted preparation text locally and let cooks edit the resulting steps before applying them.

## Current merge

### Sign-in and profile

- Use email and password for signup and sign-in. Send email links for address confirmation and password reset. Existing email-code accounts keep their kitchens and can set a password by requesting a reset.
- Require a nonblank display name at signup and on profile edits. Enforce uniqueness across accounts without regard to case and retain the user’s capitalization for display. **Jules** and **jules** count as the same name. Include `displayName` in the signed-in account response.
- Show **Se connecter** when signed out. Use a circular profile button with the account photo or initials in the signed-in header. Include the display name in its accessible label. The menu offers **Ma cuisine** and **Se déconnecter** and supports keyboard navigation and Escape.
- Keep the email, display-name editing and preferences on **Ma cuisine**. Let cooks add, replace or remove a JPEG, PNG, WebP, HEIC or HEIF photo. The browser accepts originals up to 20 MiB and 30 megapixels. Preview the square crop and move its centre or adjust the zoom before saving. A browser worker decodes HEIC and HEIF locally using [libheif-js](https://github.com/catdad-experiments/libheif-js). The browser re-encodes the crop at up to 512 × 512 pixels without the original metadata. The upload has a 2 MiB limit and is stored in private Supabase Storage with one account-scoped object per profile.

### Recipe drafts

- Give each recipe one autosaved draft per account. Allocate a recipe ID when starting a new draft, so several new recipes can be in progress before their first save.
- Open the draft for the selected recipe and let cooks resume each unfinished recipe from the cookbook. Scope draft versions, save status and conflict recovery to that recipe. Saving or discarding a draft affects only that draft, with the recipe and draft updated together on final save.
- Preserve raw input such as incomplete fractions. Use the same draft-input limits for autosave and rescue export.

### Release verification

- Keep the existing recipe-generated grocery list for this merge. Verify the build, automated tests, migrations and browser flows against local Supabase before merging.
- Set up a hosted Supabase project and verify password signup, sign-in, password reset delivery, draft sync and account isolation there before production deployment.

## Proposed defaults for follow-up work

### Cookbook

- Treat aliases as names for the same ingredient. Ask the cook to resolve ambiguous matches. Show where an ingredient is used and permit removal after blocking references are cleared.
- Store optional, user-confirmed preparation and cooking times. Step durations may overlap or describe resting.

### Grocery list

- Make the saved list an editable checklist. Give each row its own ID and label, an optional positive numeric quantity, and an optional free-text description for shopping details. A row may link to an ingredient or stand alone.
- Default a manually added ingredient row to the ingredient’s existing unit and show that unit beside the quantity. Use a count by default for standalone rows, such as **Dentifrice**, quantity **2**, description **Tubes sans menthe**. Store the unit with the row so the label, quantity, unit and description stay usable if the ingredient link is removed.
- Choose recipes and adjust portions in Épicerie. Start with the quantities and units from the selected recipes and reuse the existing scaling and aggregation for a preview. Match existing rows by ingredient ID and offer to combine quantities when their units are compatible. Apply changes only after review, preserving standalone rows, descriptions and manual edits unless the cook chooses to update them.
- Keep pantry use optional. A list can start with manual additions, recipe selections or both. If measured stock is available, offer to deduct compatible quantities during review.
- When creating a new list, drop checked rows from the previous list. Include fresh rows for ingredients required by the new recipes, even if those ingredients were checked on the previous list.
- Sync list contents and shopping progress to the account. Try moving rows between **À acheter** and **Dans le panier**, with a way to move them back.

### Account deletion

- Place **Supprimer mon compte** at the bottom of **Ma cuisine** with a confirmation step and define the deletion and retention behavior before shipping it.

### Capture and AI

- Extend pasted preparation into a whole-recipe preview with editable ingredient matches, quantities, units and steps. Process photos and screenshots locally. Exclude URL scraping and bulk imports. Discard temporary images and OCR text after review.
- For an explicit AI request, preview the confirmed ingredients, quantities and ordered operations with their techniques, times and temperatures. Exclude source images, original prose, raw OCR, URLs, author details and private notes.
- Flag invented steps, missing ingredients and changed values. Require review before saving privately. Sharing requires a separate decision.

### Storage and sync

- Keep favourites, plans, checks and display preferences personal when groups receive selected shares.
- If photo storage is added, keep photos private, back them up alongside their records and test restoration.

### Sharing and language

- Share a reviewed snapshot with an explicit audience. Private edits stay private until shared again. Exclude private notes, drafts and pantry data.
- A bookmark follows access to the share. An authorized editable copy gets new IDs and retains source, credited author, sharer and reuse permissions. Check photo permissions separately.
- Record source measures and conversion rates on shared revisions. If a source cup is 250 ml and the destination uses 240 ml, show the difference before copying.
- Keep interface language, source language, reading preference and measurements independent. Tie translations to the exact revision, label machine output and keep the original available.
- Withdrawal or lost membership ends fresh access through direct links, search, media and translations. Handle retained copies according to recorded permissions and removal policy.

## Decisions still open

- **Before schema changes** — Can recipe sections repeat an ingredient? How will existing kitchens and backups migrate?
- **Account retention** — Define how account data is retained, deleted and restored.
- **Before external processing or publication** — Review Canadian copyright, Québec privacy, provider terms, consent, reporting and removal. Define what may be copied, translated, retained or reshared.
