import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildMcpServer } from "@/lib/mcp/server";
import {
  CORS_HEADERS,
  connectionFromRequest,
  protectedResourceMetadataUrl,
  siteOrigin,
} from "@/lib/server/mcp-oauth";

/*
 * The MCP endpoint (Streamable HTTP, stateless). Every request carries the
 * connector's bearer token; a missing or expired one is answered with the
 * standard 401 that points the client at the OAuth metadata, which is how
 * Claude knows to open the Connect page.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function withCors(response: Response) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) headers.set(key, value);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}

function unauthorized(request: Request) {
  return withCors(
    new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Connect Timer to continue." },
        id: null,
      }),
      {
        status: 401,
        headers: {
          "Content-Type": "application/json",
          "WWW-Authenticate": `Bearer resource_metadata="${protectedResourceMetadataUrl(request)}"`,
        },
      },
    ),
  );
}

async function handle(request: Request) {
  let connectionId: string | null;
  try {
    connectionId = await connectionFromRequest(request);
  } catch {
    return withCors(new Response("Timer is unavailable right now.", { status: 503 }));
  }
  if (!connectionId) return unauthorized(request);

  const server = buildMcpServer({ connectionId, origin: siteOrigin(request), request });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return withCors(await transport.handleRequest(request));
  } finally {
    void server.close();
  }
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
