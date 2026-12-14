// @vitest-environment node
import { createHash, randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createMigratedDatabase, one, type TestDatabase } from "@/test/pg";
import { createPgSupabaseClient } from "@/test/pg-supabase";

/*
 * The MCP connector end to end, against the real migrations: OAuth registration,
 * the Connect page's submit, the token endpoint, and every group of tools
 * called through the actual /api/mcp route.
 */

let db: TestDatabase;
let client: SupabaseClient | null = null;

vi.mock("@/lib/server/supabase-admin", () => ({
  supabaseAdmin: () => {
    if (!client) throw new Error("test database not ready");
    return client;
  },
  isEventStoreConfigured: () => true,
  resetSupabaseAdmin: () => {},
}));

const cookieJar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (cookieJar.has(name) ? { name, value: cookieJar.get(name)! } : undefined),
    getAll: () => [...cookieJar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => cookieJar.set(name, value),
    delete: (name: string) => cookieJar.delete(name),
  }),
}));

const mcpRoute = await import("@/app/api/mcp/route");
const { POST: registerRoute } = await import("@/app/api/oauth/register/route");
const { POST: authorizeRoute } = await import("@/app/api/oauth/authorize/route");
const { POST: tokenRoute } = await import("@/app/api/oauth/token/route");
const { GET: asMetadata } = await import("@/app/api/oauth/metadata/authorization-server/route");
const { GET: prMetadata } = await import("@/app/api/oauth/metadata/protected-resource/route");
const { POST: createRoute } = await import("@/app/api/event-auth/create/route");
const eventRoute = await import("@/app/api/events/[eventId]/route");
const { makeEvent } = await import("@/lib/event-factory");

const ORIGIN = "http://localhost";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

beforeAll(async () => {
  db = await createMigratedDatabase();
  client = createPgSupabaseClient(db);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec(
    `truncate public.events, public.event_auth_attempts, public.mcp_oauth_clients cascade;`,
  );
  cookieJar.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.9", ...headers },
    body: JSON.stringify(body),
  });
}

function form(url: string, fields: Record<string, string>) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function registerClient() {
  const response = await registerRoute(
    post(`${ORIGIN}/api/oauth/register`, { client_name: "Claude", redirect_uris: [REDIRECT] }),
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { client_id: string }).client_id;
}

async function authorize(clientId: string, events: { loginName: string; password: string }[] = []) {
  const { verifier, challenge } = pkce();
  const response = await authorizeRoute(
    post(`${ORIGIN}/api/oauth/authorize`, {
      clientId,
      redirectUri: REDIRECT,
      codeChallenge: challenge,
      codeChallengeMethod: "S256",
      state: "xyz",
      events,
    }),
  );
  return { response, body: (await response.json()) as Record<string, unknown>, verifier };
}

async function exchange(clientId: string, code: string, verifier: string) {
  return tokenRoute(
    form(`${ORIGIN}/api/oauth/token`, {
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      redirect_uri: REDIRECT,
      code_verifier: verifier,
    }),
  );
}

/** A full connection: register, Connect, exchange. Returns the bearer token. */
async function connect(events: { loginName: string; password: string }[] = []) {
  const clientId = await registerClient();
  const { body, verifier } = await authorize(clientId, events);
  const redirect = new URL(body.redirectTo as string);
  expect(redirect.searchParams.get("state")).toBe("xyz");
  const response = await exchange(clientId, redirect.searchParams.get("code")!, verifier);
  expect(response.status).toBe(200);
  const tokens = (await response.json()) as { access_token: string; refresh_token: string };
  return { clientId, ...tokens };
}

