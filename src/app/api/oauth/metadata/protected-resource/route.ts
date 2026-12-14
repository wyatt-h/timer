import { CORS_HEADERS, MCP_PATH, oauthJson, siteOrigin } from "@/lib/server/mcp-oauth";

/* RFC 9728 metadata, served at /.well-known/oauth-protected-resource by a rewrite. */
export function GET(request: Request) {
  const origin = siteOrigin(request);
  return oauthJson({
    resource: `${origin}${MCP_PATH}`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: ["timer"],
    resource_name: "Timer",
  });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
