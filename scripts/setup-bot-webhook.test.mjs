import test from "node:test";
import assert from "node:assert/strict";
import {
  parseWebhookArgs,
  redactSecrets,
  resolveDefaultWebhookUrl,
  validateWebhookConfig,
} from "./setup-bot-webhook.mjs";

test("resolveDefaultWebhookUrl derives pandazen-bot endpoint from config.js", async () => {
  const url = await resolveDefaultWebhookUrl();
  assert.equal(url, "https://uibxipgdfccgbmnwftgv.supabase.co/functions/v1/pandazen-bot");
});

test("validateWebhookConfig enforces https URL and Telegram secret_token character set", () => {
  assert.deepEqual(
    validateWebhookConfig("https://example.supabase.co/functions/v1/pandazen-bot", "pz_secret-2026", true),
    [],
  );

  const errors = validateWebhookConfig("http://insecure.example", "bad secret!", true);
  assert.equal(errors.length, 2);
});

test("parseWebhookArgs and redactSecrets handle flags and sensitive values", () => {
  const args = parseWebhookArgs(["--apply", "--drop-pending-updates", "--webhook-url", "https://a.example/hook"]);
  assert.equal(args.apply, true);
  assert.equal(args.dropPendingUpdates, true);
  assert.equal(args.webhookUrl, "https://a.example/hook");

  const safe = redactSecrets("tok=123:abc sec=my_sec", ["123:abc", "my_sec"]);
  assert.equal(safe, "tok=[REDACTED] sec=[REDACTED]");
});
