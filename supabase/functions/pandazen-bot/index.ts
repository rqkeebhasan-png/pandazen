import {
  extractUpdateContext,
  formatCommandReply,
  verifyWebhookSecret,
} from "./bot-utils.mjs";

const DEFAULT_MINI_APP_URL = "https://rqkeebhasan-png.github.io/pandazen/";
const DEFAULT_BOT_USERNAME = "PandazenBot";
const STATEFUL_COMMANDS = new Set(["start", "play", "daily", "missions", "invite", "leaderboard"]);
const MAX_BOT_BODY_BYTES = 65_536;
const encoder = new TextEncoder();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function callPandazenRpc(
  supabaseUrl: string,
  serviceRoleKey: string,
  args: Record<string, unknown>,
) {
  const response = await fetch(`${supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/pandazen_action`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
    },
    body: JSON.stringify(args),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    return { data: null, error: body || { message: response.statusText } };
  }
  return { data: body, error: null };
}

async function callTelegram(botToken: string, method: string, body: Record<string, unknown>) {
  const response = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    throw new Error(`Telegram ${method} failed: ${data?.description || response.statusText}`);
  }
  return data.result;
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Use POST for Telegram webhook updates." }, 405);
  }

  const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const webhookSecret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!botToken || !webhookSecret || !supabaseUrl || !serviceRoleKey) {
    console.error("pandazen-bot missing TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, SUPABASE_URL, or SUPABASE_SERVICE_ROLE_KEY.");
    return jsonResponse({ error: "Bot webhook is not configured yet." }, 500);
  }

  const headerSecret = request.headers.get("x-telegram-bot-api-secret-token") || "";
  const authorized = await verifyWebhookSecret(headerSecret, webhookSecret);
  if (!authorized) {
    return jsonResponse({ error: "Unauthorized webhook request." }, 401);
  }

  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_BOT_BODY_BYTES) {
    return jsonResponse({ error: "Payload too large." }, 413);
  }

  let update: Record<string, unknown>;
  try {
    const rawBody = await request.text();
    if (encoder.encode(rawBody).byteLength > MAX_BOT_BODY_BYTES) {
      return jsonResponse({ error: "Payload too large." }, 413);
    }
    update = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ error: "Invalid JSON payload." }, 400);
  }

  const ctx = extractUpdateContext(update);
  if (!ctx) {
    return jsonResponse({ ok: true });
  }

  const miniAppUrl = Deno.env.get("MINI_APP_URL") || DEFAULT_MINI_APP_URL;
  const botUsername = Deno.env.get("TELEGRAM_BOT_USERNAME") || DEFAULT_BOT_USERNAME;

  try {
    const callbackPromise = ctx.kind === "callback" && ctx.callbackQueryId
      ? callTelegram(botToken, "answerCallbackQuery", {
          callback_query_id: ctx.callbackQueryId,
        }).catch((err) => console.error("answerCallbackQuery failed:", err instanceof Error ? err.message : err))
      : null;

    let gameState: Record<string, unknown> | null = null;
    if (STATEFUL_COMMANDS.has(ctx.command)) {
      const includeSocial = ctx.command === "invite" || ctx.command === "leaderboard";
      const { data, error } = await callPandazenRpc(supabaseUrl, serviceRoleKey, {
        p_telegram_id: ctx.user.id,
        p_first_name: typeof ctx.user.first_name === "string" ? ctx.user.first_name : "Panda friend",
        p_username: typeof ctx.user.username === "string" ? ctx.user.username : null,
        p_photo_url: null,
        p_start_param: ctx.startParam,
        p_action: "get_game_state",
        p_payload: { include_social: includeSocial },
      });
      if (error) {
        console.error("pandazen-bot RPC failed:", error);
        if (callbackPromise) await callbackPromise;
        await callTelegram(botToken, "sendMessage", {
          chat_id: ctx.chatId,
          text: "🐼 Sorry, the dojo server is taking a quick nap. Please try again in a moment!",
        });
        return jsonResponse({ ok: true });
      }
      gameState = data as Record<string, unknown>;
    }

    const reply = formatCommandReply(ctx.command, gameState, {
      miniAppUrl,
      botUsername,
      isPrivateChat: ctx.isPrivateChat,
      referralApplied: Boolean(ctx.startParam),
    });

    const sendPromise = callTelegram(botToken, "sendMessage", {
      chat_id: ctx.chatId,
      text: reply.text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: reply.reply_markup,
    });
    if (callbackPromise) await Promise.all([callbackPromise, sendPromise]);
    else await sendPromise;
  } catch (err) {
    console.error("pandazen-bot handler error:", err instanceof Error ? err.message : String(err));
  }

  return jsonResponse({ ok: true });
});
