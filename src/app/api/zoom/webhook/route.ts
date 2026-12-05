import { hmacHex, verifyZoomRequest } from "@/lib/zoom/webhook";

/*
 * Zoom event notification endpoint (Marketplace → Features → Access → Event
 * Subscriptions). Subscribed event: app_deauthorized.
 *
 * What a deauthorization deletes: nothing, because nothing is tied to a Zoom
 * user or account. The OAuth callback discards Zoom's tokens without storing
 * them, the Zoom App SDK is used only to show the indicator, and the
 * `events.zoom_token` column is a pairing code that belongs to a Timer event,
 * not to a Zoom identity. The event therefore stays with its login name; only
 * receipt of the notice is logged. If Zoom-linked data is ever stored, delete it
 * in `handleDeauthorization`.
 */

const MAX_BODY_BYTES = 64 * 1024;

type ZoomNotification = {
  event?: unknown;
  event_ts?: unknown;
  payload?: { plainToken?: unknown; account_id?: unknown; user_id?: unknown; client_id?: unknown };
};

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function handleDeauthorization(notification: ZoomNotification) {
  // Identifiers are deliberately not logged: there is nothing to look them up against.
  console.info("Zoom app_deauthorized received; no Zoom-linked data is stored, nothing to delete.", {
    eventTs: notification.event_ts,
  });
}

export async function POST(request: Request) {
  const secret = process.env.ZOOM_WEBHOOK_SECRET_TOKEN;
  if (!secret) {
    console.error("ZOOM_WEBHOOK_SECRET_TOKEN is not configured.");
    return json({ error: "Webhook is not configured." }, 503);
  }

  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_BODY_BYTES) return json({ error: "Payload too large." }, 413);

  // The signature covers the exact bytes Zoom sent, so verify before parsing.
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    return json({ error: "Payload too large." }, 413);
  }

  const verified = verifyZoomRequest({
    secret,
    signature: request.headers.get("x-zm-signature"),
    timestamp: request.headers.get("x-zm-request-timestamp"),
    rawBody,
  });
  if (!verified.ok) {
    console.warn(`Rejected Zoom webhook: ${verified.reason} signature.`);
    return json({ error: "Invalid signature." }, 401);
  }

  let notification: ZoomNotification;
  try {
    notification = JSON.parse(rawBody) as ZoomNotification;
  } catch {
    return json({ error: "Malformed payload." }, 400);
  }

  switch (notification.event) {
    case "endpoint.url_validation": {
      const plainToken = notification.payload?.plainToken;
      if (typeof plainToken !== "string" || !plainToken) {
        return json({ error: "Missing plainToken." }, 400);
      }
      return json({ plainToken, encryptedToken: hmacHex(secret, plainToken) });
    }
    case "app_deauthorized":
      await handleDeauthorization(notification);
      return json({ ok: true });
    default:
      // Acknowledge anything else so Zoom does not retry it.
      return json({ ok: true });
  }
}
