import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPlayButton,
  buildShareUrl,
  escapeHtml,
  extractUpdateContext,
  formatCommandReply,
  parseBotCommand,
  verifyWebhookSecret,
} from "./bot-utils.mjs";

const SAMPLE_STATE = {
  player: {
    display_name: "Rakib <Zen>",
    level: "Kung Fu Panda",
    bamboo: 14250,
    energy: 840,
    max_energy: 1250,
    tap_power: 4,
    passive_income_per_hour: 125,
    daily_streak: 3,
    daily_reward: { available: true, streak_day: 4, amount: 175 },
    referral_code: "abc123def0",
    referral_link: "https://t.me/PandazenBot?startapp=abc123def0",
  },
  missions: [
    { id: "daily_taps", title: "Wake up the panda", icon: "⚡", task_type: "daily_metric", progress: 25, goal: 25, reward: 50, completed: true, claimed: false },
    { id: "task_chan", title: "Join Channel", icon: "📢", task_type: "link", progress: 0, goal: 1, reward: 250, completed: true, claimed: false },
  ],
  friends: { count: 2, bamboo_earned: 200, list: [] },
  leaderboard: [
    { rank: 1, name: "Mochi", level: "Panda Master", bamboo: 120000, is_you: false },
    { rank: 2, name: "Rakib <Zen>", level: "Kung Fu Panda", bamboo: 14250, is_you: true },
  ],
};

test("parseBotCommand handles plain commands, @bot suffixes, and /start referral codes", () => {
  assert.deepEqual(parseBotCommand("/start ref_99"), {
    isCommand: true,
    command: "start",
    arg: "ref_99",
    startParam: "ref_99",
  });
  assert.deepEqual(parseBotCommand("/leaderboard@PandazenBot"), {
    isCommand: true,
    command: "leaderboard",
    arg: "",
    startParam: null,
  });
  assert.deepEqual(parseBotCommand("/start bad param!"), {
    isCommand: true,
    command: "start",
    arg: "bad param!",
    startParam: null,
  });
  assert.equal(parseBotCommand("hello panda").isCommand, false);
});

test("verifyWebhookSecret accepts matching secret and rejects mismatches", async () => {
  assert.equal(await verifyWebhookSecret("my-secret-123", "my-secret-123"), true);
  assert.equal(await verifyWebhookSecret("my-secret-124", "my-secret-123"), false);
  assert.equal(await verifyWebhookSecret("", "my-secret-123"), false);
  assert.equal(await verifyWebhookSecret("anything", ""), false);
});

test("extractUpdateContext parses message commands and callback queries while ignoring bots", () => {
  const msgCtx = extractUpdateContext({
    message: {
      from: { id: 101, is_bot: false, first_name: "Ada" },
      chat: { id: 101, type: "private" },
      text: "/daily",
    },
  });
  assert.equal(msgCtx.kind, "message");
  assert.equal(msgCtx.command, "daily");
  assert.equal(msgCtx.isPrivateChat, true);

  const cbCtx = extractUpdateContext({
    callback_query: {
      id: "cq_1",
      from: { id: 101, is_bot: false, first_name: "Ada" },
      data: "cmd:missions",
      message: { chat: { id: -10099, type: "supergroup" } },
    },
  });
  assert.equal(cbCtx.kind, "callback");
  assert.equal(cbCtx.command, "missions");
  assert.equal(cbCtx.isPrivateChat, false);

  assert.equal(
    extractUpdateContext({
      message: {
        from: { id: 999, is_bot: true, first_name: "Bot" },
        chat: { id: 101, type: "private" },
        text: "/start",
      },
    }),
    null,
  );

  // Non-command group chatter should be ignored.
  assert.equal(
    extractUpdateContext({
      message: {
        from: { id: 101, is_bot: false, first_name: "Ada" },
        chat: { id: -10099, type: "group" },
        text: "nice game",
      },
    }),
    null,
  );
});

test("buildPlayButton uses web_app only in private chats and url fallback in groups", () => {
  assert.deepEqual(
    buildPlayButton("Play", { miniAppUrl: "https://example.com/", isPrivateChat: true }),
    { text: "Play", web_app: { url: "https://example.com/" } },
  );
  assert.deepEqual(
    buildPlayButton("Play", { miniAppUrl: "https://example.com/", botUsername: "PandazenBot", isPrivateChat: false }),
    { text: "Play", url: "https://t.me/PandazenBot?startapp" },
  );
});

test("formatCommandReply escapes HTML and formats all 7 commands", () => {
  assert.equal(escapeHtml("<script>"), "&lt;script&gt;");

  const startReply = formatCommandReply("start", SAMPLE_STATE, { referralApplied: true });
  assert.ok(startReply.text.includes("Rakib &lt;Zen&gt;"));
  assert.ok(startReply.text.includes("14,250"));
  assert.ok(startReply.text.includes("Referral bonus activated"));
  assert.equal(startReply.reply_markup.inline_keyboard.length, 3);

  const dailyReply = formatCommandReply("daily", SAMPLE_STATE);
  assert.ok(dailyReply.text.includes("+175 Bamboo"));

  const missionsReply = formatCommandReply("missions", SAMPLE_STATE);
  assert.ok(missionsReply.text.includes("Wake up the panda"));
  assert.ok(missionsReply.text.includes("Ready to claim"));

  const inviteReply = formatCommandReply("invite", SAMPLE_STATE);
  assert.ok(inviteReply.text.includes("<code>https://t.me/PandazenBot?startapp=abc123def0</code>"));
  assert.ok(inviteReply.reply_markup.inline_keyboard[0][0].url.startsWith("https://t.me/share/url?"));

  const lbReply = formatCommandReply("leaderboard", SAMPLE_STATE);
  assert.ok(lbReply.text.includes("🥇 <b>Mochi</b>"));
  assert.ok(lbReply.text.includes("(You)"));

  const helpReply = formatCommandReply("help", SAMPLE_STATE);
  assert.ok(helpReply.text.includes("/leaderboard"));
  assert.ok(helpReply.text.includes("20 Ranks:"));

  const sageReply = formatCommandReply("play", {
    player: { ...SAMPLE_STATE.player, level: "Astral Sensei" },
  });
  assert.ok(sageReply.text.includes("🔮 Astral Sensei"));

  const playReply = formatCommandReply("play", SAMPLE_STATE);
  assert.ok(playReply.text.includes("840 / 1,250"));
});

test("buildShareUrl encodes referral link and text cleanly", () => {
  const url = buildShareUrl("https://t.me/PandazenBot?startapp=abc", "Rakib");
  assert.ok(url.includes("url=https%3A%2F%2Ft.me%2FPandazenBot%3Fstartapp%3Dabc"));
  assert.ok(url.includes("Rakib%20invited%20you%20to%20Pandazen"));
});
