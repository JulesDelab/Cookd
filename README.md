# Cookd

Cookd is a private recipe book with a French Canadian interface. Sign in with your email address and password. Recipes, ingredients, display settings and one unfinished recipe are available on every device signed in to your account.

- **Recettes** lists saved recipes and lets you create or edit one. **Retour à mes recettes** leaves the editor after saving the latest draft. **Reprendre le brouillon** loads the current draft, including unfinished amounts such as `1/`. The ingredient picker offers templates and lets you create custom ingredients independently of stock tracking.
- **Repas & Épicerie** combines the requirements of selected recipes and subtracts compatible measured stock once. Adapt recipes by portions or by a measured ingredient. Unfinished scaling input is saved separately and its recipe is flagged for review. Shopping checks are saved per ingredient and unit.
- **Garde-manger** tracks measured quantities or availability for saved ingredients. A blank amount means unknown, and a zero means the ingredient is out of stock. Use **Gérer les ingrédients** to add or edit ingredients. Removing tracking leaves the ingredient in the picker.
- Open **Ma cuisine** from the profile button to edit your display name and photo or change temperature, household measure and rounding preferences.

See the [release plan](https://chatgpt.com/space/page_36dcb918842c81919e6fccde20879207) for the cloud milestones and the [architecture notes](docs/ARCHITECTURE.md) for the current app.

## Local development

Use Node.js 22.12+, npm, Docker and Supabase CLI 2.108.0 or newer. On Windows, use `npm.cmd` if PowerShell blocks `npm`. [Supabase CLI installation](https://supabase.com/docs/guides/local-development/cli/getting-started) · [CLI configuration](https://supabase.com/docs/guides/local-development/cli/config)

1. Run `supabase start` from the repo. The local Supabase stack applies the [versioned Postgres migrations](supabase/migrations) and starts Auth, the Data API and Mailpit. When the stack is already running, apply pending migrations with `supabase migration up --local`. [Supabase local migrations](https://supabase.com/docs/guides/local-development/overview)
2. Create an ignored `.dev.vars` file at the repo root. Copy the local publishable key shown by `supabase status`. The Worker uses the publishable key and the signed-in user's access token.

   ```dotenv
   SUPABASE_URL=http://127.0.0.1:54321
   SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
   ```

3. Install dependencies, build the client and run the Worker locally.

   ```sh
   npm ci
   npm run build
   npm exec -- wrangler dev --local --ip 127.0.0.1 --port 4217
   ```

Create an account in [Cookd](http://127.0.0.1:4217/), then open the confirmation link in [Mailpit](http://127.0.0.1:54324/). Use **Mot de passe oublié?** to test the recovery email. With Wrangler running, `npm run dev` can also serve the UI on [Vite](http://127.0.0.1:5173/) and proxy API requests to the Worker.

For hosted Auth, set the Cookd origin as the Site URL, allow its root URL for redirects, enable email confirmation and set the minimum password length to eight. Configure custom SMTP and install the [confirmation](supabase/templates/confirmation.html) and [recovery](supabase/templates/recovery.html) templates. [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates) · [Supabase SMTP setup](https://supabase.com/docs/guides/auth/auth-smtp)

Keep anonymous sign-ins disabled in the hosted Supabase project. Existing members can request a password reset to regain access with their existing email address and edit the display name assigned during the upgrade. [Supabase anonymous sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous)

## Local verification

`npm run build` runs the unit tests, TypeScript checking and the Vite build. `npm run test:postgres` runs the application migrations and tests against a loopback PostgreSQL 16+ instance with ICU support and `psql` on the path. Use an isolated test server and a local admin URL in `COOKD_TEST_POSTGRES_URL`. The suite creates temporary databases and uses synthetic Auth identities with the same claims and database roles used by Supabase. Set `COOKD_PSQL` to the full `psql` path if needed. It checks permissions, account isolation, rollback, stale edits, raw draft resume, pantry states and shopping calculations.

```sh
COOKD_TEST_POSTGRES_URL=postgresql://postgres@127.0.0.1:55437/postgres npm run test:postgres
```

With the local Worker and Supabase stack running on the ports above, run `npm run test:browser` to verify the saved grocery list in headless Chrome. The test creates disposable local accounts and uses temporary browser profiles. Set `COOKD_CHROME` to the Chrome or Chromium executable if it is installed outside the usual location.

With the local Supabase stack running, confirm a signup in Mailpit, sign out and sign back in with the password. Reset the password using the recovery email and sign in with the new password. Use a second account to test case-insensitive duplicate names at signup and on rename. Verify avatar upload, replacement, removal, initials and keyboard navigation through the profile menu.

Sign in to the same account from two independent browser profiles. Resume a draft containing `1/` in both, then save or discard in one profile. Edit in the older profile and verify that Cookd preserves the local input and offers to load the latest copy.

For account switching, leave a draft or **Ma cuisine** open in one tab. In a second tab in the same profile, sign out and sign in as a different account. Verify that saving or signing out from the first tab is rejected and that the second account stays signed in with its own data.

## Hosted release

1. Confirm the target Supabase project and its applied migration versions. Take a database backup and verify the restore procedure before changing the target. If upgrading an existing deployment, use a staging copy with representative data to check the upgrade and review the treatment of old shopping checks and any anonymous kitchens.
2. Apply the pending migrations in order and deploy the matching Worker with the target project's `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. For an upgrade from a Worker that uses the RPCs removed by migrations `007` or `008`, schedule a maintenance window for the database change and Worker deployment. Legacy checks without a quantity snapshot stop appearing, and migration `009` requires registered accounts.
3. Verify hosted email delivery for signup confirmation and password reset. Run the browser checks above and verify that a shopping list and its checks survive a reload. If an upgrade fails during the maintenance window, restore a compatible Worker and database before reopening the app to writes.

## Cloud architecture

Cloudflare Workers serves `/api/*` and Static Assets serves the React client. The browser uses HttpOnly session cookies and the Worker verifies the Supabase session. The verified Supabase user UUID owns each Cookd row. Postgres tables live in a private schema with row-level security and owner-scoped foreign keys. Authenticated clients call the public Cookd RPCs, which derive ownership from `auth.uid()` and apply database validation and version checks. Final save updates the recipe, its lines and steps, and clears the draft in one Postgres transaction. [Supabase database functions](https://supabase.com/docs/guides/database/functions)
