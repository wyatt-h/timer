import { z } from "zod";
import { EventAuthError } from "@/lib/event-auth/errors";
import { CORS_HEADERS, isAllowedRedirectUri, oauthError, oauthJson } from "@/lib/server/mcp-oauth";
import { registerClient } from "@/lib/server/mcp-store";
import { clientAddress, enforceRateLimit } from "@/lib/server/rate-limit";

/*
 * RFC 7591 dynamic client registration, public clients only. Nothing secret is
 * issued: the client proves itself at the token endpoint with PKCE.
 */

const bodySchema = z.object({
  client_name: z.string().max(200).optional(),
  redirect_uris: z.array(z.string().max(2000)).min(1).max(10),
  token_endpoint_auth_method: z.string().optional(),
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return oauthError("invalid_client_metadata", "Body must be JSON.");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return oauthError("invalid_client_metadata", "redirect_uris is required.");
  if (!parsed.data.redirect_uris.every(isAllowedRedirectUri)) {
    return oauthError("invalid_redirect_uri", "Redirect URIs must be https, or http on localhost.");
  }

  try {
    await enforceRateLimit("register", clientAddress(request), request);
    const clientName = parsed.data.client_name?.trim() || "MCP client";
    const clientId = await registerClient(clientName, parsed.data.redirect_uris);
    return oauthJson(
      {
        client_id: clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: clientName,
        redirect_uris: parsed.data.redirect_uris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      },
      201,
    );
  } catch (error) {
    if (error instanceof EventAuthError && error.code === "rate_limited") {
      return oauthError("invalid_request", "Too many registrations. Try again later.", 429);
    }
    return oauthError("server_error", "Registration failed.", 500);
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
