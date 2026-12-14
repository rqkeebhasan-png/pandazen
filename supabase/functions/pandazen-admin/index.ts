import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  AdminError,
  issueAdminToken,
  mapAdminRpcError,
  parseAdminRequest,
  verifyAdminSecret,
  verifyAdminToken,
} from "./admin-utils.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-admin-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

let cachedUrl = "";
let cachedKey = "";
let cachedClient: ReturnType<typeof createClient> | null = null;

function getSupabaseClient(supabaseUrl: string, serviceRoleKey: string) {
  if (!cachedClient || cachedUrl !== supabaseUrl || cachedKey !== serviceRoleKey) {
    cachedClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    cachedUrl = supabaseUrl;
    cachedKey = serviceRoleKey;
  }
  return cachedClient;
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
    return jsonResponse({ error: "Use POST for Pandazen admin actions." }, 405);
  }

  try {
    const adminSecret = Deno.env.get("ADMIN_SECRET");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!adminSecret || !supabaseUrl || !serviceRoleKey) {
      console.error("Pandazen admin function missing ADMIN_SECRET, SUPABASE_URL, or SUPABASE_SERVICE_ROLE_KEY.");
      return jsonResponse({ error: "Admin secret is not configured on the server yet." }, 500);
    }

    const { action, secret, token, payload } = await parseAdminRequest(request);

    if (action === "login") {
      const ok = await verifyAdminSecret(secret, adminSecret);
      if (!ok) {
        return jsonResponse({ error: "Invalid admin password." }, 401);
      }
      const session = await issueAdminToken(adminSecret);
      return jsonResponse(session);
    }

    await verifyAdminToken(token, adminSecret);

    const supabase = getSupabaseClient(supabaseUrl, serviceRoleKey);
    const { data, error } = await supabase.rpc("pandazen_admin_action", {
      p_action: action,
      p_payload: payload,
    });

    if (error) {
      const mapped = mapAdminRpcError(error);
      console.error("Pandazen admin RPC failed:", error);
      return jsonResponse({ error: mapped.message }, mapped.status);
    }
    return jsonResponse(data);
  } catch (error) {
    if (error instanceof AdminError) {
      return jsonResponse({ error: error.message }, error.status);
    }
    console.error("Pandazen admin request failed:", error);
    return jsonResponse({ error: "The admin server could not complete that request." }, 500);
  }
});
