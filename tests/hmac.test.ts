import { describe, expect, test } from "vitest";
import {
  REPLAY_WINDOW_SECONDS,
  SIGNATURE_HEADER,
  sign,
  signedHeaders,
  signingPath,
  signingString,
  TIMESTAMP_HEADER,
  verify,
} from "../convex/lib/hmac";

const SECRET = "test-secret";
const REQUEST = { method: "POST", path: "/reminder-status", rawBody: '{"loanId":"abc","status":"sent"}' };
const TS = "1700000000";
const NOW = Number(TS) * 1000;

describe("sign", () => {
  test("signs `${timestamp}.${METHOD}.${path}.${rawBody}`", () => {
    expect(signingString(TS, { ...REQUEST, method: "post" })).toBe(
      '1700000000.POST./reminder-status.{"loanId":"abc","status":"sent"}',
    );
  });

  // Same value as `openssl dgst -sha256 -hmac test-secret` and Node's
  // crypto.createHmac, which the n8n Code nodes use. Guards cross-system
  // compatibility, not just round-tripping our own code.
  test("matches the reference HMAC-SHA256 from openssl / Node crypto", async () => {
    expect(await sign(SECRET, TS, REQUEST)).toBe(
      "2d5685dbf480239b0d6829af73e871b69b1410701f87847720e6126c44eff43c",
    );
  });

  test("signedHeaders uses unix seconds and a matching signature", async () => {
    const headers = await signedHeaders(SECRET, REQUEST, NOW + 999);
    expect(headers[TIMESTAMP_HEADER]).toBe(TS);
    expect(headers[SIGNATURE_HEADER]).toBe(await sign(SECRET, TS, REQUEST));
  });

  test("signingPath keeps path and query, drops origin", () => {
    expect(signingPath("http://localhost:5678/webhook/lendloop-notify")).toBe("/webhook/lendloop-notify");
    expect(signingPath("https://x.convex.site/overdue-loans?limit=5")).toBe("/overdue-loans?limit=5");
  });
});

describe("verify", () => {
  async function check(overrides: Partial<Parameters<typeof verify>[0]> = {}) {
    return verify({
      secret: SECRET,
      timestamp: TS,
      signature: await sign(SECRET, TS, REQUEST),
      ...REQUEST,
      nowMs: NOW,
      ...overrides,
    });
  }

  test("accepts a valid signature (method case-insensitive, hex case-insensitive)", async () => {
    expect(await check()).toEqual({ ok: true });
    expect(await check({ method: "post" })).toEqual({ ok: true });
    expect(await check({ signature: (await sign(SECRET, TS, REQUEST)).toUpperCase() })).toEqual({ ok: true });
  });

  test("rejects a tampered body", async () => {
    expect(await check({ rawBody: REQUEST.rawBody.replace("sent", "failed") })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  test("rejects a request replayed against another endpoint or method", async () => {
    expect(await check({ path: "/automation-event" })).toEqual({ ok: false, reason: "bad_signature" });
    expect(await check({ path: "/reminder-status?x=1" })).toEqual({ ok: false, reason: "bad_signature" });
    expect(await check({ method: "GET" })).toEqual({ ok: false, reason: "bad_signature" });
  });

  test("rejects a changed timestamp (it is part of the signed string)", async () => {
    expect(await check({ timestamp: String(Number(TS) + 1) })).toEqual({ ok: false, reason: "bad_signature" });
  });

  test("rejects the wrong secret", async () => {
    expect(await check({ secret: "other-secret" })).toEqual({ ok: false, reason: "bad_signature" });
  });

  test("rejects missing headers", async () => {
    expect(await check({ timestamp: null })).toEqual({ ok: false, reason: "missing_headers" });
    expect(await check({ signature: null })).toEqual({ ok: false, reason: "missing_headers" });
    expect(await check({ signature: "" })).toEqual({ ok: false, reason: "missing_headers" });
  });

  test("rejects malformed timestamps and signatures", async () => {
    expect(await check({ timestamp: "17e8" })).toEqual({ ok: false, reason: "bad_timestamp" });
    expect(await check({ signature: "not-hex" })).toEqual({ ok: false, reason: "bad_signature" });
    expect(await check({ signature: "ab".repeat(31) })).toEqual({ ok: false, reason: "bad_signature" });
  });

  test("enforces the 5-minute replay window in both directions", async () => {
    const edge = REPLAY_WINDOW_SECONDS * 1000;
    expect(await check({ nowMs: NOW + edge })).toEqual({ ok: true });
    expect(await check({ nowMs: NOW + edge + 1000 })).toEqual({ ok: false, reason: "stale_timestamp" });
    expect(await check({ nowMs: NOW - edge - 1000 })).toEqual({ ok: false, reason: "stale_timestamp" });
  });
});
