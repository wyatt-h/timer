import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { EventAuthError } from "@/lib/event-auth/errors";
import { isLoginNameLookup, normalizeLoginName } from "@/lib/event-auth/login-name";
import { findAccessByLoginName, type EventAccessRow } from "@/lib/server/event-store";
import { grantEvent, touchAccessToken } from "@/lib/server/mcp-store";
import { verifyAgainstDecoy, verifySecret } from "@/lib/server/password";
import { clearAttempts, enforceRateLimit } from "@/lib/server/rate-limit";
import { SESSION_TTL_SECONDS, hashSessionToken, makeSessionToken } from "@/lib/server/session";

/*
 * OAuth 2.1 for the MCP connector, kept to what an MCP client actually needs:
 * dynamic registration of a public client, the authorization-code grant with
 * PKCE (S256 only), and rotating refresh tokens. A connection is the identity
 * the tokens stand for; which events it may touch is decided separately, by
 * event login name and password.
 */

export const ACCESS_TOKEN_TTL_SECONDS = 24 * 60 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 90 * 24 * 60 * 60;
export const AUTH_CODE_TTL_SECONDS = 10 * 60;

export const MCP_PATH = "/api/mcp";

export function siteOrigin(request: Request) {
  try {
    return new URL(process.env.NEXT_PUBLIC_SITE_URL ?? request.url).origin;
  } catch {
    return new URL(request.url).origin;
  }
}

export function protectedResourceMetadataUrl(request: Request) {
  return `${siteOrigin(request)}/.well-known/oauth-protected-resource`;
}

/** Prefixed so a leaked value is recognisable for what it is. */
export function makeOpaqueToken(prefix: "tma" | "tmr" | "tmc") {
  return `${prefix}_${makeSessionToken()}`;
}

export const hashToken = hashSessionToken;

/** RFC 7636 S256: BASE64URL(SHA256(verifier)) must equal the stored challenge. */
export function verifyPkce(verifier: string, challenge: string) {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const computed = createHash("sha256").update(verifier).digest("base64url");
  const a = Buffer.from(computed);
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Redirect URIs a client may register: any https URL, or plain http only on a
 * loopback host for desktop clients and local tools such as the MCP Inspector.
 */
export function isAllowedRedirectUri(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash) return false;
  if (url.protocol === "https:") return true;
  return (
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  );
}

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-Id",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, WWW-Authenticate",
};

export function oauthJson(body: object, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
      ...extra,
    },
  });
}

export function oauthError(error: string, description: string, status = 400) {
  return oauthJson({ error, error_description: description }, status);
}

/** The connection behind a bearer token, or null. */
export async function connectionFromRequest(request: Request): Promise<string | null> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match) return null;
  return touchAccessToken(hashToken(match[1]));
}

/**
 * Proves an event's login name and password, metered exactly like the website's
 * own sign-in: an unknown name and a wrong password cost the same and fail the
 * same way.
 */
export async function verifyEventCredentials(input: {
  loginName: string;
  password: string;
  request: Request;
}): Promise<EventAccessRow> {
  const loginName = normalizeLoginName(input.loginName);
  await enforceRateLimit("login", loginName, input.request);

  const access = isLoginNameLookup(loginName) ? await findAccessByLoginName(loginName) : null;
  if (!access) {
    await verifyAgainstDecoy(input.password);
    throw new EventAuthError("invalid_credentials");
  }
  if (!(await verifySecret(input.password, access.password_hash))) {
    throw new EventAuthError("invalid_credentials");
  }

  try {
    await clearAttempts("login", loginName, input.request);
  } catch {
    // Best-effort; the limiter self-expires.
  }
  return access;
}

/** Attaches an event whose credentials were just verified to a connection. */
export async function grantVerifiedEvent(connectionId: string, access: EventAccessRow) {
  const result = await grantEvent({
    connectionId,
    eventId: access.event_id,
    passwordVersion: access.password_version,
    sessionTokenHash: hashSessionToken(makeSessionToken()),
    ttlSeconds: SESSION_TTL_SECONDS,
  });
  // The password changed between the check and the grant; the check proves nothing.
  if (result === "version_mismatch") throw new EventAuthError("invalid_credentials");
  if (result !== "granted") throw new EventAuthError("internal");
}

/** Sign-in for the connector's sign_in tool and the Connect page. */
export async function signConnectionInToEvent(input: {
  connectionId: string;
  loginName: string;
  password: string;
  request: Request;
}): Promise<{ eventId: string; loginName: string }> {
  const access = await verifyEventCredentials(input);
  await grantVerifiedEvent(input.connectionId, access);
  return { eventId: access.event_id, loginName: access.login_name };
}
