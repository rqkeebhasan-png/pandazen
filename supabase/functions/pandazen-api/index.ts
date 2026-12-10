import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const encoder = new TextEncoder();
const maxAuthAgeSeconds = 24 * 60 * 60;

class RequestError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

async function hmac(keyBytes: Uint8Array, value: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

async function verifyTelegramInitData(initData: string, botToken: string) {
  if (!initData || initData.length > 16_384) {
    throw new RequestError("Open Pandazen from Telegram to connect your player account.");
  }

  const params = new URLSearchParams(initData);
  const suppliedHash = params.get("hash");
  if (!suppliedHash || !/^[a-f0-9]{64}$/i.test(suppliedHash)) {
    throw new RequestError("Telegram could not verify this Mini App session.");
  }

  params.delete("hash");
  params.delete("signature");
  const dataCheckString = [...params.entries()]
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = await hmac(encoder.encode("WebAppData"), botToken);
  const expectedHash = toHex(await hmac(secretKey, dataCheckString));
  if (!constantTimeEqual(expectedHash, suppliedHash.toLowerCase())) {
    throw new RequestError("Telegram could not verify this Mini App session.");
  }

  const authDate = Number(params.get("auth_date"));
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(authDate) || authDate > nowSeconds + 30 || nowSeconds - authDate > maxAuthAgeSeconds) {
    throw new RequestError("This Telegram session has expired. Close and reopen Pandazen.");
  }

  const userJson = params.get("user");
  if (!userJson) throw new RequestError("Telegram did not provide a player account.");
  let user: Record<string, unknown>;
  try {
    user = JSON.parse(userJson);
  } catch {
    throw new RequestError("Telegram returned invalid player information.");
  }

  if (typeof user.id !== "number" || !Number.isSafeInteger(user.id) || user.id <= 0) {
    throw new RequestError("Telegram returned an invalid player account.");
  }
  return {
    user: {
      id: user.id,
      first_name: typeof user.first_name === "string" ? user.first_name : undefined,
      username: typeof user.username === "string" ? user.username : undefined,
      photo_url: typeof user.photo_url === "string" ? user.photo_url : undefined,
    },
    startParam: params.get("start_param"),
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Use POST for Pandazen game actions." }, 405);
  }

  try {
    const body = await request.json();
    const action = body?.action;
    if (typeof action !== "string") throw new RequestError("A game action is required.");

    const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!botToken || !supabaseUrl || !serviceRoleKey) {
      console.error("Pandazen Edge Function is missing required Supabase or Telegram secrets.");
      return jsonResponse({ error: "Pandazen’s secure backend is not configured yet." }, 500);
    }

    const { user, startParam: rawStartParam } = await verifyTelegramInitData(body.init_data, botToken);
    const startParam = rawStartParam && /^[a-zA-Z0-9_-]{1,128}$/.test(rawStartParam)
      ? rawStartParam
      : null;
    const payload = body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
      ? body.payload
      : {};

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.rpc("pandazen_action", {
      p_telegram_id: user.id,
      p_first_name: typeof user.first_name === "string" ? user.first_name : "Panda friend",
      p_username: typeof user.username === "string" ? user.username : null,
      p_photo_url: typeof user.photo_url === "string" ? user.photo_url : null,
      p_start_param: startParam,
      p_action: action,
      p_payload: payload,
    });

    if (error) {
      console.error("Pandazen database action failed:", error.message);
      return jsonResponse({ error: error.message }, 400);
    }
    return jsonResponse(data);
  } catch (error) {
    if (error instanceof RequestError) {
      return jsonResponse({ error: error.message }, error.status);
    }
    console.error("Pandazen request failed:", error);
    return jsonResponse({ error: "The game server could not complete that request." }, 500);
  }
});
