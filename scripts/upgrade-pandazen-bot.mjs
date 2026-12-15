import { readFile, writeFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG_PATH = path.join(__dirname, "bot-config.json");

export const TELEGRAM_LIMITS = {
  nameMax: 64,
  shortDescriptionMax: 120,
  descriptionMax: 512,
  maxCommands: 100,
  commandPattern: /^[a-z0-9_]{1,32}$/,
  commandDescMin: 3,
  commandDescMax: 256,
  menuButtonTextMax: 64,
  profilePhotoMaxBytes: 5 * 1024 * 1024,
};

/**
 * Redacts a Telegram bot token from strings before logging.
 */
export function redactToken(text, token) {
  const value = String(text ?? "");
  if (!token) return value;
  return value.split(token).join("[REDACTED_TOKEN]");
}

/**
 * Validates bot configuration against Telegram Bot API limits.
 */
export function validateBotConfig(config) {
  const errors = [];
  if (!config || typeof config !== "object") {
    return ["Configuration must be a JSON object."];
  }

  if (typeof config.name !== "string" || config.name.trim().length === 0) {
    errors.push("name is required.");
  } else if (config.name.length > TELEGRAM_LIMITS.nameMax) {
    errors.push(`name exceeds ${TELEGRAM_LIMITS.nameMax} characters.`);
  }

  if (typeof config.shortDescription !== "string") {
    errors.push("shortDescription must be a string.");
  } else if (config.shortDescription.length > TELEGRAM_LIMITS.shortDescriptionMax) {
    errors.push(
      `shortDescription is ${config.shortDescription.length} chars (max ${TELEGRAM_LIMITS.shortDescriptionMax}).`,
    );
  }

  if (typeof config.description !== "string") {
    errors.push("description must be a string.");
  } else if (config.description.length > TELEGRAM_LIMITS.descriptionMax) {
    errors.push(
      `description is ${config.description.length} chars (max ${TELEGRAM_LIMITS.descriptionMax}).`,
    );
  }

  if (!Array.isArray(config.commands) || config.commands.length === 0) {
    errors.push("commands must be a non-empty array.");
  } else {
    if (config.commands.length > TELEGRAM_LIMITS.maxCommands) {
      errors.push(`commands exceeds max of ${TELEGRAM_LIMITS.maxCommands}.`);
    }
    const seen = new Set();
    for (const entry of config.commands) {
      if (!entry || typeof entry !== "object") {
        errors.push("Each command entry must be an object.");
        continue;
      }
      if (!TELEGRAM_LIMITS.commandPattern.test(entry.command ?? "")) {
        errors.push(`Invalid command name "${entry.command}" (use 1-32 lowercase a-z, 0-9, _).`);
      }
      if (seen.has(entry.command)) {
        errors.push(`Duplicate command "${entry.command}".`);
      }
      seen.add(entry.command);
      const descLen = (entry.description ?? "").length;
      if (descLen < TELEGRAM_LIMITS.commandDescMin || descLen > TELEGRAM_LIMITS.commandDescMax) {
        errors.push(
          `Command "/${entry.command}" description must be ${TELEGRAM_LIMITS.commandDescMin}-${TELEGRAM_LIMITS.commandDescMax} chars (got ${descLen}).`,
        );
      }
    }
  }

  const menu = config.menuButton;
  if (!menu || menu.type !== "web_app") {
    errors.push('menuButton.type must be "web_app".');
  } else {
    if (!menu.text || menu.text.length > TELEGRAM_LIMITS.menuButtonTextMax) {
      errors.push(`menuButton.text must be 1-${TELEGRAM_LIMITS.menuButtonTextMax} chars.`);
    }
    if (typeof menu.url !== "string" || !menu.url.startsWith("https://")) {
      errors.push("menuButton.url must be an https:// URL.");
    }
  }

  return errors;
}

/**
 * Merges newly defined commands with existing commands if preserveExisting is enabled.
 */
export function mergeCommands(desiredCommands, existingCommands = [], preserveExisting = false) {
  if (!preserveExisting || !Array.isArray(existingCommands) || existingCommands.length === 0) {
    return desiredCommands;
  }
  const byCommand = new Map();
  for (const cmd of desiredCommands) {
    byCommand.set(cmd.command, cmd);
  }
  const merged = [...desiredCommands];
  for (const existing of existingCommands) {
    if (existing?.command && !byCommand.has(existing.command)) {
      merged.push({ command: existing.command, description: existing.description });
      byCommand.set(existing.command, existing);
    }
  }
  return merged;
}

/**
 * Builds the multipart FormData payload for Telegram's setMyProfilePhoto method.
 */
export function buildProfilePhotoFormData(photoBuffer, filename = "pandazen-avatar.jpg") {
  const form = new FormData();
  form.append("photo", JSON.stringify({ type: "static", photo: "attach://photo_file" }));
  form.append("photo_file", new Blob([photoBuffer], { type: "image/jpeg" }), filename);
  return form;
}

/**
 * Builds the JSON request payloads for all non-media Telegram Bot API updates.
 */
export function buildBotApiPayloads(config, options = {}) {
  const commands = mergeCommands(
    config.commands,
    options.existingCommands,
    Boolean(options.preserveExistingCommands),
  );
  const miniAppUrl = options.miniAppUrl || config.menuButton.url;

  return {
    setMyName: { name: config.name },
    setMyShortDescription: { short_description: config.shortDescription },
    setMyDescription: { description: config.description },
    setMyCommands: { commands },
    setChatMenuButton: {
      menu_button: {
        type: "web_app",
        text: config.menuButton.text,
        web_app: { url: miniAppUrl },
      },
    },
  };
}

export function parseCliArgs(argv) {
  const args = {
    apply: false,
    skipPhoto: false,
    preserveExistingCommands: false,
    configPath: DEFAULT_CONFIG_PATH,
    miniAppUrl: process.env.PANDAZEN_MINI_APP_URL || "",
    backupPath: "",
    restorePath: "",
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--apply") args.apply = true;
    else if (token === "--dry-run") args.apply = false;
    else if (token === "--skip-photo") args.skipPhoto = true;
    else if (token === "--preserve-existing-commands") args.preserveExistingCommands = true;
    else if (token === "--mini-app-url" && argv[i + 1]) args.miniAppUrl = argv[++i];
    else if (token === "--config" && argv[i + 1]) args.configPath = path.resolve(argv[++i]);
    else if (token === "--backup" && argv[i + 1]) args.backupPath = path.resolve(argv[++i]);
    else if (token === "--restore" && argv[i + 1]) args.restorePath = path.resolve(argv[++i]);
    else if (token === "--help" || token === "-h") args.help = true;
    else throw new Error(`Unknown or incomplete argument: ${token}`);
  }
  return args;
}

async function callTelegram(token, method, body, isFormData = false) {
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const response = await fetch(url, {
    method: "POST",
    headers: isFormData ? undefined : { "Content-Type": "application/json" },
    body: isFormData ? body : JSON.stringify(body ?? {}),
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(`Telegram ${method} failed: ${data.description || response.statusText}`);
  }
  return data.result;
}

async function snapshotCurrentBot(token) {
  const [me, webhookInfo, currentName, currentDesc, currentShortDesc, currentCommands, currentMenuButton] =
    await Promise.all([
      callTelegram(token, "getMe"),
      callTelegram(token, "getWebhookInfo"),
      callTelegram(token, "getMyName"),
      callTelegram(token, "getMyDescription"),
      callTelegram(token, "getMyShortDescription"),
      callTelegram(token, "getMyCommands"),
      callTelegram(token, "getChatMenuButton"),
    ]);

  return {
    capturedAt: new Date().toISOString(),
    bot: { id: me.id, username: me.username, first_name: me.first_name },
    webhookUrlSet: Boolean(webhookInfo?.url),
    name: currentName?.name ?? "",
    description: currentDesc?.description ?? "",
    shortDescription: currentShortDesc?.short_description ?? "",
    commands: currentCommands ?? [],
    menuButton: currentMenuButton ?? { type: "default" },
  };
}

async function runRestore(token, restorePath) {
  const raw = await readFile(restorePath, "utf8");
  const snapshot = JSON.parse(raw);
  console.log(`Restoring bot settings from ${restorePath} (note: profile photo is not stored in JSON snapshots)...`);
  await callTelegram(token, "setMyName", { name: snapshot.name ?? "" });
  await callTelegram(token, "setMyDescription", { description: snapshot.description ?? "" });
  await callTelegram(token, "setMyShortDescription", { short_description: snapshot.shortDescription ?? "" });
  await callTelegram(token, "setMyCommands", { commands: snapshot.commands ?? [] });
  await callTelegram(token, "setChatMenuButton", { menu_button: snapshot.menuButton ?? { type: "default" } });
  console.log("Restore complete. Webhook configuration was not modified.");
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`Usage: node scripts/upgrade-pandazen-bot.mjs [options]

Options:
  --dry-run                    Validate config and preview payloads (default)
  --apply                      Apply updates to Telegram Bot API using TELEGRAM_BOT_TOKEN
  --mini-app-url <https-url>   Override the Mini App URL in MenuButtonWebApp
  --preserve-existing-commands Append any existing commands not in bot-config.json
  --skip-photo                 Skip updating profile photo via setMyProfilePhoto
  --backup <path>              Save pre-change snapshot JSON to a specific path
  --restore <path>             Restore text/commands/menuButton from a backup JSON
`);
    return;
  }

  const rawConfig = await readFile(args.configPath, "utf8");
  const config = JSON.parse(rawConfig);
  if (args.miniAppUrl) {
    config.menuButton.url = args.miniAppUrl;
  }

  const validationErrors = validateBotConfig(config);
  if (validationErrors.length > 0) {
    throw new Error(`Invalid bot-config.json:\n- ${validationErrors.join("\n- ")}`);
  }

  const photoPath = path.resolve(REPO_ROOT, config.profilePhoto);
  if (!args.skipPhoto) {
    await access(photoPath);
  }

  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();

  if (!args.apply && !args.restorePath) {
    const preview = buildBotApiPayloads(config);
    console.log("Dry run passed validation.");
    console.log(JSON.stringify(preview, null, 2));
    if (!args.skipPhoto) {
      console.log(`Profile photo ready: ${photoPath}`);
    }
    console.log("\nTo apply live, set $env:TELEGRAM_BOT_TOKEN and run with --apply.");
    return;
  }

  if (!token) {
    throw new Error("TELEGRAM_BOT_TOKEN environment variable is required for --apply or --restore.");
  }

  try {
    if (args.restorePath) {
      await runRestore(token, args.restorePath);
      return;
    }

    const snapshot = await snapshotCurrentBot(token);
    const defaultBackup = path.join(
      __dirname,
      `.bot-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
    );
    const backupTarget = args.backupPath || defaultBackup;
    await writeFile(backupTarget, JSON.stringify(snapshot, null, 2), "utf8");

    console.log(`Connected to @${snapshot.bot.username} (id: ${snapshot.bot.id}).`);
    console.log(`Saved pre-upgrade snapshot to ${backupTarget}`);
    console.log(
      snapshot.webhookUrlSet
        ? "Existing webhook detected — preserving webhook untouched."
        : "No webhook detected — preserving current update mode.",
    );

    const payloads = buildBotApiPayloads(config, {
      existingCommands: snapshot.commands,
      preserveExistingCommands: args.preserveExistingCommands,
    });

    await callTelegram(token, "setMyName", payloads.setMyName);
    console.log("Updated bot name.");

    await callTelegram(token, "setMyShortDescription", payloads.setMyShortDescription);
    console.log("Updated short description.");

    await callTelegram(token, "setMyDescription", payloads.setMyDescription);
    console.log("Updated description.");

    await callTelegram(token, "setMyCommands", payloads.setMyCommands);
    console.log(`Updated command menu (${payloads.setMyCommands.commands.length} commands).`);

    await callTelegram(token, "setChatMenuButton", payloads.setChatMenuButton);
    console.log(`Updated Mini App menu button -> ${payloads.setChatMenuButton.menu_button.web_app.url}`);

    if (!args.skipPhoto) {
      const photoBuffer = await readFile(photoPath);
      if (photoBuffer.byteLength > TELEGRAM_LIMITS.profilePhotoMaxBytes) {
        throw new Error(`Profile photo exceeds 5 MB limit (${photoBuffer.byteLength} bytes).`);
      }
      const form = buildProfilePhotoFormData(photoBuffer, path.basename(photoPath));
      await callTelegram(token, "setMyProfilePhoto", form, true);
      console.log("Updated bot profile photo.");
    }

    console.log("\nAll Telegram Bot API updates applied successfully.");
  } catch (err) {
    console.error(redactToken(err instanceof Error ? err.message : String(err), token));
    process.exitCode = 1;
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main();
}
