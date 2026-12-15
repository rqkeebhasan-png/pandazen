import {
  AdminError,
  createMemoryLoginLimiter,
  extractClientIp,
  hashClientIp,
  issueAdminToken,
  mapAdminRpcError,
  parseAdminRequest,
  resolveCorsHeaders,
  verifyAdminSecret,
  verifyAdminToken,
} from "./admin-utils.mjs";

const checkMemoryLoginLimit = createMemoryLoginLimiter();

function jsonResponse(
  body: unknown,
  status = 200,
  corsHeaders: Record<string, string>,
  extraHeaders: Record<string, string> | null = null,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      ...(extraHeaders || {}),
      "Content-Type": "application/json",
    },
  });
}

async function callAdminRpc(
  supabaseUrl: string,
  serviceRoleKey: string,
  rpcName: string,
  args: Record<string, unknown>,
) {
  const response = await fetch(`${supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/${rpcName}`, {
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
    return { data: null, error: body || { message: response.statusText }, status: response.status };
  }
  return { data: body, error: null, status: response.status };
}

async function evaluateLoginGuard(
  supabaseUrl: string,
  serviceRoleKey: string,
  ipHash: string,
  outcome: "check" | "fail" | "success",
) {
  const mem = checkMemoryLoginLimit(ipHash, outcome);
  if (!mem.allowed) {
    return mem;
  }
  const { data, error, status } = await callAdminRpc(supabaseUrl, serviceRoleKey, "pandazen_admin_login_guard", {
    p_ip_hash: ipHash,
    p_outcome: outcome,
  });
  if (error) {
    // Allow graceful transition if the Edge Function deploys ahead of the SQL migration.
    if (status === 404 || error?.code === "PGRST202") {
      return mem;
    }
    console.error("Login rate-limit RPC error:", error);
    return mem;
  }
  if (data && typeof data === "object" && data.allowed === false) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Number(data.retry_after_seconds) || 60),
    };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

Deno.serve(async (request: Request) => {
  const allowedOriginsEnv = Deno.env.get("ALLOWED_ORIGINS") || "";
  const { originAllowed, headers: corsHeaders } = resolveCorsHeaders(request, allowedOriginsEnv);

  if (request.method === "OPTIONS") {
    return new Response("ok", { status: originAllowed ? 200 : 403, headers: corsHeaders });
  }
  if (!originAllowed) {
    return jsonResponse({ error: "Origin not permitted." }, 403, corsHeaders);
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Use POST for Pandazen admin actions." }, 405, corsHeaders);
  }

  try {
    const adminSecret = Deno.env.get("ADMIN_SECRET");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!adminSecret || !supabaseUrl || !serviceRoleKey) {
      console.error("Pandazen admin function missing ADMIN_SECRET, SUPABASE_URL, or SUPABASE_SERVICE_ROLE_KEY.");
      return jsonResponse({ error: "Admin secret is not configured on the server yet." }, 500, corsHeaders);
    }

    const { action, secret, token, payload } = await parseAdminRequest(request);

    if (action === "login") {
      const ipHash = await hashClientIp(extractClientIp(request), adminSecret);
      const preCheck = await evaluateLoginGuard(supabaseUrl, serviceRoleKey, ipHash, "check");
      if (!preCheck.allowed) {
        return jsonResponse(
          { error: `Too many failed login attempts. Try again in ${preCheck.retryAfterSeconds}s.` },
          429,
          corsHeaders,
          { "Retry-After": String(preCheck.retryAfterSeconds) },
        );
      }

      const ok = await verifyAdminSecret(secret, adminSecret);
      if (!ok) {
        const postFail = await evaluateLoginGuard(supabaseUrl, serviceRoleKey, ipHash, "fail");
        if (!postFail.allowed) {
          return jsonResponse(
            { error: `Too many failed login attempts. Try again in ${postFail.retryAfterSeconds}s.` },
            429,
            corsHeaders,
            { "Retry-After": String(postFail.retryAfterSeconds) },
          );
        }
        return jsonResponse({ error: "Invalid admin password." }, 401, corsHeaders);
      }

      await evaluateLoginGuard(supabaseUrl, serviceRoleKey, ipHash, "success");
      const session = await issueAdminToken(adminSecret);
      return jsonResponse(session, 200, corsHeaders);
    }

    await verifyAdminToken(token, adminSecret);

    const { data, error } = await callAdminRpc(supabaseUrl, serviceRoleKey, "pandazen_admin_action", {
      p_action: action,
      p_payload: payload,
    });

    if (error) {
      const mapped = mapAdminRpcError(error);
      console.error("Pandazen admin RPC failed:", error);
      return jsonResponse({ error: mapped.message }, mapped.status, corsHeaders);
    }
    return jsonResponse(data, 200, corsHeaders);
  } catch (error) {
    if (error instanceof AdminError) {
      return jsonResponse({ error: error.message }, error.status, corsHeaders, error.extraHeaders);
    }
    console.error("Pandazen admin request failed:", error);
    return jsonResponse({ error: "The admin server could not complete that request." }, 500, corsHeaders);
  }
});
