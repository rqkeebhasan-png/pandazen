import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

export const WEBHOOK_SECRET_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

/** Redact bot token and webhook secret from log output. */
export function redactSecrets(text, secrets = []) {
  let result = String(text ?? "");
  for (const s of secrets) {
    if (s) result = result.split(s).join("[REDACTED]");
  }
  return result;
}

/** Extract supabaseUrl from config.js if --webhook-url is not explicitly passed. */
export async function resolveDefaultWebhookUrl(configJsPath = path.join(REPO_ROOT, "config.js")) {
  const raw = await readFile(configJsPath, "utf8");
  const match = raw.match(/supabaseUrl\s*:\s*["'](https:\/\/[^"']+)["']/);
  if (!match) {
    throw new Error("Could not find supabaseUrl in config.js. Pass --webhook-url explicitly.");
  }
  return `${match[1].replace(/\/+$/, "")}/functions/v1/pandazen-bot`;
}

/** Validate webhook URL and secret_token against Telegram Bot API rules. */
export function validateWebhookConfig(webhookUrl, webhookSecret, requireSecret = true) {
  const errors = [];
  if (typeof webhookUrl !== "string" || !webhookUrl.startsWith("https://")) {
    errors.push("Webhook URL must start with https://.");
  }
  if (requireSecret) {
    if (typeof webhookSecret !== "string" || !WEBHOOK_SECRET_PATTERN.test(webhookSecret)) {
      errors.push("TELEGRAM_WEBHOOK_SECRET must be 1-256 characters using only A-Z, a-z, 0-9, _, or -.");
    }
  }
  return errors;
}

export function parseWebhookArgs(argv) {
  const args = {
    apply: false,
    status: false,
    webhookUrl: "",
    dropPendingUpdates: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--apply") args.apply = true;
    else if (token === "--dry-run") args.apply = false;
    else if (token === "--status") args.status = true;
    else if (token === "--drop-pending-updates") args.dropPendingUpdates = true;
    else if (token === "--webhook-url" && argv[i + 1]) args.webhookUrl = argv[++i];
    else if (token === "--help" || token === "-h") args.help = true;
    else throw new Error(`Unknown or incomplete argument: ${token}`);
  }
  return args;
}

async function callTelegram(botToken, method, body) {
  const response = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(`Telegram ${method} failed: ${data.description || response.statusText}`);
  }
  return data.result;
}

async function main() {
  const args = parseWebhookArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`Usage: node scripts/setup-bot-webhook.mjs [options]

Options:
  --dry-run                  Validate webhook URL and preview payload (default)
  --apply                    Register webhook via Telegram setWebhook
  --status                   Inspect current Telegram getWebhookInfo
  --webhook-url <https-url>  Override Edge Function webhook URL
  --drop-pending-updates     Drop queued updates when setting webhook
`);
    return;
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || "";

  if (args.status) {
    if (!botToken) throw new Error("TELEGRAM_BOT_TOKEN is required for --status.");
    const info = await callTelegram(botToken, "getWebhookInfo");
    console.log(JSON.stringify(info, null, 2));
    return;
  }

  const webhookUrl = args.webhookUrl || (await resolveDefaultWebhookUrl());
  const errors = validateWebhookConfig(webhookUrl, webhookSecret, args.apply);
  if (errors.length > 0) {
    throw new Error(`Invalid webhook configuration:\n- ${errors.join("\n- ")}`);
  }

  if (!args.apply) {
    console.log("Webhook dry run passed.");
    console.log(JSON.stringify({
      url: webhookUrl,
      allowed_updates: ["message", "callback_query"],
      drop_pending_updates: args.dropPendingUpdates,
      secret_token: webhookSecret ? "[PROVIDED]" : "[SET TELEGRAM_WEBHOOK_SECRET]",
    }, null, 2));
    return;
  }

  if (!botToken) {
    throw new Error("TELEGRAM_BOT_TOKEN is required for --apply.");
  }

  try {
    await callTelegram(botToken, "setWebhook", {
      url: webhookUrl,
      secret_token: webhookSecret,
      allowed_updates: ["message", "callback_query"],
      drop_pending_updates: args.dropPendingUpdates,
    });
    const info = await callTelegram(botToken, "getWebhookInfo");
    console.log(`Webhook registered -> ${info.url}`);
    console.log(`Pending updates: ${info.pending_update_count ?? 0}`);
  } catch (err) {
    console.error(redactSecrets(err instanceof Error ? err.message : String(err), [botToken, webhookSecret]));
    process.exitCode = 1;
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main();
}