let rpcId = 0;
async function rpc(token: string | null, method: string, params: unknown = {}) {
  return mcpRoute.POST(
    post(
      `${ORIGIN}/api/mcp`,
      { jsonrpc: "2.0", id: ++rpcId, method, params },
      {
        Accept: "application/json, text/event-stream",
        "Mcp-Protocol-Version": "2025-06-18",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    ),
  );
}

type ToolOutcome = { ok: boolean; text: string; data: Record<string, unknown> };

async function call(token: string, name: string, args: Record<string, unknown> = {}): Promise<ToolOutcome> {
  const response = await rpc(token, "tools/call", { name, arguments: args });
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    result?: { content: { text: string }[]; isError?: boolean };
    error?: { message: string };
  };
  if (body.error) return { ok: false, text: body.error.message, data: {} };
  const text = body.result!.content[0].text;
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text);
  } catch {
    // An error message, not JSON.
  }
  return { ok: !body.result!.isError, text, data };
}

async function callOk(token: string, name: string, args: Record<string, unknown> = {}) {
  const outcome = await call(token, name, args);
  if (!outcome.ok) throw new Error(`${name} failed: ${outcome.text}`);
  return outcome.data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** An event made the website's way, by its own create endpoint. */
async function websiteEvent(name: string, loginName: string, password = "secret") {
  const event = makeEvent(name);
  const response = await createRoute(
    post(`${ORIGIN}/api/event-auth/create`, { loginName, password, event }),
  );
  expect(response.status).toBe(201);
  for (const cookie of (response as unknown as { cookies: { getAll(): { name: string; value: string }[] } }).cookies.getAll()) {
    cookieJar.set(cookie.name, cookie.value);
  }
  return event.id;
}

describe("OAuth", () => {
  it("publishes discovery metadata", async () => {
    const as = (await (await asMetadata(new Request(`${ORIGIN}/x`))).json()) as Record<string, unknown>;
    expect(as).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/api/oauth/token`,
      registration_endpoint: `${ORIGIN}/api/oauth/register`,
      code_challenge_methods_supported: ["S256"],
    });
    const pr = (await (await prMetadata(new Request(`${ORIGIN}/x`))).json()) as Record<string, unknown>;
    expect(pr).toMatchObject({ resource: `${ORIGIN}/api/mcp`, authorization_servers: [ORIGIN] });
  });

  it("answers an unauthenticated MCP request with a 401 pointing at the metadata", async () => {
    const response = await rpc(null, "tools/list");
    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toContain(
      `resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource"`,
    );
    expect((await rpc("tma_not-a-real-token", "tools/list")).status).toBe(401);
  });

  it("refuses redirect URIs that are not https or loopback", async () => {
    const response = await registerRoute(
      post(`${ORIGIN}/api/oauth/register`, { redirect_uris: ["http://evil.example/cb"] }),
    );
    expect(response.status).toBe(400);
  });

  it("refuses an unregistered redirect URI on the Connect submit", async () => {
    const clientId = await registerClient();
    const response = await authorizeRoute(
      post(`${ORIGIN}/api/oauth/authorize`, {
        clientId,
        redirectUri: "https://evil.example/cb",
        codeChallenge: pkce().challenge,
        codeChallengeMethod: "S256",
        events: [],
      }),
    );
    expect(response.status).toBe(400);
  });

  it("binds codes to PKCE and uses each code once", async () => {
    const clientId = await registerClient();
    const { body, verifier } = await authorize(clientId);
    const code = new URL(body.redirectTo as string).searchParams.get("code")!;

    expect((await exchange(clientId, code, pkce().verifier)).status).toBe(400);
    // The failed attempt consumed it, so even the right verifier is refused now.
    expect((await exchange(clientId, code, verifier)).status).toBe(400);
  });

  it("rotates refresh tokens", async () => {
    const { clientId, refresh_token } = await connect();
    const refresh = (token: string) =>
      tokenRoute(form(`${ORIGIN}/api/oauth/token`, { grant_type: "refresh_token", client_id: clientId, refresh_token: token }));

    const first = await refresh(refresh_token);
    expect(first.status).toBe(200);
    const next = (await first.json()) as { access_token: string };
    expect((await call(next.access_token, "list_events")).ok).toBe(true);

    expect((await refresh(refresh_token)).status).toBe(400);
  });

  it("checks every event on the Connect page before creating anything", async () => {
    await websiteEvent("Spring summit", "spring-summit");
    const clientId = await registerClient();
    const { response, body } = await authorize(clientId, [
      { loginName: "spring-summit", password: "secret" },
      { loginName: "spring-summit", password: "wrong!" },
    ]);
    expect(response.status).toBe(401);
    expect(body.index).toBe(1);
    const connections = await one<{ count: number }>(db, "select count(*)::int as count from public.mcp_connections");
    expect(connections?.count).toBe(0);
  });

  it("signs in to events listed on the Connect page", async () => {
    const eventId = await websiteEvent("Spring summit", "spring-summit");
    const { access_token } = await connect([{ loginName: "Spring-Summit ", password: "secret" }]);
    const list = await callOk(access_token, "list_events");
    expect(list.events).toEqual([
      expect.objectContaining({ eventId, loginName: "spring-summit", name: "Spring summit" }),
    ]);
  });
});

