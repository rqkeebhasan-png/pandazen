import { mapRpcError, parseActionRequest } from "./request-utils.mjs";
import { RequestError, verifyTelegramInitData } from "./telegram-init-data.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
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

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Use POST for Pandazen game actions." }, 405);
  }

  try {
    const { action, initData, payload } = await parseActionRequest(request);

    const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!botToken || !supabaseUrl || !serviceRoleKey) {
      console.error("Pandazen Edge Function is missing required Supabase or Telegram secrets.");
      return jsonResponse({ error: "Pandazen’s secure backend is not configured yet." }, 500);
    }

    const { user, startParam: rawStartParam } = await verifyTelegramInitData(initData, botToken);
    const startParam = rawStartParam && /^[a-zA-Z0-9_-]{1,128}$/.test(rawStartParam)
      ? rawStartParam
      : null;

    const { data, error } = await callPandazenRpc(supabaseUrl, serviceRoleKey, {
      p_telegram_id: user.id,
      p_first_name: typeof user.first_name === "string" ? user.first_name : "Panda friend",
      p_username: typeof user.username === "string" ? user.username : null,
      p_photo_url: typeof user.photo_url === "string" ? user.photo_url : null,
      p_start_param: startParam,
      p_action: action,
      p_payload: payload,
    });

    if (error) {
      const mapped = mapRpcError(error);
      console.error("Pandazen database action failed:", error);
      return jsonResponse({ error: mapped.message }, mapped.status);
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
