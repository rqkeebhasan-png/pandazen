import { RequestError } from "./telegram-init-data.mjs";

const encoder = new TextEncoder();

export const MAX_ACTION_BODY_BYTES = 32_768;
export const DEFAULT_ALLOWED_ORIGINS = ["https://rqkeebhasan-png.github.io"];

const ALLOWED_ACTIONS = new Set([
  "get_game_state",
  "tap_bamboo",
  "upgrade_game",
  "claim_mission",
  "claim_daily_reward",
]);

const GENERIC_SERVER_ERROR = "The game server could not complete that request.";

export function parseAllowedOrigins(rawEnv = "") {
  const origins = new Set(DEFAULT_ALLOWED_ORIGINS);
  if (typeof rawEnv === "string" && rawEnv.trim()) {
    for (const part of rawEnv.split(",")) {
      const normalized = part.trim().replace(/\/+$/, "");
      if (normalized) origins.add(normalized);
    }
  }
  return origins;
}

export function resolveCorsHeaders(request, allowedOriginsEnv = "") {
  const allowed = parseAllowedOrigins(allowedOriginsEnv);
  const rawOrigin = request.headers?.get("origin")?.trim() || "";
  const origin = rawOrigin.replace(/\/+$/, "");
  const originAllowed = !origin || allowed.has(origin);
  const allowOriginValue = origin && originAllowed
    ? origin
    : DEFAULT_ALLOWED_ORIGINS[0];

  return {
    originAllowed,
    headers: {
      "Access-Control-Allow-Origin": allowOriginValue,
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    },
  };
}

/** Parse and validate an incoming Edge Function action request body. */
export async function parseActionRequest(request) {
  const contentLength = Number(request.headers?.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_ACTION_BODY_BYTES) {
    throw new RequestError("Request body is too large.", 413);
  }

  let rawText;
  try {
    rawText = await request.text();
  } catch {
    throw new RequestError("Could not read request body.", 400);
  }
  if (encoder.encode(rawText).byteLength > MAX_ACTION_BODY_BYTES) {
    throw new RequestError("Request body is too large.", 413);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    throw new RequestError("Invalid JSON request body.", 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new RequestError("A JSON object request body is required.", 400);
  }

  const { action, init_data: initData, payload: rawPayload } = body;
  if (typeof action !== "string" || !ALLOWED_ACTIONS.has(action)) {
    throw new RequestError("A valid game action is required.", 400);
  }

  if (rawPayload !== undefined && rawPayload !== null && (typeof rawPayload !== "object" || Array.isArray(rawPayload))) {
    throw new RequestError("Action payload must be a JSON object.", 400);
  }

  const payload = rawPayload ?? {};
  if (payload.include_social !== undefined && payload.include_social !== null && typeof payload.include_social !== "boolean") {
    throw new RequestError("include_social must be a boolean.", 400);
  }
  if (action === "tap_bamboo" && payload.tap_count !== undefined && payload.tap_count !== null) {
    if (!Number.isInteger(payload.tap_count) || payload.tap_count < 1 || payload.tap_count > 50) {
      throw new RequestError("Tap count must be a whole number between 1 and 50.", 400);
    }
  }

  return { action, initData, payload };
}

/** Map a Supabase RPC error to a safe HTTP status and client message. */
export function mapRpcError(error) {
  if (error?.code === "22023" && typeof error.message === "string" && error.message.trim()) {
    return { status: 400, message: error.message };
  }
  return { status: 500, message: GENERIC_SERVER_ERROR };
}
