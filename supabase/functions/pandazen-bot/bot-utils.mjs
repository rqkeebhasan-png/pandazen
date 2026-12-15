const encoder = new TextEncoder();

const DEFAULT_MINI_APP_URL = "https://rqkeebhasan-png.github.io/pandazen/";
const DEFAULT_BOT_USERNAME = "PandazenBot";

const RANK_ICONS = {
  "Baby Panda": "🌱",
  "Dewdrop Cub": "💧",
  "Sprout Seeker": "🌿",
  "Grove Explorer": "🧭",
  "Bamboo Eater": "🎋",
  "Jade Nibbler": "💚",
  "Dojo Initiate": "🏮",
  "Bamboo Acolyte": "🎐",
  "Kung Fu Panda": "🥋",
  "Iron Paw": "🐾",
  "Shadow Striker": "🌙",
  "Moonlight Monk": "🕯️",
  "Zen Guardian": "🛡️",
  "Panda Master": "✨",
  "Astral Sensei": "🔮",
  "Grand Sensei": "⚡",
  "Lotus Sovereign": "🪷",
  "Celestial Sage": "☄️",
  "Imperial Panda": "🏆",
  "Panda King": "👑",
};

export const KNOWN_BOT_COMMANDS = new Set([
  "start",
  "play",
  "daily",
  "missions",
  "invite",
  "leaderboard",
  "help",
]);

/** Escape text for Telegram HTML parse_mode. */
export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Format whole numbers with US grouping separators. */
export function formatNumber(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "0";
  return Math.floor(num).toLocaleString("en-US");
}

