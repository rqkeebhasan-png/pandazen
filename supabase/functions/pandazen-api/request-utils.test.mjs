import assert from "node:assert/strict";
import test from "node:test";
import { mapRpcError, MAX_ACTION_BODY_BYTES, parseActionRequest, resolveCorsHeaders } from "./request-utils.mjs";
import { RequestError } from "./telegram-init-data.mjs";

function makeJsonRequest(rawBody) {
  return new Request("https://example.test/pandazen-api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: rawBody,
  });
}

test("parseActionRequest rejects malformed JSON with 400 RequestError", async () => {
  await assert.rejects(
    parseActionRequest(makeJsonRequest("{bad json")),
    (error) => error instanceof RequestError && error.status === 400 && /Invalid JSON/.test(error.message),
  );
});

test("parseActionRequest rejects unknown game actions", async () => {
  await assert.rejects(
    parseActionRequest(makeJsonRequest(JSON.stringify({ action: "give_free_bamboo", init_data: "abc" }))),
    (error) => error instanceof RequestError && error.status === 400 && /valid game action/.test(error.message),
  );
});

test("parseActionRequest validates batched tap_count bounds", async () => {
  const valid = await parseActionRequest(
    makeJsonRequest(JSON.stringify({ action: "tap_bamboo", init_data: "abc", payload: { tap_count: 15 } })),
  );
  assert.equal(valid.payload.tap_count, 15);

  for (const invalidCount of [0, -1, 1.5, 51, "5"]) {
    await assert.rejects(
      parseActionRequest(
        makeJsonRequest(JSON.stringify({ action: "tap_bamboo", init_data: "abc", payload: { tap_count: invalidCount } })),
      ),
      (error) => error instanceof RequestError && error.status === 400 && /Tap count/.test(error.message),
    );
  }
});

test("parseActionRequest validates include_social boolean when provided", async () => {
  const slim = await parseActionRequest(
    makeJsonRequest(JSON.stringify({ action: "tap_bamboo", init_data: "abc", payload: { tap_count: 5, include_social: false } })),
  );
  assert.equal(slim.payload.include_social, false);

  await assert.rejects(
    parseActionRequest(
      makeJsonRequest(JSON.stringify({ action: "tap_bamboo", init_data: "abc", payload: { include_social: "no" } })),
    ),
    (error) => error instanceof RequestError && error.status === 400 && /include_social/.test(error.message),
  );
});

test("mapRpcError forwards domain validation errors (22023) as 400", () => {
  const mapped = mapRpcError({ code: "22023", message: "Not enough energy to tap" });
  assert.deepEqual(mapped, { status: 400, message: "Not enough energy to tap" });
});

test("mapRpcError masks unexpected database errors as 500", () => {
  const mapped = mapRpcError({
    code: "42P01",
    message: 'relation "public.pandazen_players" does not exist',
  });
  assert.deepEqual(mapped, {
    status: 500,
    message: "The game server could not complete that request.",
  });
});

test("parseActionRequest rejects oversized request bodies with 413", async () => {
  await assert.rejects(
    parseActionRequest(makeJsonRequest(JSON.stringify({ action: "get_game_state", init_data: "a".repeat(MAX_ACTION_BODY_BYTES + 100) }))),
    (error) => error instanceof RequestError && error.status === 413,
  );
});

test("resolveCorsHeaders enforces origin allowlist", () => {
  const allowedReq = new Request("https://example.test/pandazen-api", {
    method: "POST",
    headers: { Origin: "https://rqkeebhasan-png.github.io" },
  });
  assert.equal(resolveCorsHeaders(allowedReq).originAllowed, true);

  const evilReq = new Request("https://example.test/pandazen-api", {
    method: "POST",
    headers: { Origin: "https://untrusted.example" },
  });
  assert.equal(resolveCorsHeaders(evilReq).originAllowed, false);
});
