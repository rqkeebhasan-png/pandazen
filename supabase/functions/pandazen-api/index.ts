import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { RequestError, verifyTelegramInitData } from "./telegram-init-data.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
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
