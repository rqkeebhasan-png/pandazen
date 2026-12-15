import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildBotApiPayloads,
  buildProfilePhotoFormData,
  mergeCommands,
  parseCliArgs,
  redactToken,
  validateBotConfig,
} from "./upgrade-pandazen-bot.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test("bot-config.json satisfies all Telegram Bot API limits", async () => {
  const raw = await readFile(path.join(__dirname, "bot-config.json"), "utf8");
  const config = JSON.parse(raw);

  const errors = validateBotConfig(config);
  assert.deepEqual(errors, []);
  assert.equal(config.name, "Pandazen");
  assert.ok(config.shortDescription.length <= 120);
  assert.ok(config.description.length <= 512);
  assert.equal(config.menuButton.type, "web_app");
  assert.ok(config.menuButton.url.startsWith("https://"));
});

test("validateBotConfig rejects invalid lengths and malformed commands", () => {
  const bad = {
    name: "",
    shortDescription: "x".repeat(121),
    description: "x".repeat(513),
    menuButton: { type: "web_app", text: "Play", url: "http://insecure.example" },
    commands: [
      { command: "Bad-Command", description: "Valid desc" },
      { command: "ok", description: "no" },
    ],
  };

  const errors = validateBotConfig(bad);
  assert.ok(errors.some((e) => e.includes("name")));
  assert.ok(errors.some((e) => e.includes("shortDescription")));
  assert.ok(errors.some((e) => e.includes("description is 513")));
  assert.ok(errors.some((e) => e.includes("https://")));
  assert.ok(errors.some((e) => e.includes("Bad-Command")));
  assert.ok(errors.some((e) => e.includes("/ok")));
});

test("mergeCommands keeps new definitions first and optionally appends existing custom commands", () => {
  const desired = [
    { command: "start", description: "New start" },
    { command: "play", description: "New play" },
  ];
  const existing = [
    { command: "start", description: "Old start" },
    { command: "legacy", description: "Existing custom command" },
  ];

  assert.deepEqual(mergeCommands(desired, existing, false), desired);
  assert.deepEqual(mergeCommands(desired, existing, true), [
    { command: "start", description: "New start" },
    { command: "play", description: "New play" },
    { command: "legacy", description: "Existing custom command" },
  ]);
});

test("buildBotApiPayloads shapes Telegram endpoints and miniAppUrl override", () => {
  const config = {
    name: "Pandazen",
    shortDescription: "Short",
    description: "Longer description",
    menuButton: { type: "web_app", text: "Play Pandazen", url: "https://example.com/a" },
    commands: [{ command: "start", description: "Start dojo" }],
  };

  const payloads = buildBotApiPayloads(config, { miniAppUrl: "https://custom.example/app" });
  assert.deepEqual(payloads.setMyName, { name: "Pandazen" });
  assert.deepEqual(payloads.setMyShortDescription, { short_description: "Short" });
  assert.deepEqual(payloads.setMyDescription, { description: "Longer description" });
  assert.deepEqual(payloads.setMyCommands, {
    commands: [{ command: "start", description: "Start dojo" }],
  });
  assert.deepEqual(payloads.setChatMenuButton, {
    menu_button: {
      type: "web_app",
      text: "Play Pandazen",
      web_app: { url: "https://custom.example/app" },
    },
  });
});

test("buildProfilePhotoFormData builds InputProfilePhotoStatic multipart payload", async () => {
  const form = buildProfilePhotoFormData(Buffer.from([0xff, 0xd8, 0xff]), "avatar.jpg");
  const photoMeta = JSON.parse(String(form.get("photo")));
  assert.deepEqual(photoMeta, { type: "static", photo: "attach://photo_file" });

  const file = form.get("photo_file");
  assert.ok(file instanceof Blob);
  assert.equal(file.size, 3);
});

test("parseCliArgs parses flags cleanly", () => {
  const parsed = parseCliArgs([
    "--apply",
    "--preserve-existing-commands",
    "--mini-app-url",
    "https://pandazen.example/",
  ]);
  assert.equal(parsed.apply, true);
  assert.equal(parsed.preserveExistingCommands, true);
  assert.equal(parsed.miniAppUrl, "https://pandazen.example/");
});

test("redactToken strips bot token from error text", () => {
  const secret = "123456:ABC-DEF_secret";
  const redacted = redactToken(`POST https://api.telegram.org/bot${secret}/getMe failed`, secret);
  assert.equal(redacted.includes(secret), false);
  assert.ok(redacted.includes("[REDACTED_TOKEN]"));
});
