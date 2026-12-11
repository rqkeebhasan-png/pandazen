import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { RequestError, verifyTelegramInitData } from "./telegram-init-data.mjs";

const botToken = "test-only-bot-token";

function createSignedInitData(fields) {
  const params = new URLSearchParams(fields);
  const dataCheckString = [...params.entries()]
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  params.set("hash", hash);
  return params.toString();
}

test("accepts Telegram HMAC data containing the newer signature field", async () => {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const initData = createSignedInitData({
    auth_date: String(nowSeconds),
    signature: "third-party-signature",
    start_param: "grove_code",
    user: JSON.stringify({ id: 123456789, first_name: "Panda", username: "panda_friend" }),
  });

  const result = await verifyTelegramInitData(initData, botToken, nowSeconds);
  assert.equal(result.user.id, 123456789);
  assert.equal(result.user.first_name, "Panda");
  assert.equal(result.startParam, "grove_code");
});

test("rejects data if the signature field is changed", async () => {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const params = new URLSearchParams(createSignedInitData({
    auth_date: String(nowSeconds),
    signature: "third-party-signature",
    user: JSON.stringify({ id: 123456789 }),
  }));
  params.set("signature", "changed-signature");

  await assert.rejects(
    verifyTelegramInitData(params.toString(), botToken, nowSeconds),
    (error) => error instanceof RequestError && /could not verify/.test(error.message),
  );
});

test("rejects expired but correctly signed init data", async () => {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const initData = createSignedInitData({
    auth_date: String(nowSeconds - 24 * 60 * 60 - 1),
    user: JSON.stringify({ id: 123456789 }),
  });

  await assert.rejects(
    verifyTelegramInitData(initData, botToken, nowSeconds),
    (error) => error instanceof RequestError && /expired/.test(error.message),
  );
});

test("rejects init data without Telegram's hash", async () => {
  await assert.rejects(
    verifyTelegramInitData("auth_date=1&user=%7B%22id%22%3A1%7D", botToken),
    (error) => error instanceof RequestError && /could not verify/.test(error.message),
  );
});

test("cached WebAppData key validates repeated calls and isolates different bot tokens", async () => {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const initData = createSignedInitData({
    auth_date: String(nowSeconds),
    user: JSON.stringify({ id: 987654321, first_name: "Zen" }),
  });

  const first = await verifyTelegramInitData(initData, botToken, nowSeconds);
  const second = await verifyTelegramInitData(initData, botToken, nowSeconds);
  assert.equal(first.user.id, 987654321);
  assert.equal(second.user.id, 987654321);

  await assert.rejects(
    verifyTelegramInitData(initData, "different-bot-token", nowSeconds),
    (error) => error instanceof RequestError && /could not verify/.test(error.message),
  );
});
