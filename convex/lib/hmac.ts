// HMAC-SHA256 request signing shared by Convex -> n8n and n8n -> Convex.
//
//   x-lendloop-timestamp: unix seconds
//   x-lendloop-signature: hex(HMAC_SHA256(secret, `${timestamp}.${METHOD}.${path}.${rawBody}`))
//
// `path` is the URL path plus query string, e.g. "/reminder-status".
// - The timestamp is signed, so it can't be changed, and the 5-minute
//   window limits replays.
// - Method and path are signed, so a captured request can't be replayed
//   against a different endpoint, even within that window.
// Uses Web Crypto only, so it runs in the default Convex runtime (no Node).

export const TIMESTAMP_HEADER = "x-lendloop-timestamp";
export const SIGNATURE_HEADER = "x-lendloop-signature";
export const REPLAY_WINDOW_SECONDS = 5 * 60;

export type SignedRequest = { method: string; path: string; rawBody: string };

const encoder = new TextEncoder();

function importKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/** The exact string that is signed. n8n's Code nodes must build the same one. */
export function signingString(timestamp: string, request: SignedRequest): string {
  return `${timestamp}.${request.method.toUpperCase()}.${request.path}.${request.rawBody}`;
}

/** Path plus query string of a URL, as used in the signing string. */
export function signingPath(url: string): string {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Strict hex decode; null for anything that isn't a 32-byte hex digest. */
function fromHex(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  const bytes = new Uint8Array(new ArrayBuffer(32));
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export async function sign(secret: string, timestamp: string, request: SignedRequest): Promise<string> {
  const key = await importKey(secret);
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(signingString(timestamp, request))));
}

/** Headers for an outgoing signed request. */
export async function signedHeaders(
  secret: string,
  request: SignedRequest,
  nowMs: number,
): Promise<Record<string, string>> {
  const timestamp = String(Math.floor(nowMs / 1000));
  return {
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: await sign(secret, timestamp, request),
  };
}

export type VerifyFailure =
  | "missing_headers"
  | "bad_timestamp"
  | "stale_timestamp"
  | "bad_signature";

export type VerifyResult = { ok: true } | { ok: false; reason: VerifyFailure };

export async function verify(
  params: SignedRequest & {
    secret: string;
    timestamp: string | null;
    signature: string | null;
    nowMs: number;
  },
): Promise<VerifyResult> {
  const { secret, timestamp, signature, nowMs } = params;
  if (!timestamp || !signature) return { ok: false, reason: "missing_headers" };
  if (!/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: "bad_timestamp" };

  // Rejects both old requests (replays) and ones dated in the future.
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > REPLAY_WINDOW_SECONDS) {
    return { ok: false, reason: "stale_timestamp" };
  }

  const provided = fromHex(signature);
  if (provided === null) return { ok: false, reason: "bad_signature" };

  // subtle.verify recomputes the MAC and compares in constant time, so the
  // check leaks nothing about how many leading bytes matched.
  const key = await importKey(secret);
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    provided,
    encoder.encode(signingString(timestamp, params)),
  );
  return valid ? { ok: true } : { ok: false, reason: "bad_signature" };
}
