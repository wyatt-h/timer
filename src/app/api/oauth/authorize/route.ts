import { z } from "zod";
import { EventAuthError } from "@/lib/event-auth/errors";
import {
  AUTH_CODE_TTL_SECONDS,
  grantVerifiedEvent,
  hashToken,
  makeOpaqueToken,
  verifyEventCredentials,
} from "@/lib/server/mcp-oauth";
import { createConnection, getClient } from "@/lib/server/mcp-store";
import { apiError, apiFailure, apiSuccess, readJsonBody } from "@/lib/server/respond";
import type { EventAccessRow } from "@/lib/server/event-store";

/*
 * The Connect page's submit. Every event the person listed is verified first,
 * so a typo creates nothing; only then is the connection created with its
 * single-use code, the events attached, and the browser sent back to the
 * client's registered redirect URI.
 */

const bodySchema = z.object({
  clientId: z.uuid(),
  redirectUri: z.string().min(1).max(2000),
  codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
  codeChallengeMethod: z.literal("S256"),
  state: z.string().max(2000).optional(),
  events: z
    .array(
      z.object({
        loginName: z.string().min(1).max(200),
        password: z.string().min(1).max(512),
      }),
    )
    .max(20),
});

export async function POST(request: Request) {
  try {
    const parsed = bodySchema.safeParse(await readJsonBody(request));
    if (!parsed.success) throw new EventAuthError("invalid_request");
    const input = parsed.data;

    const client = await getClient(input.clientId);
    if (!client || !client.redirectUris.includes(input.redirectUri)) {
      throw new EventAuthError("invalid_request");
    }

    const verified: EventAccessRow[] = [];
    for (const [index, entry] of input.events.entries()) {
      try {
        verified.push(await verifyEventCredentials({ ...entry, request }));
      } catch (error) {
        if (error instanceof EventAuthError && error.code === "invalid_credentials") {
          return apiFailure("invalid_credentials", { data: { index } });
        }
        throw error;
      }
    }

    const code = makeOpaqueToken("tmc");
    const connectionId = await createConnection({
      clientId: input.clientId,
      redirectUri: input.redirectUri,
      codeHash: hashToken(code),
      codeChallenge: input.codeChallenge,
      codeTtlSeconds: AUTH_CODE_TTL_SECONDS,
    });
    if (!connectionId) throw new EventAuthError("invalid_request");

    for (const access of verified) await grantVerifiedEvent(connectionId, access);

    const redirect = new URL(input.redirectUri);
    redirect.searchParams.set("code", code);
    if (input.state) redirect.searchParams.set("state", input.state);
    return apiSuccess({ redirectTo: redirect.toString() });
  } catch (error) {
    return apiError("oauth-authorize", error);
  }
}