describe("accounts", () => {
  it("lists all tools", async () => {
    const { access_token } = await connect();
    const response = await rpc(access_token, "tools/list");
    const body = (await response.json()) as { result: { tools: { name: string }[] } };
    expect(body.result.tools.map((tool) => tool.name).sort()).toEqual(
      [
        "add_panel", "add_panelist", "add_speaker", "adjust_time", "change_password",
        "check_login_name", "create_event", "create_invite_link", "delete_event", "end_event",
        "get_event", "get_share_links", "get_timer_status", "import_events_csv", "jump_to",
        "list_events", "move_agenda_item", "next_agenda_item", "next_part", "pause_timer",
        "previous_part", "remove_agenda_item", "remove_panelist", "reset_current",
        "revoke_invite_link", "set_agenda", "set_sound", "sign_in", "sign_out",
        "start_event", "start_timer", "update_agenda_item", "update_event", "update_panelist",
      ].sort(),
    );
  });

  it("checks login names", async () => {
    await websiteEvent("Spring summit", "spring-summit");
    const { access_token } = await connect();
    expect(await callOk(access_token, "check_login_name", { loginName: "Spring Summit 2027" })).toMatchObject({
      loginName: "spring-summit-2027",
      valid: true,
      available: true,
    });
    expect(await callOk(access_token, "check_login_name", { loginName: "spring-summit" })).toMatchObject({
      available: false,
    });
  });

  it("creates an event with a full agenda and can open it in the browser", async () => {
    const { access_token } = await connect();
    const created = await callOk(access_token, "create_event", {
      name: "Leadership Night",
      date: "2027-03-14",
      loginName: "leadership-night",
      password: "leadership-night",
      agenda: [
        { type: "speaker", name: "Ana", minutes: 8 },
        {
          type: "panel",
          host: "Ben",
          defaultPanelistMinutes: 4,
          panelists: [{ name: "Cy" }, { name: "Di", minutes: 6 }],
        },
      ],
    });
    expect(created).toMatchObject({
      created: true,
      name: "Leadership Night",
      date: "2027-03-14",
      loginName: "leadership-night",
      status: "draft",
      plannedMinutes: 18,
    });
    expect(created.links.speakerViewUrl).toMatch(/^http:\/\/localhost\/live\/[0-9a-f-]{36}$/);
    expect(created.links.zoomCode).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    expect(created.agenda[1]).toMatchObject({
      kind: "panel",
      host: "Ben",
      totalMinutes: 10,
      panelists: [
        expect.objectContaining({ name: "Cy", minutes: 4, partNumber: 2 }),
        expect.objectContaining({ name: "Di", minutes: 6, partNumber: 3 }),
      ],
    });

    // The same login name and password open it on the website.
    const { POST: loginRoute } = await import("@/app/api/event-auth/login/route");
    const login = await loginRoute(post(`${ORIGIN}/api/event-auth/login`, { loginName: "leadership-night", password: "leadership-night" }));
    expect(login.status).toBe(200);

    const taken = await call(access_token, "create_event", { name: "Again", loginName: "leadership-night", password: "secret" });
    expect(taken.ok).toBe(false);
    expect(taken.text).toContain("already used");
  });

  it("refuses events this connection is not signed in to, until sign_in", async () => {
    const eventId = await websiteEvent("Spring summit", "spring-summit");
    const { access_token } = await connect();

    const denied = await call(access_token, "get_event", { event: eventId });
    expect(denied.ok).toBe(false);
    expect((await call(access_token, "get_event", { event: "spring-summit" })).ok).toBe(false);

    expect((await call(access_token, "sign_in", { loginName: "spring-summit", password: "nope!!" })).ok).toBe(false);
    const signedIn = await callOk(access_token, "sign_in", { loginName: "spring-summit", password: "secret" });
    expect(signedIn).toMatchObject({ signedIn: true, eventId });
    expect((await callOk(access_token, "get_event", { event: "spring-summit" })).eventId).toBe(eventId);

    await callOk(access_token, "sign_out", { event: "spring-summit" });
    expect((await call(access_token, "get_event", { event: eventId })).ok).toBe(false);
  });

  it("changes the password, signing out everyone else but keeping this connection", async () => {
    const eventId = await websiteEvent("Spring summit", "spring-summit");
    const first = await connect([{ loginName: "spring-summit", password: "secret" }]);
    const second = await connect([{ loginName: "spring-summit", password: "secret" }]);

    expect((await call(first.access_token, "change_password", { event: eventId, currentPassword: "wrong!", newPassword: "fresh-pass" })).ok).toBe(false);
    await callOk(first.access_token, "change_password", { event: eventId, currentPassword: "secret", newPassword: "fresh-pass" });

    expect((await call(first.access_token, "get_event", { event: eventId })).ok).toBe(true);
    expect((await call(second.access_token, "get_event", { event: eventId })).ok).toBe(false);
    // The website's browser session is gone too.
    const browser = await eventRoute.GET(new Request(`${ORIGIN}/api/events/${eventId}`), { params: Promise.resolve({ eventId }) });
    expect(browser.status).toBe(401);
  });

  it("imports events from CSV", async () => {
    const { access_token } = await connect();
    const csv = [
      "event_name,event_date,item_order,item_type,speaker_name,duration_minutes,panel_host,panel_total_minutes,speaker_default_minutes,speaker_minutes",
      "Kickoff,2027-01-10,1,single,Ana,10,,,,",
      "Kickoff,2027-01-10,2,panel,Bo,,Host,20,5,7",
      "Kickoff,2027-01-10,2,panel,Cy,,Host,20,5,",
      "Wrap,2027-01-11,1,single,Di,5,,,,",
    ].join("\n");
    const result = await callOk(access_token, "import_events_csv", {
      csv,
      password: "shared-pass",
      loginNames: { Kickoff: "kickoff-2027", Wrap: "wrap-2027" },
    });
    expect(result.created.map((event: { loginName: string }) => event.loginName)).toEqual(["kickoff-2027", "wrap-2027"]);
    const kickoff = await callOk(access_token, "get_event", { event: "kickoff-2027" });
    expect(kickoff.agenda[1].panelists.map((p: { minutes: number }) => p.minutes)).toEqual([7, 5]);
  });

  it("deletes an event only with its exact name", async () => {
    const { access_token } = await connect();
    const { eventId } = await callOk(access_token, "create_event", { name: "Temp", loginName: "temp-event", password: "temp-event" });
    expect((await call(access_token, "delete_event", { event: eventId, confirmName: "temp" })).ok).toBe(false);
    expect(await callOk(access_token, "delete_event", { event: eventId, confirmName: "Temp" })).toMatchObject({ deleted: true });
    expect((await callOk(access_token, "list_events")).events).toEqual([]);
  });
});

