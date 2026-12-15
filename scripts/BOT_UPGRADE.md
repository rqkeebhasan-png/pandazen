# Pandazen Telegram Bot Upgrade Guide (Bot API Only)

This guide applies the redesigned **Pandazen Moonlit Bamboo Dojo** identity to your existing Telegram Bot using the official Telegram Bot API — **without touching the Mini App, Supabase Edge Functions, or your existing webhook/polling handler**.

## What Gets Updated

Defined in `scripts/bot-config.json`:

- **Name (`setMyName`)**: `Pandazen`
- **Short Description (`setMyShortDescription`)**: Concise moonlit dojo profile tagline
- **Description (`setMyDescription`)**: Structured overview of tapping, 20 evolution ranks, 4 upgrades, daily streaks, missions, and leaderboard
- **Command Menu (`setMyCommands`)**: `/start`, `/play`, `/daily`, `/missions`, `/invite`, `/leaderboard`, `/help`
- **Menu Button (`setChatMenuButton`)**: `Play Pandazen` (`web_app` button opening the Mini App)
- **Profile Photo (`setMyProfilePhoto`)**: `assets/bot/pandazen-avatar.jpg`

> Your existing webhook (`getWebhookInfo`) is **never modified or deleted**, so existing bot behavior is preserved. Before applying any change, the script also saves a local JSON backup (`scripts/.bot-backup-<timestamp>.json`, gitignored).

---

## Step 1: Preview (Dry Run)

Verify all payloads and check Telegram Bot API character limits locally (no token needed):

```powershell
node scripts/upgrade-pandazen-bot.mjs --dry-run
```

## Step 2: Apply Live Updates

Set your bot token in your current PowerShell session only and run `--apply`:

```powershell
$env:TELEGRAM_BOT_TOKEN = "YOUR_BOT_TOKEN_HERE"
node scripts/upgrade-pandazen-bot.mjs --apply
Remove-Item Env:TELEGRAM_BOT_TOKEN
```

### Useful Optional Flags

- **Custom Mini App URL** (defaults to `https://rqkeebhasan-png.github.io/pandazen/`):
  ```powershell
  node scripts/upgrade-pandazen-bot.mjs --apply --mini-app-url "https://your-custom-domain.example/"
  ```
- **Keep any extra legacy commands already on the bot**:
  ```powershell
  node scripts/upgrade-pandazen-bot.mjs --apply --preserve-existing-commands
  ```
- **Rollback text, commands, and menu button** from a saved backup:
  ```powershell
  node scripts/upgrade-pandazen-bot.mjs --restore scripts/.bot-backup-YYYY-MM-DDTHH-MM-SS-SSSZ.json
  ```

---

## Step 3 (Optional, 10 Seconds in `@BotFather`): Description Picture Banner

Telegram's Bot API supports setting the bot's **profile photo** (`setMyProfilePhoto`), while the **640×360 Description Picture** shown above *"What can this bot do?"* in empty chats can only be uploaded in `@BotFather`:

1. Open `@BotFather` in Telegram.
2. Send `/mybots` → select **Pandazen** → **Edit Bot** → **Edit Description Picture**.
3. Upload `assets/bot/pandazen-banner.jpg` (`640×360` JPEG).

---

## Step 4: Connect Live Command Replies (Webhook)

To make `/start`, `/play`, `/daily`, `/missions`, `/invite`, `/leaderboard`, and `/help` reply live in Telegram chat using the `pandazen-bot` Edge Function:

1. Store `TELEGRAM_WEBHOOK_SECRET` (only `A-Z`, `a-z`, `0-9`, `_`, `-`, 1–256 chars) as a Supabase Edge Function secret on the project.
2. Deploy `pandazen-bot`.
3. Register the webhook with Telegram:

   ```powershell
   $env:TELEGRAM_BOT_TOKEN = "YOUR_BOT_TOKEN_HERE"
   $env:TELEGRAM_WEBHOOK_SECRET = "YOUR_WEBHOOK_SECRET_HERE"
   node scripts/setup-bot-webhook.mjs --apply
   Remove-Item Env:TELEGRAM_BOT_TOKEN, Env:TELEGRAM_WEBHOOK_SECRET
   ```
