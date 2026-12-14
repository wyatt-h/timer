import { CORS_HEADERS, MCP_PATH, oauthJson, siteOrigin } from "@/lib/server/mcp-oauth";

/* RFC 8414 metadata, served at /.well-known/oauth-authorization-server by a rewrite. */
export function GET(request: Request) {
  const origin = siteOrigin(request);
  return oauthJson({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["timer"],
    service_documentation: `${origin}${MCP_PATH}`,
  });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
