const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const ALLOWED_ADMIN_ACTIONS = new Set([
  "login",
  "get_dashboard",
  "create_task",
  "toggle_task",
  "delete_task",
]);

export class AdminError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "AdminError";
    this.status = status;
  }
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

async function importHmacKey(secret, usage = ["sign", "verify"]) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(`pandazen-admin:${secret}`),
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
  const key = await importHmacKey(expectedSecret, ["sign"]);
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

/** Issue a signed, short-lived admin session token. */
export async function issueAdminToken(secret, ttlMs = 12 * 3600 * 1000, nowMs = Date.now()) {
  const exp = nowMs + ttlMs;
  const payloadObj = { exp, v: 1 };
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payloadObj)));
  const key = await importHmacKey(secret, ["sign"]);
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
  const key = await importHmacKey(secret, ["verify"]);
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
  if (!payload || typeof payload.exp !== "number" || payload.exp <= nowMs) {
    throw new AdminError("Admin session has expired. Please sign in again.", 401);
  }
  return payload;
}

/** Parse and validate an incoming admin API request. */
export async function parseAdminRequest(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    throw new AdminError("Invalid JSON request body.", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AdminError("A JSON object request body is required.", 400);
  }
  const { action, secret, token: bodyToken, payload: rawPayload } = body;
  if (typeof action !== "string" || !ALLOWED_ADMIN_ACTIONS.has(action)) {
    throw new AdminError("A valid admin action is required.", 400);
  }
  if (rawPayload !== undefined && rawPayload !== null && (typeof rawPayload !== "object" || Array.isArray(rawPayload))) {
    throw new AdminError("Action payload must be a JSON object.", 400);
  }
  const headerToken = request.headers?.get("x-admin-token") || "";
  const token = headerToken.trim() || (typeof bodyToken === "string" ? bodyToken.trim() : "");
  return {
    action,
    secret: typeof secret === "string" ? secret : "",
    token,
    payload: rawPayload ?? {},
  };
}

export function mapAdminRpcError(error) {
  if (error?.code === "22023" && typeof error.message === "string" && error.message.trim()) {
    return { status: 400, message: error.message };
  }
  return { status: 500, message: "The admin server could not complete that request." };
}
