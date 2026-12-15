const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const MAX_ADMIN_BODY_BYTES = 16_384;
export const DEFAULT_ALLOWED_ORIGINS = ["https://rqkeebhasan-png.github.io"];
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export const ALLOWED_ADMIN_ACTIONS = new Set([
  "login",
  "get_dashboard",
  "create_task",
  "toggle_task",
  "delete_task",
]);

export class AdminError extends Error {
  constructor(message, status = 400, extraHeaders = null) {
    super(message);
    this.name = "AdminError";
    this.status = status;
    this.extraHeaders = extraHeaders;
  }
}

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
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-admin-token",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    },
  };
}

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function importHmacKey(secret, usage = ["sign", "verify"], domain = "pandazen-admin") {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(`${domain}:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usage,
  );
}

/** Constant-time equality check over HMAC digests so secret length cannot leak. */
export async function verifyAdminSecret(candidate, expectedSecret) {
  if (typeof candidate !== "string" || typeof expectedSecret !== "string" || !expectedSecret) {
    return false;
  }
  const key = await importHmacKey(expectedSecret, ["sign"], "pandazen-admin-secret");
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

/** Issue a signed, short-lived admin session token (default 4h). */
export async function issueAdminToken(secret, ttlMs = 4 * 3600 * 1000, nowMs = Date.now()) {
  const exp = nowMs + ttlMs;
  const payloadObj = { exp, v: 2, jti: crypto.randomUUID() };
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payloadObj)));
  const key = await importHmacKey(secret, ["sign"], "pandazen-admin-session-v2");
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(payloadB64)));
  return {
    token: `${payloadB64}.${toBase64Url(sig)}`,
    expires_at: new Date(exp).toISOString(),
  };
}

/** Verify a signed admin session token and check expiration. */
export async function verifyAdminToken(token, secret, nowMs = Date.now()) {
  if (typeof token !== "string" || !token.includes(".")) {
    throw new AdminError("Admin authentication is required.", 401);
  }
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new AdminError("Invalid admin session token.", 401);
  }
  const [payloadB64, sigB64] = parts;
  let sigBytes;
  try {
    sigBytes = fromBase64Url(sigB64);
  } catch {
    throw new AdminError("Invalid admin session token.", 401);
  }
  const key = await importHmacKey(secret, ["verify"], "pandazen-admin-session-v2");
  const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(payloadB64));
  if (!valid) {
    throw new AdminError("Invalid or expired admin session.", 401);
  }
  let payload;
  try {
    payload = JSON.parse(decoder.decode(fromBase64Url(payloadB64)));
  } catch {
    throw new AdminError("Invalid admin session payload.", 401);
  }
  if (
    !payload
    || payload.v !== 2
    || typeof payload.jti !== "string"
    || typeof payload.exp !== "number"
    || payload.exp <= nowMs
  ) {
    throw new AdminError("Admin session has expired. Please sign in again.", 401);
  }
  return payload;
}

export function extractClientIp(request) {
  const cfIp = request.headers?.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const xff = request.headers?.get("x-forwarded-for")?.trim();
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers?.get("x-real-ip")?.trim();
  return realIp || "unknown";
}

export async function hashClientIp(ip, salt = "") {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(`${salt}:${ip}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** In-isolate login rate-limit cache (backs up persistent DB guard). */
export function createMemoryLoginLimiter() {
  const attempts = new Map();

  return function evaluate(ipHash, outcome = "check", nowMs = Date.now()) {
    if (outcome === "success") {
      attempts.delete(ipHash);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    let entry = attempts.get(ipHash);
    if (entry && nowMs - entry.firstFailedAt >= LOGIN_WINDOW_MS && (!entry.lockedUntil || nowMs >= entry.lockedUntil)) {
      attempts.delete(ipHash);
      entry = null;
    }
    if (entry?.lockedUntil && nowMs < entry.lockedUntil) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((entry.lockedUntil - nowMs) / 1000)),
      };
    }
    if (outcome === "fail") {
      if (!entry) {
        entry = { count: 1, firstFailedAt: nowMs, lockedUntil: 0 };
      } else {
        entry.count += 1;
      }
      if (entry.count >= LOGIN_MAX_FAILURES) {
        entry.lockedUntil = nowMs + LOGIN_WINDOW_MS;
      }
      attempts.set(ipHash, entry);
      if (attempts.size > 1000) {
        const oldestKey = attempts.keys().next().value;
        if (oldestKey) attempts.delete(oldestKey);
      }
      if (entry.lockedUntil && nowMs < entry.lockedUntil) {
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((entry.lockedUntil - nowMs) / 1000)),
        };
      }
    }
    return { allowed: true, retryAfterSeconds: 0 };
  };
}

/** Parse and validate an incoming admin API request. */
export async function parseAdminRequest(request) {
  const contentLength = Number(request.headers?.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_ADMIN_BODY_BYTES) {
    throw new AdminError("Request body is too large.", 413);
  }

  let rawText;
  try {
    rawText = await request.text();
  } catch {
    throw new AdminError("Could not read request body.", 400);
  }
  if (encoder.encode(rawText).byteLength > MAX_ADMIN_BODY_BYTES) {
    throw new AdminError("Request body is too large.", 413);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    throw new AdminError("Invalid JSON request body.", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AdminError("A JSON object request body is required.", 400);
  }
  const { action, secret, payload: rawPayload } = body;
  if (typeof action !== "string" || !ALLOWED_ADMIN_ACTIONS.has(action)) {
    throw new AdminError("A valid admin action is required.", 400);
  }
  if (rawPayload !== undefined && rawPayload !== null && (typeof rawPayload !== "object" || Array.isArray(rawPayload))) {
    throw new AdminError("Action payload must be a JSON object.", 400);
  }
  const headerToken = request.headers?.get("x-admin-token") || "";
  return {
    action,
    secret: typeof secret === "string" ? secret : "",
    token: headerToken.trim(),
    payload: rawPayload ?? {},
  };
}

export function mapAdminRpcError(error) {
  if (error?.code === "22023" && typeof error.message === "string" && error.message.trim()) {
    return { status: 400, message: error.message };
  }
  return { status: 500, message: "The admin server could not complete that request." };
}
