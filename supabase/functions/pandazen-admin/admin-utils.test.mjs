import assert from "node:assert/strict";
import test from "node:test";
import {
  AdminError,
  createMemoryLoginLimiter,
  hashClientIp,
  issueAdminToken,
  LOGIN_MAX_FAILURES,
  mapAdminRpcError,
  MAX_ADMIN_BODY_BYTES,
  parseAdminRequest,
  resolveCorsHeaders,
  verifyAdminSecret,
  verifyAdminToken,
} from "./admin-utils.mjs";

test("verifyAdminSecret accepts matching secret and rejects mismatches", async () => {
  assert.equal(await verifyAdminSecret("super-secret-123", "super-secret-123"), true);
  assert.equal(await verifyAdminSecret("super-secret-124", "super-secret-123"), false);
  assert.equal(await verifyAdminSecret("short", "super-secret-123"), false);
  assert.equal(await verifyAdminSecret("", "super-secret-123"), false);
});

test("issueAdminToken and verifyAdminToken validate authentic unexpired tokens", async () => {
  const now = 1_700_000_000_000;
  const issued = await issueAdminToken("my-admin-key", 60_000, now);
  const payload = await verifyAdminToken(issued.token, "my-admin-key", now + 10_000);
  assert.equal(payload.exp, now + 60_000);
});

test("verifyAdminToken rejects tampered or expired tokens", async () => {
  const now = 1_700_000_000_000;
  const issued = await issueAdminToken("my-admin-key", 10_000, now);
  await assert.rejects(
    () => verifyAdminToken(`${issued.token}x`, "my-admin-key", now + 1_000),
    (err) => err instanceof AdminError && err.status === 401,
  );
  await assert.rejects(
    () => verifyAdminToken(issued.token, "wrong-key", now + 1_000),
    (err) => err instanceof AdminError && err.status === 401,
  );
  await assert.rejects(
    () => verifyAdminToken(issued.token, "my-admin-key", now + 20_000),
    (err) => err instanceof AdminError && err.status === 401,
  );
});

test("parseAdminRequest extracts action, token header, and payload safely", async () => {
  const req = new Request("https://example.com", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-admin-token": "tok.sig" },
    body: JSON.stringify({ action: "create_task", payload: { title: "Join TG", reward: 150 } }),
  });
  const parsed = await parseAdminRequest(req);
  assert.equal(parsed.action, "create_task");
  assert.equal(parsed.token, "tok.sig");
  assert.equal(parsed.payload.reward, 150);
});

test("parseAdminRequest rejects unknown actions", async () => {
  const req = new Request("https://example.com", {
    method: "POST",
    body: JSON.stringify({ action: "drop_tables" }),
  });
  await assert.rejects(
    () => parseAdminRequest(req),
    (err) => err instanceof AdminError && err.status === 400,
  );
});

test("mapAdminRpcError exposes 22023 domain errors and masks internal errors", () => {
  assert.deepEqual(mapAdminRpcError({ code: "22023", message: "Task title required" }), {
    status: 400,
    message: "Task title required",
  });
  assert.deepEqual(mapAdminRpcError({ code: "42P01", message: "secret relation" }), {
    status: 500,
    message: "The admin server could not complete that request.",
  });
});

test("parseAdminRequest requires x-admin-token header and rejects oversized payloads", async () => {
  const bodyTokenReq = new Request("https://example.com", {
    method: "POST",
    body: JSON.stringify({ action: "get_dashboard", token: "forged-body-tok" }),
  });
  const parsed = await parseAdminRequest(bodyTokenReq);
  assert.equal(parsed.token, "");

  const bigReq = new Request("https://example.com", {
    method: "POST",
    body: JSON.stringify({ action: "get_dashboard", payload: { pad: "a".repeat(MAX_ADMIN_BODY_BYTES + 100) } }),
  });
  await assert.rejects(
    () => parseAdminRequest(bigReq),
    (err) => err instanceof AdminError && err.status === 413,
  );
});

test("resolveCorsHeaders enforces origin allowlist", () => {
  const allowedReq = new Request("https://example.com", {
    method: "POST",
    headers: { Origin: "https://rqkeebhasan-png.github.io" },
  });
  const ok = resolveCorsHeaders(allowedReq);
  assert.equal(ok.originAllowed, true);
  assert.equal(ok.headers["Access-Control-Allow-Origin"], "https://rqkeebhasan-png.github.io");

  const evilReq = new Request("https://example.com", {
    method: "POST",
    headers: { Origin: "https://evil.example" },
  });
  const blocked = resolveCorsHeaders(evilReq);
  assert.equal(blocked.originAllowed, false);

  const customOk = resolveCorsHeaders(evilReq, "https://admin.example.org, https://evil.example");
  assert.equal(customOk.originAllowed, true);
});

test("createMemoryLoginLimiter locks out after repeated failures and clears on success", async () => {
  const limiter = createMemoryLoginLimiter();
  const ipHash = await hashClientIp("203.0.113.5", "salt");
  assert.equal(ipHash.includes("203.0.113.5"), false);

  const t0 = 1_700_000_000_000;
  for (let i = 0; i < LOGIN_MAX_FAILURES - 1; i += 1) {
    assert.equal(limiter(ipHash, "fail", t0 + i * 1000).allowed, true);
  }
  const locked = limiter(ipHash, "fail", t0 + 10_000);
  assert.equal(locked.allowed, false);
  assert.ok(locked.retryAfterSeconds > 0);
  assert.equal(limiter(ipHash, "check", t0 + 15_000).allowed, false);

  limiter(ipHash, "success", t0 + 20_000);
  assert.equal(limiter(ipHash, "check", t0 + 21_000).allowed, true);
});