describe("agenda and live timer", () => {
  async function setup() {
    const { access_token } = await connect();
    const created = await callOk(access_token, "create_event", {
      name: "Show",
      loginName: "show-night",
      password: "show-night",
      agenda: [{ type: "speaker", name: "Ana", minutes: 5 }],
    });
    return { token: access_token, eventId: created.eventId as string };
  }

  it("edits the agenda", async () => {
    const { token, eventId } = await setup();
    let event = await callOk(token, "add_panel", {
      event: eventId,
      host: "Host",
      panelists: [{ name: "Bo", minutes: 3 }, { name: "Cy", minutes: 3 }],
      totalMinutes: 8,
    });
    event = await callOk(token, "add_speaker", { event: eventId, name: "Opener", minutes: 2, position: 1 });
    expect(event.agenda.map((item: { speaker?: string; kind: string }) => item.speaker ?? item.kind)).toEqual(["Opener", "Ana", "panel"]);

    const panel = event.agenda[2];
    event = await callOk(token, "add_panelist", { event: eventId, itemId: panel.itemId, name: "Di", position: 1 });
    expect(event.agenda[2].panelists.map((p: { name: string }) => p.name)).toEqual(["Di", "Bo", "Cy"]);
    expect(event.agenda[2].panelists[0].minutes).toBe(5);

    const bo = event.agenda[2].panelists[1];
    event = await callOk(token, "update_panelist", { event: eventId, itemId: panel.itemId, panelistId: bo.panelistId, name: "Bob", minutes: 4.5, chime: false, toPosition: 3 });
    expect(event.agenda[2].panelists.at(-1)).toMatchObject({ name: "Bob", minutes: 4.5, chime: false });

    event = await callOk(token, "update_agenda_item", { event: eventId, itemId: panel.itemId, host: null, panelChime: true, totalMinutes: 12 });
    expect(event.agenda[2]).toMatchObject({ host: null, panelChime: true, totalMinutes: 12 });

    const ana = event.agenda[1];
    event = await callOk(token, "update_agenda_item", { event: eventId, itemId: ana.itemId, speakerName: "Ana B", minutes: 6 });
    expect(event.agenda[1]).toMatchObject({ speaker: "Ana B", minutes: 6 });
    expect((await call(token, "update_agenda_item", { event: eventId, itemId: ana.itemId, host: "x" })).ok).toBe(false);

    event = await callOk(token, "move_agenda_item", { event: eventId, itemId: ana.itemId, toPosition: 3 });
    expect(event.agenda[2].itemId).toBe(ana.itemId);

    event = await callOk(token, "remove_panelist", { event: eventId, itemId: panel.itemId, panelistId: bo.panelistId });
    event = await callOk(token, "remove_agenda_item", { event: eventId, itemId: event.agenda[0].itemId });
    expect(event.agenda).toHaveLength(2);
    // A draft's timer always sits at the top of the agenda.
    expect(event.timer.currentPart).toMatchObject({ number: 1 });

    event = await callOk(token, "update_event", { event: eventId, name: "Show 2", date: "2027-05-01", hostTransitionMinutes: 2 });
    expect(event).toMatchObject({ name: "Show 2", date: "2027-05-01", hostTransitionMinutes: 2 });

    event = await callOk(token, "set_agenda", { event: eventId, agenda: [{ type: "speaker", name: "Solo", minutes: 1 }] });
    expect(event.agenda).toHaveLength(1);
  });

  it("runs the show", async () => {
    const { token, eventId } = await setup();
    await callOk(token, "add_panel", { event: eventId, panelists: [{ name: "Bo", minutes: 3 }, { name: "Cy", minutes: 3 }] });
    await callOk(token, "add_speaker", { event: eventId, name: "Closer", minutes: 2 });

    let timer = await callOk(token, "start_event", { event: eventId });
    expect(timer).toMatchObject({ eventStatus: "live", currentPart: { number: 1, speaker: "Ana" }, speakerTimer: { status: "ready" } });

    timer = await callOk(token, "start_timer", { event: eventId });
    expect(timer.speakerTimer.status).toBe("running");
    timer = await callOk(token, "adjust_time", { event: eventId, seconds: 60 });
    expect(timer.speakerTimer.remainingSeconds).toBeGreaterThanOrEqual(359);
    timer = await callOk(token, "pause_timer", { event: eventId });
    expect(timer.speakerTimer.status).toBe("paused");

    timer = await callOk(token, "next_part", { event: eventId });
    expect(timer).toMatchObject({ currentPart: { number: 2, speaker: "Bo", kind: "panel" }, panelTimer: { status: "ready" } });
    timer = await callOk(token, "start_timer", { event: eventId });
    expect(timer.panelTimer.status).toBe("running");
    timer = await callOk(token, "adjust_time", { event: eventId, seconds: -30, target: "panel" });
    expect(timer.panelTimer.remainingSeconds).toBeLessThanOrEqual(330);

    // Live: the part on stage and the past are locked; upcoming parts are not.
    const event = await callOk(token, "get_event", { event: eventId });
    const panel = event.agenda[1];
    expect((await call(token, "remove_agenda_item", { event: eventId, itemId: panel.itemId })).ok).toBe(false);
    expect((await call(token, "remove_agenda_item", { event: eventId, itemId: event.agenda[0].itemId })).ok).toBe(false);
    expect((await call(token, "update_panelist", { event: eventId, itemId: panel.itemId, panelistId: panel.panelists[0].panelistId, minutes: 9 })).ok).toBe(false);
    await callOk(token, "update_panelist", { event: eventId, itemId: panel.itemId, panelistId: panel.panelists[1].panelistId, minutes: 4 });
    const added = await callOk(token, "add_speaker", { event: eventId, name: "Late add", minutes: 1, position: 3 });
    expect(added.timer.currentPart).toMatchObject({ number: 2, speaker: "Bo" });
    expect((await call(token, "set_agenda", { event: eventId, agenda: [{ type: "speaker", name: "x", minutes: 1 }] })).ok).toBe(false);

    timer = await callOk(token, "next_agenda_item", { event: eventId });
    expect(timer.currentPart).toMatchObject({ speaker: "Late add" });
    timer = await callOk(token, "previous_part", { event: eventId });
    expect(timer.currentPart).toMatchObject({ speaker: "Cy" });
    timer = await callOk(token, "jump_to", { event: eventId, partNumber: 1 });
    expect(timer.currentPart.speaker).toBe("Ana");
    timer = await callOk(token, "reset_current", { event: eventId });
    expect(timer.speakerTimer).toMatchObject({ status: "paused", remainingSeconds: 300 });

    timer = await callOk(token, "set_sound", { event: eventId, enabled: false });
    expect(timer.soundEnabled).toBe(false);

    timer = await callOk(token, "end_event", { event: eventId });
    expect(timer).toMatchObject({ eventStatus: "completed", speakerTimer: { status: "ended" }, projectedFinish: null });
    expect((await call(token, "start_timer", { event: eventId })).ok).toBe(false);
  });

  it("acts on the latest state when another device saved first", async () => {
    const { token, eventId } = await setup();
    // The website renames the event behind the connector's back.
    const { loadControllerEvent } = await import("@/lib/server/event-store");
    const current = (await loadControllerEvent(eventId))!;
    const { toDatabaseEvent, eventPayloadSchema } = await import("@/lib/event-auth/event-payload");
    const { replaceControllerEvent } = await import("@/lib/server/event-store");
    await replaceControllerEvent(eventId, current.version, toDatabaseEvent(eventPayloadSchema.parse({ ...current.event, name: "Renamed" })));

    const event = await callOk(token, "add_speaker", { event: eventId, name: "Bo", minutes: 1 });
    expect(event.name).toBe("Renamed");
    expect(event.agenda).toHaveLength(2);
  });

  it("returns share links and invite links", async () => {
    const { token, eventId } = await setup();
    const links = await callOk(token, "get_share_links", { event: eventId });
    expect(links.speakerViewUrl).toMatch(/\/live\//);
    expect(links.zoomCode).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    expect(links.controlRoomUrl).toBe(`${ORIGIN}/events/${eventId}`);

    const invite = await callOk(token, "create_invite_link", { event: eventId });
    expect(invite.inviteUrl).toMatch(/^http:\/\/localhost\/invite#/);
    expect(await callOk(token, "revoke_invite_link", { event: eventId, inviteId: invite.inviteId })).toEqual({ revoked: true });
    expect((await call(token, "revoke_invite_link", { event: eventId, inviteId: invite.inviteId })).ok).toBe(false);
  });
});
