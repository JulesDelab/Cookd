# Cookd design notes

[Architecture](ARCHITECTURE.md) describes the current app. These notes guide the [roadmap](ROADMAP.md). Future choices remain proposals.

## Existing behavior to preserve

- Ingredient IDs establish identity. Equal names can refer to different ingredients.
- Keep original quantities, units and preparation text. Apply scaling, conversions and display rounding without rewriting the recipe.
- Distinguish unknown amounts, zero stock, availability and “to taste”. Derive groceries from selected sessions and subtract measured stock once. Checking an item never consumes stock.
- Preserve unfinished input in one autosaved editor draft. Offer a rescue export when an editor save fails.
- Keep the public homepage brief. Introduce the private cookbook, portion scaling and grocery planning. Require email-code sign-in to open the kitchen.

## Proposed defaults

### Cookbook

- Treat aliases as names for the same ingredient. Ask the cook to resolve ambiguous matches. Archive referenced ingredients until all references are removed or reassigned.
- Store optional, user-confirmed preparation and cooking times. Step durations may overlap or describe resting.

### Capture and AI

- Process pasted text, photos and screenshots locally. Exclude URL scraping and bulk imports. Discard temporary images and OCR text after review.
- For an explicit AI request, preview the confirmed ingredients, quantities and ordered operations with their techniques, times and temperatures. Exclude source images, original prose, raw OCR, URLs, author details and private notes.
- Flag invented steps, missing ingredients and changed values. Require review before saving privately. Sharing requires a separate decision.

### Storage and sync

- Start with one owner and one kitchen. Keep ingredients, recipes, pantry and household measures together. Keep favourites, plans, checks and display preferences personal. Groups receive selected shares.
- Keep cooking calculations in the client. Cloudflare Workers handles the API, and Supabase provides email-code authentication and Postgres storage. Check access on every read and write.
- Keep drafts and saved records scoped to the account. Check record revisions on the server and preserve unsent edits when a device needs to reload a conflicting draft.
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
