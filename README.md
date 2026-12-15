# Pandazen Mini App

Pandazen is a mobile-first Telegram Mini App served as plain static files from GitHub Pages. It uses the official Telegram Mini Apps SDK for the Web App session and Supabase Database + Edge Functions for all game state and actions. There is no application server or build step on GitHub Pages.

## What is included

- Static frontend: `index.html`, `styles.css`, and `app.js`.
- Telegram Web Apps SDK integration. The frontend sends Telegram's signed `initData` to Supabase; the server verifies its HMAC using the bot token stored as a Supabase secret.
- Supabase Edge Function `pandazen-api`, which verifies Telegram identity and calls the database action function with a server-only service-role key.
- Supabase migration for player balances, energy, passive/offline earnings, upgrades, daily streaks, idempotent mission claims, referrals, and leaderboard data.

The browser never creates or optimistically changes Bamboo balances. It only renders the complete state returned by the Supabase backend after an action.

## Setup

1. Create a Supabase project and install the Supabase CLI.
2. Link this folder to the project, then apply the schema:

   ```sh
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   supabase db push
   ```

3. Configure the Telegram bot token, webhook secret, and Admin Console password only as Supabase Edge Function secrets:

   ```sh
   supabase secrets set TELEGRAM_BOT_TOKEN=YOUR_BOT_TOKEN TELEGRAM_WEBHOOK_SECRET=YOUR_WEBHOOK_SECRET ADMIN_SECRET=YOUR_ADMIN_PASSWORD
   ```

   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to deployed Supabase Edge Functions by Supabase. Never copy the service-role key, bot token, webhook secret, or admin secret into this repository.

4. Deploy all three Edge Functions:

   ```sh
   supabase functions deploy pandazen-api
   supabase functions deploy pandazen-admin
   supabase functions deploy pandazen-bot
   ```

   `supabase/config.toml` disables Supabase JWT verification for these functions because `pandazen-api` authenticates via Telegram's signed `initData`, `pandazen-admin` authenticates via `ADMIN_SECRET` + signed HMAC session tokens, and `pandazen-bot` authenticates via `X-Telegram-Bot-Api-Secret-Token` (`TELEGRAM_WEBHOOK_SECRET`). Do not remove that verification in any `index.ts`.

5. In `config.js`, set the Supabase project URL and **public anon key**. This key is intentionally public; RLS, function permissions, Telegram `initData` verification, and `ADMIN_SECRET` verification protect game data and admin actions.
6. Publish the repository root with GitHub Pages (Settings → Pages). No server-side GitHub Pages features or framework build are required.
7. Set the published HTTPS URL as the Mini App URL for `@PandazenBot` using BotFather. Open `/admin.html` on the published URL to access the Admin Console.

For local visual work, both `index.html` and `admin.html` include a local Demo Preview mode outside Telegram / before backend deployment.

## Backend rules

The `pandazen-api` Edge Function accepts `get_game_state`, `tap_bamboo`, `upgrade_game`, `claim_mission`, and `claim_daily_reward`. It verifies Telegram's `initData` (including its age) and derives the player ID from the signed Telegram user object; client-supplied identity and Bamboo values are ignored.

The `pandazen-admin` Edge Function verifies `ADMIN_SECRET` on login, issues short-lived HMAC session tokens, and executes `pandazen_admin_action` (`get_dashboard`, `create_task`, `toggle_task`, `delete_task`) to report total/active player metrics and manage dynamic tasks stored in `public.pandazen_tasks`.

For Telegram's bot-token HMAC validation, the Edge Function excludes `hash` from the data-check string and retains other fields, including `signature`, when present. `signature` is excluded only for Telegram's separate third-party Ed25519 validation scheme. Run all focused validator tests with:

```sh
node --test "supabase/functions/pandazen-api/*.test.mjs" "supabase/functions/pandazen-admin/*.test.mjs" "supabase/functions/pandazen-bot/*.test.mjs" "scripts/*.test.mjs"
```

All game state is stored in Supabase. The database function serializes each player's changes, checks energy and upgrade costs, caps offline passive earnings at three hours, and only allows each mission reward to be claimed once per day. Bamboo is an internal game score only: there are no tokens, withdrawals, or crypto functionality.

There are 20 evolution ranks from `Baby Panda` (0) and `Dewdrop Cub` (150) up to `Imperial Panda` (750,000) and `Panda King` (1,000,000), spanning 5 visual panda gear tiers. Upgrade keys are `tap_power`, `max_energy`, `energy_regen`, and `passive_income`.
