import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/*
 * Verification for Zoom event notifications (webhooks).
 *
 * Zoom signs every notification, including the endpoint.url_validation
 * challenge, with the app's Secret Token:
 *
 *   x-zm-signature = "v0=" + hex(HMAC-SHA256(secret, "v0:{timestamp}:{raw body}"))
 *
 * The challenge reply is hex(HMAC-SHA256(secret, plainToken)). Because that
 * reply is an HMAC of caller-chosen text under the same key, answering an
 * unsigned challenge would be a signing oracle: anyone could submit
 * "v0:{ts}:{forged body}" as the plainToken and receive a valid signature for
 * it. So the challenge is answered only after its own signature checks out.
 */

/** How far a request timestamp may drift from our clock before it is refused. */
export const MAX_TIMESTAMP_SKEW_SECONDS = 5 * 60;

export function hmacHex(secret: string, message: string) {
  return createHmac("sha256", secret).update(message, "utf8").digest("hex");
}

export function signZoomRequest(secret: string, timestamp: string, rawBody: string) {
  return `v0=${hmacHex(secret, `v0:${timestamp}:${rawBody}`)}`;
}

/** Zoom documents the header in seconds; accept milliseconds too rather than guess. */
function timestampSeconds(value: string) {
  if (!/^\d{1,16}$/.test(value)) return null;
  const n = Number(value);
  return n > 1e12 ? Math.floor(n / 1000) : n;
}

export type VerifyResult = { ok: true } | { ok: false; reason: "missing" | "stale" | "mismatch" };

export function verifyZoomRequest({
  secret,
  signature,
  timestamp,
  rawBody,
  nowMs = Date.now(),
}: {
  secret: string;
  signature: string | null;
  timestamp: string | null;
  rawBody: string;
  nowMs?: number;
}): VerifyResult {
  if (!signature || !timestamp) return { ok: false, reason: "missing" };

  const seconds = timestampSeconds(timestamp);
  if (seconds === null || Math.abs(nowMs / 1000 - seconds) > MAX_TIMESTAMP_SKEW_SECONDS) {
    return { ok: false, reason: "stale" };
  }

  const expected = Buffer.from(signZoomRequest(secret, timestamp, rawBody), "utf8");
  const received = Buffer.from(signature, "utf8");
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    return { ok: false, reason: "mismatch" };
  }
  return { ok: true };
}
