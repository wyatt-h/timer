import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const SECRET = "test-webhook-secret";
const URL_ = "https://timer.leadership1-jl.com/api/zoom/webhook";

function sign(secret: string, timestamp: string, body: string) {
  return `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`;
}

function nowSeconds() {
  return String(Math.floor(Date.now() / 1000));
}

function zoomRequest(
  payload: unknown,
  { secret = SECRET, timestamp = nowSeconds(), signature }: { secret?: string; timestamp?: string; signature?: string | null } = {},
) {
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-zm-request-timestamp": timestamp,
  };
  const sig = signature === undefined ? sign(secret, timestamp, body) : signature;
  if (sig !== null) headers["x-zm-signature"] = sig;
  return new Request(URL_, { method: "POST", headers, body });
}

const deauthorization = {
  event: "app_deauthorized",
  event_ts: 1_765_000_000_000,
  payload: {
    account_id: "synthetic-account",
    user_id: "synthetic-user",
    signature: "unused",
    deauthorization_time: "2026-12-04T00:00:00Z",
    client_id: "synthetic-client",
  },
};

beforeEach(() => {
  process.env.ZOOM_WEBHOOK_SECRET_TOKEN = SECRET;
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete process.env.ZOOM_WEBHOOK_SECRET_TOKEN;
  vi.restoreAllMocks();
});

describe("POST /api/zoom/webhook", () => {
  it("accepts a correctly signed notification", async () => {
    const response = await POST(zoomRequest({ event: "meeting.started", payload: {} }));
    expect(response.status).toBe(200);
  });

  it("answers the url_validation challenge with HMAC-SHA256(secret, plainToken) in hex", async () => {
    const response = await POST(
      zoomRequest({ event: "endpoint.url_validation", payload: { plainToken: "qgg8vlvZRS6UYooatFL8Aw" } }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      plainToken: "qgg8vlvZRS6UYooatFL8Aw",
      encryptedToken: createHmac("sha256", SECRET).update("qgg8vlvZRS6UYooatFL8Aw").digest("hex"),
    });
  });

  it("refuses an unsigned url_validation so it cannot be used as a signing oracle", async () => {
    const response = await POST(
      zoomRequest({ event: "endpoint.url_validation", payload: { plainToken: "v0:1:{}" } }, { signature: null }),
    );
    expect(response.status).toBe(401);
  });

  it("rejects a signature made with the wrong secret", async () => {
    const response = await POST(zoomRequest(deauthorization, { secret: "not-the-secret" }));
    expect(response.status).toBe(401);
    expect(console.info).not.toHaveBeenCalled();
  });

  it("rejects a body altered after signing", async () => {
    const timestamp = nowSeconds();
    const signature = sign(SECRET, timestamp, JSON.stringify(deauthorization));
    const tampered = new Request(URL_, {
      method: "POST",
      headers: { "x-zm-request-timestamp": timestamp, "x-zm-signature": signature },
      body: JSON.stringify({ ...deauthorization, event: "endpoint.url_validation" }),
    });
    expect((await POST(tampered)).status).toBe(401);
  });

  it("rejects a stale timestamp even when the signature is valid", async () => {
    const stale = String(Math.floor(Date.now() / 1000) - 10 * 60);
    expect((await POST(zoomRequest(deauthorization, { timestamp: stale }))).status).toBe(401);
  });

  it("rejects a request with no signature headers", async () => {
    expect((await POST(zoomRequest(deauthorization, { signature: null }))).status).toBe(401);
  });

  it("acknowledges app_deauthorized and logs it without Zoom identifiers", async () => {
    const response = await POST(zoomRequest(deauthorization));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(console.info).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(vi.mocked(console.info).mock.calls);
    expect(logged).not.toContain("synthetic-user");
    expect(logged).not.toContain("synthetic-account");
  });

  it("returns 503 when the secret token is not configured", async () => {
    delete process.env.ZOOM_WEBHOOK_SECRET_TOKEN;
    expect((await POST(zoomRequest(deauthorization))).status).toBe(503);
  });

  it("returns 400 for a signed body that is not JSON", async () => {
    const timestamp = nowSeconds();
    const body = "not json";
    const request = new Request(URL_, {
      method: "POST",
      headers: { "x-zm-request-timestamp": timestamp, "x-zm-signature": sign(SECRET, timestamp, body) },
      body,
    });
    expect((await POST(request)).status).toBe(400);
  });
});
