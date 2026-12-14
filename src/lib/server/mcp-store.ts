import "server-only";

import { EventAuthError } from "@/lib/event-auth/errors";
import { normalizeControllerPayload, type ControllerEvent } from "@/lib/event-auth/types";
import { supabaseAdmin } from "@/lib/server/supabase-admin";

/*
 * Database access for the MCP connector: OAuth clients, connections, tokens and
 * the events each connection holds. Every call goes through a SECURITY DEFINER
 * function from `20261213000000_mcp_connector.sql`, and only digests ever cross
 * this boundary — raw tokens and codes stay in the route handler.
 */

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabaseAdmin().rpc(fn, args);
  if (error) throw new EventAuthError("internal");
  return data as T;
}

export type McpClient = { clientId: string; clientName: string; redirectUris: string[] };

export async function registerClient(clientName: string, redirectUris: string[]) {
  return rpc<string>("mcp_register_client", {
    p_client_name: clientName,
    p_redirect_uris: redirectUris,
  });
}

export async function getClient(clientId: string): Promise<McpClient | null> {
  return (await rpc<McpClient | null>("mcp_get_client", { p_client_id: clientId })) ?? null;
}

/** Null when the client is unknown or the redirect URI was not registered. */
export async function createConnection(input: {
  clientId: string;
  redirectUri: string;
  codeHash: string;
  codeChallenge: string;
  codeTtlSeconds: number;
}): Promise<string | null> {
  return rpc<string | null>("mcp_create_connection", {
    p_client_id: input.clientId,
    p_redirect_uri: input.redirectUri,
    p_code_hash: input.codeHash,
    p_code_challenge: input.codeChallenge,
    p_code_ttl_seconds: input.codeTtlSeconds,
  });
}

export async function consumeCode(input: {
  codeHash: string;
  clientId: string;
  redirectUri: string;
}): Promise<{ connectionId: string; codeChallenge: string } | null> {
  const result = await rpc<{ status: string; connectionId?: string; codeChallenge?: string }>(
    "mcp_consume_code",
    { p_code_hash: input.codeHash, p_client_id: input.clientId, p_redirect_uri: input.redirectUri },
  );
  if (result?.status !== "valid" || !result.connectionId || !result.codeChallenge) return null;
  return { connectionId: result.connectionId, codeChallenge: result.codeChallenge };
}

export async function issueTokens(input: {
  connectionId: string;
  accessHash: string;
  accessTtlSeconds: number;
  refreshHash: string;
  refreshTtlSeconds: number;
}) {
  await rpc("mcp_issue_tokens", {
    p_connection_id: input.connectionId,
    p_access_hash: input.accessHash,
    p_access_ttl_seconds: input.accessTtlSeconds,
    p_refresh_hash: input.refreshHash,
    p_refresh_ttl_seconds: input.refreshTtlSeconds,
  });
}

export async function refreshTokens(input: {
  refreshHash: string;
  clientId: string;
  newAccessHash: string;
  accessTtlSeconds: number;
  newRefreshHash: string;
  refreshTtlSeconds: number;
}): Promise<string | null> {
  const result = await rpc<{ status: string; connectionId?: string }>("mcp_refresh_tokens", {
    p_refresh_hash: input.refreshHash,
    p_client_id: input.clientId,
    p_new_access_hash: input.newAccessHash,
    p_access_ttl_seconds: input.accessTtlSeconds,
    p_new_refresh_hash: input.newRefreshHash,
    p_refresh_ttl_seconds: input.refreshTtlSeconds,
  });
  return result?.status === "valid" ? result.connectionId ?? null : null;
}

/** The connection an access token belongs to, or null if it is unknown or expired. */
export async function touchAccessToken(accessHash: string): Promise<string | null> {
  return rpc<string | null>("mcp_touch_access_token", { p_access_hash: accessHash });
}

export type GrantResult = "granted" | "version_mismatch" | "invalid";

export async function grantEvent(input: {
  connectionId: string;
  eventId: string;
  passwordVersion: number;
  sessionTokenHash: string;
  ttlSeconds: number;
}): Promise<GrantResult> {
  const result = await rpc<{ status: GrantResult }>("mcp_grant_event", {
    p_connection_id: input.connectionId,
    p_event_id: input.eventId,
    p_password_version: input.passwordVersion,
    p_session_token_hash: input.sessionTokenHash,
    p_ttl_seconds: input.ttlSeconds,
  });
  return result?.status ?? "invalid";
}

export type McpCreateResult =
  | { status: "created"; payload: ControllerEvent }
  | { status: "login_taken" };

export async function createEventForConnection(input: {
  connectionId: string;
  event: unknown;
  loginName: string;
  passwordHash: string;
  sessionTokenHash: string;
  ttlSeconds: number;
}): Promise<McpCreateResult> {
  const result = await rpc<{ status: string; payload?: unknown }>("mcp_create_event", {
    p_connection_id: input.connectionId,
    p_event: input.event,
    p_login_name: input.loginName,
    p_password_hash: input.passwordHash,
    p_session_token_hash: input.sessionTokenHash,
    p_ttl_seconds: input.ttlSeconds,
  });
  if (result?.status === "login_taken") return { status: "login_taken" };
  const payload = result?.status === "created" ? normalizeControllerPayload(result.payload) : null;
  if (!payload) throw new EventAuthError("internal");
  return { status: "created", payload };
}

export async function changePasswordForConnection(input: {
  connectionId: string;
  eventId: string;
  expectedVersion: number;
  passwordHash: string;
  sessionTokenHash: string;
  ttlSeconds: number;
}): Promise<"changed" | "version_mismatch" | "not_found"> {
  const result = await rpc<{ status: string }>("mcp_change_password", {
    p_connection_id: input.connectionId,
    p_event_id: input.eventId,
    p_expected_version: input.expectedVersion,
    p_password_hash: input.passwordHash,
    p_session_token_hash: input.sessionTokenHash,
    p_ttl_seconds: input.ttlSeconds,
  });
  if (result?.status === "changed") return "changed";
  if (result?.status === "version_mismatch") return "version_mismatch";
  if (result?.status === "not_found") return "not_found";
  throw new EventAuthError("internal");
}

export async function touchConnectionEvent(
  connectionId: string,
  eventId: string,
  ttlSeconds: number,
): Promise<boolean> {
  return Boolean(
    await rpc<boolean>("mcp_touch_event", {
      p_connection_id: connectionId,
      p_event_id: eventId,
      p_ttl_seconds: ttlSeconds,
    }),
  );
}

export type ConnectionEvent = {
  eventId: string;
  name: string;
  date: string;
  status: string;
  loginName: string;
};

export async function listConnectionEvents(connectionId: string): Promise<ConnectionEvent[]> {
  return (
    (await rpc<ConnectionEvent[] | null>("mcp_connection_events", {
      p_connection_id: connectionId,
    })) ?? []
  );
}

export async function revokeConnectionEvent(connectionId: string, eventId: string) {
  return Boolean(
    await rpc<boolean>("mcp_revoke_event", {
      p_connection_id: connectionId,
      p_event_id: eventId,
    }),
  );
}