/** Constant-time verification for Telegram's X-Telegram-Bot-Api-Secret-Token header. */
export async function verifyWebhookSecret(candidate, expectedSecret) {
  if (typeof candidate !== "string" || typeof expectedSecret !== "string" || !expectedSecret) {
    return false;
  }
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(`pandazen-webhook:${expectedSecret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const [sigA, sigB] = await Promise.all([
    crypto.subtle.sign("HMAC", key, encoder.encode(candidate)),
    crypto.subtle.sign("HMAC", key, encoder.encode(expectedSecret)),
  ]);
  const a = new Uint8Array(sigA);
  const b = new Uint8Array(sigB);
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Parse a Telegram text message into a normalized bot command and optional argument. */
export function parseBotCommand(text) {
  const trimmed = typeof text === "string" ? text.trim() : "";
  if (!trimmed.startsWith("/")) {
    return { isCommand: false, command: "", arg: "", startParam: null };
  }

  const match = trimmed.match(/^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]+))?$/);
  if (!match) {
    return { isCommand: false, command: "", arg: "", startParam: null };
  }

  const command = match[1].toLowerCase();
  const arg = (match[2] ?? "").trim();
  const startParam = command === "start" && /^[a-zA-Z0-9_-]{1,128}$/.test(arg) ? arg : null;

  return { isCommand: true, command, arg, startParam };
}

/** Extract normalized user, chat, and command info from a Telegram update. */
export function extractUpdateContext(update) {
  if (!update || typeof update !== "object") return null;

  if (update.callback_query && typeof update.callback_query === "object") {
    const cq = update.callback_query;
    const from = cq.from;
    const chat = cq.message?.chat;
    if (!from?.id || from.is_bot || !chat?.id) return null;

    const data = typeof cq.data === "string" ? cq.data.trim() : "";
    const cmd = data.startsWith("cmd:") ? data.slice(4).toLowerCase() : "";
    if (!KNOWN_BOT_COMMANDS.has(cmd)) return null;

    return {
      kind: "callback",
      callbackQueryId: String(cq.id || ""),
      chatId: chat.id,
      isPrivateChat: chat.type === "private",
      user: from,
      command: cmd,
      startParam: null,
    };
  }

  const msg = update.message;
  if (!msg || typeof msg !== "object") return null;
  const from = msg.from;
  const chat = msg.chat;
  if (!from?.id || from.is_bot || !chat?.id || typeof msg.text !== "string") {
    return null;
  }

  const parsed = parseBotCommand(msg.text);
  const isPrivateChat = chat.type === "private";

  if (!parsed.isCommand) {
    if (!isPrivateChat) return null;
    return {
      kind: "message",
      callbackQueryId: null,
      chatId: chat.id,
      isPrivateChat,
      user: from,
      command: "unknown",
      startParam: null,
    };
  }

  return {
    kind: "message",
    callbackQueryId: null,
    chatId: chat.id,
    isPrivateChat,
    user: from,
    command: KNOWN_BOT_COMMANDS.has(parsed.command) ? parsed.command : "unknown",
    startParam: parsed.startParam,
  };
}

/** Build a Telegram inline button that opens the Mini App safely in private or group chats. */
export function buildPlayButton(label, options = {}) {
  const miniAppUrl = options.miniAppUrl || DEFAULT_MINI_APP_URL;
  const botUsername = options.botUsername || DEFAULT_BOT_USERNAME;
  const isPrivateChat = options.isPrivateChat !== false;

  if (isPrivateChat) {
    return { text: label, web_app: { url: miniAppUrl } };
  }
  return { text: label, url: `https://t.me/${botUsername}?startapp` };
}

/** Build a Telegram native share URL for a player's referral link. */
export function buildShareUrl(referralLink, displayName) {
  const who = displayName ? `${displayName} invited you to` : "Join";
  const text = `${who} Pandazen 🐼🌙 Tap Bamboo, upgrade your moonlit dojo & get +100 starter Bamboo!`;
  return `https://t.me/share/url?url=${encodeURIComponent(referralLink)}&text=${encodeURIComponent(text)}`;
}

/** Format a rich HTML reply and inline keyboard for each Pandazen bot command. */
export function formatCommandReply(command, gameState, options = {}) {
  const miniAppUrl = options.miniAppUrl || DEFAULT_MINI_APP_URL;
  const botUsername = options.botUsername || DEFAULT_BOT_USERNAME;
  const isPrivateChat = options.isPrivateChat !== false;
  const btnOpts = { miniAppUrl, botUsername, isPrivateChat };

  const player = gameState?.player || {};
  const name = escapeHtml(player.display_name || "Panda friend");
  const level = player.level || "Baby Panda";
  const rankIcon = RANK_ICONS[level] || "🐼";
  const bamboo = formatNumber(player.bamboo);
  const energy = formatNumber(player.energy);
  const maxEnergy = formatNumber(player.max_energy || 1000);
  const tapPower = formatNumber(player.tap_power || 1);
  const passiveHr = formatNumber(player.passive_income_per_hour || 0);
  const streak = formatNumber(player.daily_streak || 0);
  const dailyReward = player.daily_reward || {};
  const referralLink = player.referral_link || `https://t.me/${botUsername}`;

  if (command === "start") {
    const dailyLine = dailyReward.available
      ? `🎁 <b>Daily gift ready:</b> +${formatNumber(dailyReward.amount || 100)} Bamboo (Day ${formatNumber(dailyReward.streak_day || 1)})`
      : `✅ <b>Daily streak:</b> ${streak} day${Number(player.daily_streak) === 1 ? "" : "s"}`;

    const refNote = options.referralApplied
      ? `\n✨ <b>Referral bonus activated!</b> (+100 Bamboo if this is your first dojo visit)\n`
      : "";

    const text = [
      `🌙 <b>Welcome to Pandazen, ${name}!</b>`,
      `${refNote}`,
      `${rankIcon} <b>Rank:</b> ${escapeHtml(level)}`,
      `🪙 <b>Bamboo:</b> ${bamboo}`,
      `⚡ <b>Energy:</b> ${energy} / ${maxEnergy} (+${tapPower}/tap)`,
      `🍃 <b>Passive:</b> +${passiveHr}/hr (up to 3h offline)`,
      dailyLine,
      ``,
      `Tap <b>Play Pandazen</b> below to enter your moonlit dojo.`,
    ]
      .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
      .join("\n");

    return {
      text,
      reply_markup: {
        inline_keyboard: [
          [buildPlayButton("🐼 Play Pandazen", btnOpts)],
          [
            { text: "🎁 Daily", callback_data: "cmd:daily" },
            { text: "🎯 Missions", callback_data: "cmd:missions" },
          ],
          [
            { text: "🏆 Leaderboard", callback_data: "cmd:leaderboard" },
            { text: "👥 Invite Friends", callback_data: "cmd:invite" },
          ],
        ],
      },
    };
  }

  if (command === "play") {
    const text = [
      `🐼 <b>Your Moonlit Dojo Awaits, ${name}</b>`,
      ``,
      `🪙 <b>Bamboo:</b> ${bamboo} · ${rankIcon} ${escapeHtml(level)}`,
      `⚡ <b>Energy:</b> ${energy} / ${maxEnergy}`,
      ``,
      `Tap below to launch the Mini App right away.`,
    ].join("\n");

    return {
      text,
      reply_markup: {
        inline_keyboard: [[buildPlayButton("🐼 Open Pandazen Dojo", btnOpts)]],
      },
    };
  }

  if (command === "daily") {
    const giftStatus = dailyReward.available
      ? `🎁 <b>Today’s gift is ready!</b>\nClaim <b>+${formatNumber(dailyReward.amount || 100)} Bamboo</b> for Day ${formatNumber(dailyReward.streak_day || 1)}.`
      : `✅ <b>Today’s gift already collected!</b>\nCome back tomorrow to keep your streak growing.`;

    const text = [
      `📅 <b>Daily Bamboo Streak</b>`,
      ``,
      `🔥 <b>Current streak:</b> ${streak} day${Number(player.daily_streak) === 1 ? "" : "s"}`,
      giftStatus,
      ``,
      `<i>Daily rewards scale from +100 up to +250 Bamboo on Day 7+.</i>`,
    ].join("\n");

    return {
      text,
      reply_markup: {
        inline_keyboard: [
          [buildPlayButton(dailyReward.available ? "🎁 Claim Daily Gift" : "🐼 Open Pandazen", btnOpts)],
        ],
      },
    };
  }

  if (command === "missions") {
    const missions = Array.isArray(gameState?.missions) ? gameState.missions : [];
    const shown = missions.slice(0, 12);
    const lines = shown.map((m) => {
      const icon = escapeHtml(m.icon || "✦");
      const title = escapeHtml(m.title || "Mission");
      const reward = formatNumber(m.reward || 0);
      if (m.claimed) {
        return `✅ ${icon} <b>${title}</b> — Claimed (+${reward} 🪙)`;
      }
      if (m.task_type === "link") {
        return `🔗 ${icon} <b>${title}</b> — +${reward} 🪙`;
      }
      if (m.completed) {
        return `🎁 ${icon} <b>${title}</b> — Ready to claim! (+${reward} 🪙)`;
      }
      return `⏳ ${icon} <b>${title}</b> (${formatNumber(m.progress || 0)}/${formatNumber(m.goal || 1)}) — +${reward} 🪙`;
    });

    const extraCount = missions.length - shown.length;
    const text = [
      `🎯 <b>Active Dojo Missions</b>`,
      ``,
      lines.length ? lines.join("\n") : `No active missions right now — check back soon!`,
      extraCount > 0 ? `\n<i>…and ${extraCount} more inside the Mini App.</i>` : "",
    ]
      .filter(Boolean)
      .join("\n");

    return {
      text,
      reply_markup: {
        inline_keyboard: [[buildPlayButton("🎯 Open Missions in App", btnOpts)]],
      },
    };
  }

  if (command === "invite") {
    const friends = gameState?.friends || {};
    const friendCount = formatNumber(friends.count || 0);
    const bambooEarned = formatNumber(friends.bamboo_earned || 0);

    const text = [
      `👥 <b>Invite Friends to Pandazen</b>`,
      ``,
      `You and every friend who joins through your link both get <b>+100 Bamboo</b>!`,
      ``,
      `🎋 <b>Friends joined:</b> ${friendCount}`,
      `🪙 <b>Referral Bamboo earned:</b> ${bambooEarned}`,
      ``,
      `🔗 <b>Your personal invite link</b> (tap to copy):`,
      `<code>${escapeHtml(referralLink)}</code>`,
    ].join("\n");

    return {
      text,
      reply_markup: {
        inline_keyboard: [
          [{ text: "📤 Share Invite Link", url: buildShareUrl(referralLink, player.display_name) }],
          [buildPlayButton("🐼 Open Pandazen", btnOpts)],
        ],
      },
    };
  }

  if (command === "leaderboard") {
    const board = Array.isArray(gameState?.leaderboard) ? gameState.leaderboard : [];
    const medals = { 1: "🥇", 2: "🥈", 3: "🥉" };
    const rows = board.map((entry) => {
      const rank = Number(entry.rank) || 0;
      const prefix = medals[rank] || `${rank}.`;
      const youTag = entry.is_you ? " <b>(You)</b>" : "";
      return `${prefix} <b>${escapeHtml(entry.name || "Panda friend")}</b>${youTag} — ${formatNumber(entry.bamboo)} 🪙 <i>(${escapeHtml(entry.level || "Baby Panda")})</i>`;
    });

    const text = [
      `🏆 <b>Pandazen Top 10 Leaderboard</b>`,
      ``,
      rows.length ? rows.join("\n") : `No ranked players yet — be the first Panda King!`,
    ].join("\n");

    return {
      text,
      reply_markup: {
        inline_keyboard: [[buildPlayButton("🏆 View Full Leaderboard", btnOpts)]],
      },
    };
  }

  if (command === "help") {
    const text = [
      `📖 <b>How Pandazen Works</b>`,
      ``,
      `• <b>Tap &amp; Energy:</b> Tap the moonlit panda to harvest Bamboo. Energy regenerates automatically.`,
      `• <b>Passive Groove:</b> Earn Bamboo while offline (capped at 3 hours between visits).`,
      `• <b>4 Dojo Upgrades:</b> Gentle Paw (+tap), Room to Roam (+max energy), Zen Recharge (+regen), Bamboo Breeze (+passive/hr).`,
      `• <b>20 Ranks:</b> 🌱 Baby Panda → 🎋 Bamboo Eater → 🥋 Kung Fu Panda → ✨ Panda Master → 👑 Panda King.`,
      ``,
      `<b>Commands:</b>`,
      `/start — Welcome &amp; live dojo stats`,
      `/play — Launch the Mini App`,
      `/daily — Check your daily streak gift`,
      `/missions — View active missions &amp; rewards`,
      `/invite — Get your +100 Bamboo invite link`,
      `/leaderboard — See the top 10 Panda Kings`,
      `/help — Show this guide`,
    ].join("\n");

    return {
      text,
      reply_markup: {
        inline_keyboard: [[buildPlayButton("🐼 Play Pandazen", btnOpts)]],
      },
    };
  }

  const text = [
    `🐼 <b>I didn’t catch that command.</b>`,
    ``,
    `Try one of these:`,
    `/play · /daily · /missions · /invite · /leaderboard · /help`,
  ].join("\n");

  return {
    text,
    reply_markup: {
      inline_keyboard: [[buildPlayButton("🐼 Open Pandazen", btnOpts)]],
    },
  };
}
