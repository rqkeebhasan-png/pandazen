import assert from "node:assert/strict";
import test from "node:test";
import {
  AdminError,
  issueAdminToken,
  mapAdminRpcError,
  parseAdminRequest,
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
