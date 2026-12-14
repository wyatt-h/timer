import { z } from "zod";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  CORS_HEADERS,
  REFRESH_TOKEN_TTL_SECONDS,
  hashToken,
  makeOpaqueToken,
  oauthError,
  oauthJson,
  verifyPkce,
} from "@/lib/server/mcp-oauth";
import { consumeCode, issueTokens, refreshTokens } from "@/lib/server/mcp-store";

/*
 * The token endpoint. Authorization codes are single use and PKCE-bound;
 * refresh tokens rotate, so each one works exactly once.
 */

const uuid = z.uuid();

async function readForm(request: Request): Promise<Record<string, string>> {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = (await request.json()) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(body).filter(([, value]) => typeof value === "string"),
    ) as Record<string, string>;
  }
  const form = new URLSearchParams(await request.text());
  return Object.fromEntries(form.entries());
}

function tokenResponse(accessToken: string, refreshToken: string) {
  return oauthJson({
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: "timer",
  });
}

export async function POST(request: Request) {
  let form: Record<string, string>;
  try {
    form = await readForm(request);
  } catch {
    return oauthError("invalid_request", "Unreadable request body.");
  }

  const clientId = uuid.safeParse(form.client_id);
  if (!clientId.success) return oauthError("invalid_client", "client_id is required.", 401);

  try {
    if (form.grant_type === "authorization_code") {
      if (!form.code || !form.redirect_uri || !form.code_verifier) {
        return oauthError("invalid_request", "code, redirect_uri and code_verifier are required.");
      }
      const code = await consumeCode({
        codeHash: hashToken(form.code),
        clientId: clientId.data,
        redirectUri: form.redirect_uri,
      });
      if (!code || !verifyPkce(form.code_verifier, code.codeChallenge)) {
        return oauthError("invalid_grant", "The authorization code is invalid or expired.");
      }
      const accessToken = makeOpaqueToken("tma");
      const refreshToken = makeOpaqueToken("tmr");
      await issueTokens({
        connectionId: code.connectionId,
        accessHash: hashToken(accessToken),
        accessTtlSeconds: ACCESS_TOKEN_TTL_SECONDS,
        refreshHash: hashToken(refreshToken),
        refreshTtlSeconds: REFRESH_TOKEN_TTL_SECONDS,
      });
      return tokenResponse(accessToken, refreshToken);
    }

    if (form.grant_type === "refresh_token") {
      if (!form.refresh_token) return oauthError("invalid_request", "refresh_token is required.");
      const accessToken = makeOpaqueToken("tma");
      const refreshToken = makeOpaqueToken("tmr");
      const connectionId = await refreshTokens({
        refreshHash: hashToken(form.refresh_token),
        clientId: clientId.data,
        newAccessHash: hashToken(accessToken),
        accessTtlSeconds: ACCESS_TOKEN_TTL_SECONDS,
        newRefreshHash: hashToken(refreshToken),
        refreshTtlSeconds: REFRESH_TOKEN_TTL_SECONDS,
      });
      if (!connectionId) return oauthError("invalid_grant", "The refresh token is invalid.");
      return tokenResponse(accessToken, refreshToken);
    }

    return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
  } catch {
    return oauthError("server_error", "Token request failed.", 500);
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
