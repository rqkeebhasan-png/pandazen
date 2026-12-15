const encoder = new TextEncoder();
const maxAuthAgeSeconds = 24 * 60 * 60;
const dataCheckKeyCache = new Map();

export class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

async function hmac(keyBytes, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

async function getDataCheckKey(botToken) {
  let keyPromise = dataCheckKeyCache.get(botToken);
  if (!keyPromise) {
    keyPromise = (async () => {
      const secretBytes = await hmac(encoder.encode("WebAppData"), botToken);
      return crypto.subtle.importKey(
        "raw",
        secretBytes,
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
    })();
    if (dataCheckKeyCache.size >= 16) dataCheckKeyCache.clear();
    dataCheckKeyCache.set(botToken, keyPromise);
  }
  try {
    return await keyPromise;
  } catch (error) {
    dataCheckKeyCache.delete(botToken);
    throw error;
  }
}

const HEX_TABLE = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

function toHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += HEX_TABLE[bytes[i]];
  }
  return out;
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export async function verifyTelegramInitData(initData, botToken, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!initData || initData.length > 16_384) {
    throw new RequestError("Open Pandazen from Telegram to connect your player account.");
  }

  const params = new URLSearchParams(initData);
  const suppliedHash = params.get("hash");
  if (!suppliedHash || !/^[a-f0-9]{64}$/i.test(suppliedHash)) {
    throw new RequestError("Telegram could not verify this Mini App session.");
  }

  params.delete("hash");
  const dataCheckString = [...params.entries()]
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const dataCheckKey = await getDataCheckKey(botToken);
  const expectedHash = toHex(
    new Uint8Array(await crypto.subtle.sign("HMAC", dataCheckKey, encoder.encode(dataCheckString))),
  );
  if (!constantTimeEqual(expectedHash, suppliedHash.toLowerCase())) {
    throw new RequestError("Telegram could not verify this Mini App session.");
  }

  const authDate = Number(params.get("auth_date"));
  if (!Number.isSafeInteger(authDate) || authDate > nowSeconds + 30 || nowSeconds - authDate > maxAuthAgeSeconds) {
    throw new RequestError("This Telegram session has expired. Close and reopen Pandazen.");
  }

  const userJson = params.get("user");
  if (!userJson) throw new RequestError("Telegram did not provide a player account.");
  let user;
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
