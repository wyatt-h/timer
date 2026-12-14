import "server-only";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { parseEventCsv } from "@/lib/csv";
import { EventAuthError, messageForCode } from "@/lib/event-auth/errors";
import { eventPayloadSchema, toDatabaseEvent } from "@/lib/event-auth/event-payload";
import { loginNameProblem, normalizeLoginName, suggestLoginName } from "@/lib/event-auth/login-name";
import { passwordProblem } from "@/lib/event-auth/password-rules";
import type { ControllerEvent } from "@/lib/event-auth/types";
import {
  AgendaEditError,
  assertTimingEditable,
  editAgenda,
  findItem,
  insertAt,
  makePanelItem,
  makeSpeakerItem,
  minutesToSeconds,
  moveTo,
  readyRuntime,
} from "@/lib/mcp/agenda-ops";
import { eventView, linksView, timerStatus } from "@/lib/mcp/event-view";
import {
  createEventInvite,
  deleteControllerEvent,
  findAccessByEventId,
  findAccessByLoginName,
  loadControllerEvent,
  replaceControllerEvent,
  revokeEventInvite,
} from "@/lib/server/event-store";
import { signConnectionInToEvent } from "@/lib/server/mcp-oauth";
import {
  changePasswordForConnection,
  createEventForConnection,
  listConnectionEvents,
  revokeConnectionEvent,
  touchConnectionEvent,
} from "@/lib/server/mcp-store";
import { hashSecret, verifySecret } from "@/lib/server/password";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import {
  SESSION_TTL_SECONDS,
  hashSessionToken,
  makeSessionToken,
} from "@/lib/server/session";
import { makeEvent } from "@/lib/event-factory";
import {
  adjustTimer,
  endEventRun,
  jumpToSegment,
  resetCurrentSegment,
  startEventRun,
  timerPosition,
  togglePanelTimer,
  toggleSpeakerTimer,
} from "@/lib/timer-actions";
import type { TimerEvent } from "@/lib/types";
import { makeZoomToken } from "@/lib/zoom/token";

/*
 * The Timer MCP server: every control-room and event-builder action, as tools.
 *
 * One server is built per request (the transport is stateless), bound to the
 * connection the bearer token proved. Each tool that touches an event first
 * proves the connection holds a live session for it, then reads the event,
 * applies the change with the same functions the website uses, and saves with
 * the version it read. If another device saved in between, the change is
 * re-applied on top of what that device saved, so a timer action always acts on
 * the current state rather than a stale copy.
 */

const INVITE_TTL_SECONDS = 24 * 60 * 60;
const MAX_SAVE_ATTEMPTS = 4;

class ToolError extends Error {}

export type McpContext = {
  connectionId: string;
  origin: string;
  request: Request;
};

type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

function ok(value: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

function failure(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/** Turns anything thrown by a tool into a message Claude can act on. */
async function run(action: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return ok(await action());
  } catch (error) {
    if (error instanceof ToolError || error instanceof AgendaEditError) return failure(error.message);
    if (error instanceof EventAuthError) {
      if (error.code === "rate_limited") {
        return failure(`Too many attempts. Try again in about ${Math.ceil((error.retryAfterSeconds ?? 60) / 60)} minutes.`);
      }
      return failure(messageForCode(error.code));
    }
    console.error("[mcp] tool failed", error);
    return failure("Something went wrong on the Timer server. Try again.");
  }
}

const eventRef = z
  .string()
  .min(1)
  .describe("The event: its eventId, or its login name. list_events shows both.");

const positiveMinutes = z.number().positive().max(1440);

export function buildMcpServer(context: McpContext) {
  const { connectionId, origin, request } = context;
  const server = new McpServer(
    { name: "timer", version: "1.0.0", title: "Timer" },
    {
      instructions: [
        "Timer runs event agendas with a live countdown for single speakers and multi-speaker panels.",
        "An event is opened with its own lowercase login name and password; there are no user accounts.",
        "Start with list_events to see the events this connection can open. To open another, use sign_in.",
        "To create an event, propose a login name built from the event name (lowercase letters, numbers, single dashes),",
        "check it with check_login_name, and suggest using that same event code as the password too, as the website does",
        "(easiest to share and remember). Confirm the login name and password with the user before calling create_event.",
        "Durations are in minutes. Agenda items and panelists are addressed by the ids get_event returns.",
        "Live timer tools act on the event's current state; get_timer_status reads the clocks.",
        "The speaker view link is read-only and safe to share with speakers; the Zoom code pairs the Timer Zoom App.",
      ].join(" "),
    },
  );

  /* ------------------------------------------------------------------ access */

  async function resolveEventId(ref: string) {
    const trimmed = ref.trim();
    if (z.uuid().safeParse(trimmed).success) return trimmed;
    const loginName = normalizeLoginName(trimmed);
    const events = await listConnectionEvents(connectionId);
    const match = events.find((event) => event.loginName === loginName);
    if (!match) {
      throw new ToolError(
        `This connection isn't signed in to an event called "${trimmed}". Use list_events to see what it can open, or sign_in with the event's login name and password.`,
      );
    }
    return match.eventId;
  }

  async function requireEvent(ref: string) {
    const eventId = await resolveEventId(ref);
    if (!(await touchConnectionEvent(connectionId, eventId, SESSION_TTL_SECONDS))) {
      throw new ToolError(
        "This connection is no longer signed in to that event (the sign-in expired or the password changed). Use sign_in with its login name and password.",
      );
    }
    return eventId;
  }

  async function load(eventId: string): Promise<ControllerEvent> {
    const payload = await loadControllerEvent(eventId);
    if (!payload) throw new ToolError("That event no longer exists.");
    return payload;
  }

  /** Read, change, save; re-applied on top of another device's save if one lands first. */
  async function mutate(
    ref: string,
    change: (event: TimerEvent, now: number) => TimerEvent,
  ): Promise<ControllerEvent> {
    const eventId = await requireEvent(ref);
    let payload = await load(eventId);
    for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt += 1) {
      const next = change(payload.event, Date.now());
      const parsed = eventPayloadSchema.safeParse(next);
      if (!parsed.success) {
        throw new ToolError(`That change isn't valid: ${parsed.error.issues[0]?.message ?? "check the values"}.`);
      }
      const result = await replaceControllerEvent(eventId, payload.version, toDatabaseEvent(parsed.data));
      if (result.status === "updated") return result.payload;
      if (result.status === "not_found") throw new ToolError("That event no longer exists.");
      payload = result.payload;
    }
    throw new ToolError("The event kept changing on another device. Try again in a moment.");
  }

  const view = (payload: ControllerEvent) => eventView(payload, origin);
  const timerView = (payload: ControllerEvent) => ({
    eventId: payload.event.id,
    name: payload.event.name,
    ...timerStatus(payload.event),
  });

  /* ---------------------------------------------------------------- accounts */

  server.registerTool(
    "list_events",
    {
      title: "List events",
      description: "Lists the events this connection is signed in to, with their eventId and login name.",
      annotations: { readOnlyHint: true },
    },
    async () =>
      run(async () => {
        const events = await listConnectionEvents(connectionId);
        return {
          events,
          note: events.length
            ? undefined
            : "No events yet. Use sign_in to open an existing event, or create_event to make one.",
        };
      }),
  );

  server.registerTool(
    "check_login_name",
    {
      title: "Check a login name",
      description:
        "Checks whether an event login name is valid and free. Pass a proposed login name, or an event title to turn into one.",
      inputSchema: { loginName: z.string().min(1).max(200) },
      annotations: { readOnlyHint: true },
    },
    async ({ loginName }) =>
      run(async () => {
        const candidate = loginNameProblem(loginName) ? suggestLoginName(loginName) : normalizeLoginName(loginName);
        const problem = loginNameProblem(candidate);
        if (problem) return { loginName: candidate, valid: false, available: false, problem };
        await enforceRateLimit("name_check", connectionId, request);
        const taken = Boolean(await findAccessByLoginName(candidate));
        return {
          loginName: candidate,
          valid: true,
          available: !taken,
          ...(taken ? { suggestion: "Try adding the year or a place, e.g. " + `${candidate}-${new Date().getFullYear()}` } : {}),
        };
      }),
  );

  const speakerInput = z.object({
    type: z.literal("speaker"),
    name: z.string().max(160).describe("Speaker name"),
    minutes: positiveMinutes,
  });
  const panelInput = z.object({
    type: z.literal("panel"),
    host: z.string().max(120).optional().describe("Who runs the panel (not timed)"),
    totalMinutes: positiveMinutes.optional().describe("Whole-panel time. Defaults to the panelists' total."),
    defaultPanelistMinutes: positiveMinutes.optional().describe("Defaults to 5"),
    panelists: z
      .array(z.object({ name: z.string().max(160), minutes: positiveMinutes.optional() }))
      .min(1)
      .max(200),
  });
  const agendaInput = z.array(z.discriminatedUnion("type", [speakerInput, panelInput])).min(1).max(500);

  function buildAgenda(items: z.infer<typeof agendaInput>) {
    return items.map((item) =>
      item.type === "speaker"
        ? makeSpeakerItem(item.name, item.minutes)
        : makePanelItem(item),
    );
  }

  function checkCredentials(loginName: string, password: string) {
    const name = normalizeLoginName(loginName);
    const nameProblem = loginNameProblem(name);
    if (nameProblem) throw new ToolError(`Login name: ${nameProblem}`);
    const pwProblem = passwordProblem(password);
    if (pwProblem) throw new ToolError(`Password: ${pwProblem}`);
    return name;
  }

  async function createOne(input: {
    event: TimerEvent;
    loginName: string;
    password: string;
  }) {
    const loginName = checkCredentials(input.loginName, input.password);
    await enforceRateLimit("create", loginName, request);
    const event = { ...input.event, zoomToken: input.event.zoomToken ?? makeZoomToken() };
    const parsed = eventPayloadSchema.safeParse(event);
    if (!parsed.success) {
      throw new ToolError(`That event isn't valid: ${parsed.error.issues[0]?.message ?? "check the values"}.`);
    }
    const result = await createEventForConnection({
      connectionId,
      event: toDatabaseEvent(parsed.data),
      loginName,
      passwordHash: await hashSecret(input.password),
      sessionTokenHash: hashSessionToken(makeSessionToken()),
      ttlSeconds: SESSION_TTL_SECONDS,
    });
    if (result.status === "login_taken") {
      throw new ToolError(`The login name "${loginName}" is already used. Choose a different one.`);
    }
    return result.payload;
  }

  server.registerTool(
    "create_event",
    {
      title: "Create an event",
      description:
        "Creates a new event with its own login name and password, optionally with a full agenda, and signs this connection in to it. Confirm the login name and password with the user first.",
      inputSchema: {
        name: z.string().trim().min(1).max(120),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD; defaults to today"),
        loginName: z.string().min(1).max(120).describe("Lowercase letters, numbers and single dashes"),
        password: z.string().min(6).max(128).describe("At least 6 characters"),
        hostTransitionMinutes: z.number().min(0).max(60).optional().describe("Planning allowance between agenda items; defaults to 1"),
        agenda: agendaInput.optional().describe("Defaults to one 10-minute speaker"),
      },
    },
    async (input) =>
      run(async () => {
        const event = makeEvent(input.name.trim());
        if (input.date) event.date = input.date;
        if (input.hostTransitionMinutes !== undefined) {
          event.hostTransitionSeconds = Math.round(input.hostTransitionMinutes * 60);
        }
        if (input.agenda) {
          event.agenda = buildAgenda(input.agenda);
          event.runtime = readyRuntime(event);
        }
        const payload = await createOne({ event, loginName: input.loginName, password: input.password });
        return { created: true, ...view(payload) };
      }),
  );

  server.registerTool(
    "import_events_csv",
    {
      title: "Import events from CSV",
      description:
        "Creates one or more events from CSV text in the website's import format (columns: event_name, event_date, item_order, item_type, speaker_name, duration_minutes, panel_host, panel_total_minutes, speaker_default_minutes, speaker_minutes). Every event needs its own login name; they share one password.",
      inputSchema: {
        csv: z.string().min(1).max(500_000),
        password: z.string().min(6).max(128),
        loginNames: z
          .record(z.string(), z.string())
          .describe("Map of event_name in the CSV to the login name for that event"),
      },
    },
    async ({ csv, password, loginNames }) =>
      run(async () => {
        let events: TimerEvent[];
        try {
          events = parseEventCsv(csv);
        } catch (error) {
          throw new ToolError(error instanceof Error ? error.message : "The CSV could not be read.");
        }
        const missing = events.filter((event) => !loginNames[event.name]).map((event) => event.name);
        if (missing.length) throw new ToolError(`Give a login name for: ${missing.join(", ")}.`);
        for (const event of events) checkCredentials(loginNames[event.name], password);

        const created = [];
        for (const event of events) {
          try {
            const payload = await createOne({ event, loginName: loginNames[event.name], password });
            created.push({ name: event.name, eventId: payload.event.id, loginName: payload.loginName });
          } catch (error) {
            const reason = error instanceof ToolError ? error.message : "it could not be saved";
            return { created, failed: { name: event.name, reason }, notCreated: events.slice(created.length + 1).map((e) => e.name) };
          }
        }
        return { created };
      }),
  );

  server.registerTool(
    "sign_in",
    {
      title: "Sign in to an event",
      description:
        "Opens an existing event with its login name and password, so this connection can work on it for the next 30 days of use.",
      inputSchema: {
        loginName: z.string().min(1).max(200),
        password: z.string().min(1).max(512),
      },
    },
    async ({ loginName, password }) =>
      run(async () => {
        const { eventId } = await signConnectionInToEvent({ connectionId, loginName, password, request });
        return { signedIn: true, ...view(await load(eventId)) };
      }),
  );

  server.registerTool(
    "sign_out",
    {
      title: "Sign out of an event",
      description: "Removes an event from this connection. The event itself is not changed.",
      inputSchema: { event: eventRef },
      annotations: { destructiveHint: false },
    },
    async ({ event }) =>
      run(async () => {
        const eventId = await resolveEventId(event);
        const removed = await revokeConnectionEvent(connectionId, eventId);
        return { signedOut: removed };
      }),
  );

  server.registerTool(
    "change_password",
    {
      title: "Change an event's password",
      description:
        "Sets a new password for an event. Every other device and connection signed in to it is signed out; this connection stays signed in.",
      inputSchema: {
        event: eventRef,
        currentPassword: z.string().min(1).max(512),
        newPassword: z.string().min(6).max(128),
      },
      annotations: { destructiveHint: true },
    },
    async ({ event, currentPassword, newPassword }) =>
      run(async () => {
        const problem = passwordProblem(newPassword);
        if (problem) throw new ToolError(`New password: ${problem}`);
        const eventId = await requireEvent(event);
        const access = await findAccessByEventId(eventId);
        if (!access) throw new ToolError("That event no longer exists.");
        await enforceRateLimit("login", access.login_name, request);
        if (!(await verifySecret(currentPassword, access.password_hash))) {
          throw new ToolError("The current password is wrong.");
        }
        const result = await changePasswordForConnection({
          connectionId,
          eventId,
          expectedVersion: access.password_version,
          passwordHash: await hashSecret(newPassword),
          sessionTokenHash: hashSessionToken(makeSessionToken()),
          ttlSeconds: SESSION_TTL_SECONDS,
        });
        if (result === "version_mismatch") throw new ToolError("The password was just changed somewhere else. Sign in again.");
        if (result === "not_found") throw new ToolError("That event no longer exists.");
        return { changed: true, note: "Other devices and connections were signed out of this event." };
      }),
  );

  /* ------------------------------------------------------------------ events */

  server.registerTool(
    "get_event",
    {
      title: "Get an event",
      description:
        "Everything about an event: details, the full agenda with ids, the live timer, the speaker view link and the Zoom code.",
      inputSchema: { event: eventRef },
      annotations: { readOnlyHint: true },
    },
    async ({ event }) => run(async () => view(await load(await requireEvent(event)))),
  );

  server.registerTool(
    "update_event",
    {
      title: "Update event details",
      description: "Changes an event's name, date or the planning allowance between agenda items.",
      inputSchema: {
        event: eventRef,
        name: z.string().trim().min(1).max(120).optional(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        hostTransitionMinutes: z.number().min(0).max(60).optional(),
      },
    },
    async ({ event, name, date, hostTransitionMinutes }) =>
      run(async () =>
        view(
          await mutate(event, (current) => ({
            ...current,
            ...(name !== undefined ? { name } : {}),
            ...(date !== undefined ? { date } : {}),
            ...(hostTransitionMinutes !== undefined
              ? { hostTransitionSeconds: Math.round(hostTransitionMinutes * 60) }
              : {}),
          })),
        ),
      ),
  );

  server.registerTool(
    "delete_event",
    {
      title: "Delete an event",
      description:
        "Permanently deletes an event, its agenda and every sign-in to it. This cannot be undone; confirm with the user first.",
      inputSchema: {
        event: eventRef,
        confirmName: z.string().describe("The event's exact name, as a confirmation"),
      },
      annotations: { destructiveHint: true },
    },
    async ({ event, confirmName }) =>
      run(async () => {
        const eventId = await requireEvent(event);
        const payload = await load(eventId);
        if (payload.event.name.trim() !== confirmName.trim()) {
          throw new ToolError(`confirmName must be the event's exact name: "${payload.event.name}".`);
        }
        if (!(await deleteControllerEvent(eventId))) throw new ToolError("That event no longer exists.");
        return { deleted: true, name: payload.event.name };
      }),
  );

  /* ------------------------------------------------------------------ agenda */

  server.registerTool(
    "add_speaker",
    {
      title: "Add a speaker",
      description: "Adds a single-speaker agenda item.",
      inputSchema: {
        event: eventRef,
        name: z.string().max(160),
        minutes: positiveMinutes,
        position: z.number().int().min(1).optional().describe("1-based agenda position; defaults to the end"),
      },
    },
    async ({ event, name, minutes, position }) =>
      run(async () =>
        view(
          await mutate(event, (current, now) =>
            editAgenda(current, (agenda) => insertAt(agenda, makeSpeakerItem(name, minutes), position), now),
          ),
        ),
      ),
  );

  server.registerTool(
    "add_panel",
    {
      title: "Add a panel",
      description:
        "Adds a panel: several panelists who each get their own time, inside an overall panel time.",
      inputSchema: {
        event: eventRef,
        panelists: panelInput.shape.panelists,
        host: panelInput.shape.host,
        totalMinutes: panelInput.shape.totalMinutes,
        defaultPanelistMinutes: panelInput.shape.defaultPanelistMinutes,
        position: z.number().int().min(1).optional().describe("1-based agenda position; defaults to the end"),
      },
    },
    async ({ event, position, ...panel }) =>
      run(async () =>
        view(
          await mutate(event, (current, now) =>
            editAgenda(current, (agenda) => insertAt(agenda, makePanelItem(panel), position), now),
          ),
        ),
      ),
  );

  server.registerTool(
    "set_agenda",
    {
      title: "Replace the agenda",
      description:
        "Replaces an event's whole agenda in one step. Only for events that are not live; the timer goes back to the first item.",
      inputSchema: { event: eventRef, agenda: agendaInput },
    },
    async ({ event, agenda }) =>
      run(async () =>
        view(
          await mutate(event, (current, now) => {
            if (current.status === "live") {
              throw new ToolError("This event is live. Change upcoming items one at a time instead, or end the event first.");
            }
            return editAgenda(current, () => buildAgenda(agenda), now);
          }),
        ),
      ),
  );

  server.registerTool(
    "update_agenda_item",
    {
      title: "Update an agenda item",
      description:
        "Changes a speaker item (speaker name, minutes, chime) or a panel (host, total minutes, default panelist minutes, panel chime).",
      inputSchema: {
        event: eventRef,
        itemId: z.string(),
        speakerName: z.string().max(160).optional().describe("Speaker items only"),
        minutes: positiveMinutes.optional().describe("Speaker items only"),
        chime: z.boolean().optional().describe("Speaker items: the end chime (on by default)"),
        host: z.string().max(120).nullable().optional().describe("Panels only; null removes the host"),
        totalMinutes: positiveMinutes.optional().describe("Panels only"),
        defaultPanelistMinutes: positiveMinutes.optional().describe("Panels only"),
        panelChime: z.boolean().optional().describe("Panels only: chime when the whole panel's time ends (off by default)"),
      },
    },
    async ({ event, itemId, ...patch }) =>
      run(async () =>
        view(
          await mutate(event, (current, now) => {
            const { item } = findItem(current, itemId);
            const isPanel = item.kind === "panel";
            const speakerOnly = [patch.speakerName, patch.minutes, patch.chime].some((v) => v !== undefined);
            const panelOnly = [patch.host, patch.totalMinutes, patch.defaultPanelistMinutes, patch.panelChime].some((v) => v !== undefined);
            if (isPanel && speakerOnly) throw new ToolError("That's a panel. Use update_panelist for a panelist, or host/totalMinutes/defaultPanelistMinutes/panelChime.");
            if (!isPanel && panelOnly) throw new ToolError("That's a single-speaker item. Use speakerName, minutes or chime.");
            if (patch.minutes !== undefined) assertTimingEditable(current, item.id);
            if (patch.totalMinutes !== undefined && item.speakers[0]) assertTimingEditable(current, item.speakers[0].id);

            const updated = { ...item };
            if (!isPanel) {
              const speaker = { ...item.speakers[0] };
              if (patch.speakerName !== undefined) speaker.name = patch.speakerName.trim();
              if (patch.minutes !== undefined) {
                speaker.durationSeconds = minutesToSeconds(patch.minutes);
                updated.durationSeconds = speaker.durationSeconds;
              }
              if (patch.chime !== undefined) speaker.soundMuted = patch.chime ? undefined : true;
              updated.speakers = [speaker];
            } else {
              if (patch.host !== undefined) updated.host = patch.host?.trim() || undefined;
              if (patch.totalMinutes !== undefined) updated.durationSeconds = minutesToSeconds(patch.totalMinutes);
              if (patch.defaultPanelistMinutes !== undefined) {
                updated.speakerDefaultSeconds = minutesToSeconds(patch.defaultPanelistMinutes);
              }
              if (patch.panelChime !== undefined) updated.soundMuted = !patch.panelChime;
            }
            return editAgenda(current, (agenda) => agenda.map((entry) => (entry.id === itemId ? updated : entry)), now);
          }),
        ),
      ),
  );

  server.registerTool(
    "remove_agenda_item",
    {
      title: "Remove an agenda item",
      description: "Removes a speaker or a whole panel from the agenda.",
      inputSchema: { event: eventRef, itemId: z.string() },
      annotations: { destructiveHint: true },
    },
    async ({ event, itemId }) =>
      run(async () =>
        view(
          await mutate(event, (current, now) => {
            findItem(current, itemId);
            return editAgenda(current, (agenda) => agenda.filter((item) => item.id !== itemId), now);
          }),
        ),
      ),
  );

  server.registerTool(
    "move_agenda_item",
    {
      title: "Move an agenda item",
      description: "Moves an agenda item to a new 1-based position.",
      inputSchema: { event: eventRef, itemId: z.string(), toPosition: z.number().int().min(1) },
    },
    async ({ event, itemId, toPosition }) =>
      run(async () =>
        view(
          await mutate(event, (current, now) => {
            const { index } = findItem(current, itemId);
            return editAgenda(current, (agenda) => moveTo(agenda, index, toPosition), now);
          }),
        ),
      ),
  );

  function panelOrThrow(current: TimerEvent, itemId: string) {
    const found = findItem(current, itemId);
    if (found.item.kind !== "panel") throw new ToolError("That agenda item is a single speaker, not a panel.");
    return found.item;
  }

  function withPanelists(current: TimerEvent, itemId: string, now: number, change: (speakers: TimerEvent["agenda"][number]["speakers"]) => TimerEvent["agenda"][number]["speakers"]) {
    const panel = panelOrThrow(current, itemId);
    const speakers = change(panel.speakers);
    if (!speakers.length) throw new ToolError("A panel needs at least one panelist. Remove the whole panel instead.");
    if (speakers.length > 200) throw new ToolError("A panel can have at most 200 panelists.");
    return editAgenda(
      current,
      (agenda) => agenda.map((item) => (item.id === itemId ? { ...item, speakers } : item)),
      now,
    );
  }

  server.registerTool(
    "add_panelist",
    {
      title: "Add a panelist",
      description: "Adds a panelist to a panel.",
      inputSchema: {
        event: eventRef,
        itemId: z.string().describe("The panel's itemId"),
        name: z.string().max(160),
        minutes: positiveMinutes.optional().describe("Defaults to the panel's default panelist time"),
        position: z.number().int().min(1).optional().describe("1-based position within the panel; defaults to last"),
      },
    },
    async ({ event, itemId, name, minutes, position }) =>
      run(async () =>
        view(
          await mutate(event, (current, now) => {
            const panel = panelOrThrow(current, itemId);
            const speaker = {
              id: crypto.randomUUID(),
              name: name.trim(),
              durationSeconds:
                minutes === undefined ? panel.speakerDefaultSeconds ?? 300 : minutesToSeconds(minutes),
            };
            return withPanelists(current, itemId, now, (speakers) => insertAt(speakers, speaker, position));
          }),
        ),
      ),
  );

  server.registerTool(
    "update_panelist",
    {
      title: "Update a panelist",
      description: "Changes a panelist's name, minutes or end chime, or moves them within the panel.",
      inputSchema: {
        event: eventRef,
        itemId: z.string().describe("The panel's itemId"),
        panelistId: z.string(),
        name: z.string().max(160).optional(),
        minutes: positiveMinutes.optional(),
        chime: z.boolean().optional(),
        toPosition: z.number().int().min(1).optional().describe("New 1-based position within the panel"),
      },
    },
    async ({ event, itemId, panelistId, name, minutes, chime, toPosition }) =>
      run(async () =>
        view(
          await mutate(event, (current, now) => {
            const panel = panelOrThrow(current, itemId);
            const index = panel.speakers.findIndex((speaker) => speaker.id === panelistId);
            if (index < 0) throw new ToolError("No panelist with that id in this panel.");
            if (minutes !== undefined) assertTimingEditable(current, panelistId);
            return withPanelists(current, itemId, now, (speakers) => {
              const updated = speakers.map((speaker) =>
                speaker.id !== panelistId
                  ? speaker
                  : {
                      ...speaker,
                      ...(name !== undefined ? { name: name.trim() } : {}),
                      ...(minutes !== undefined ? { durationSeconds: minutesToSeconds(minutes) } : {}),
                      ...(chime !== undefined ? { soundMuted: chime ? undefined : true } : {}),
                    },
              );
              return toPosition === undefined ? updated : moveTo(updated, index, toPosition);
            });
          }),
        ),
      ),
  );

  server.registerTool(
    "remove_panelist",
    {
      title: "Remove a panelist",
      description: "Removes a panelist from a panel.",
      inputSchema: { event: eventRef, itemId: z.string(), panelistId: z.string() },
      annotations: { destructiveHint: true },
    },
    async ({ event, itemId, panelistId }) =>
      run(async () =>
        view(
          await mutate(event, (current, now) => {
            const panel = panelOrThrow(current, itemId);
            if (!panel.speakers.some((speaker) => speaker.id === panelistId)) {
              throw new ToolError("No panelist with that id in this panel.");
            }
            return withPanelists(current, itemId, now, (speakers) => speakers.filter((s) => s.id !== panelistId));
          }),
        ),
      ),
  );

  /* -------------------------------------------------------------- live timer */

  server.registerTool(
    "get_timer_status",
    {
      title: "Get the live timer",
      description: "Reads the live clocks: who is on, time left (negative means overtime), what's next, and the projected finish.",
      inputSchema: { event: eventRef },
      annotations: { readOnlyHint: true },
    },
    async ({ event }) => run(async () => timerView(await load(await requireEvent(event)))),
  );

  server.registerTool(
    "start_event",
    {
      title: "Go live",
      description:
        "Puts the event live at the top of the agenda with the first part ready (not yet counting). Use start_timer to begin counting.",
      inputSchema: { event: eventRef },
    },
    async ({ event }) => run(async () => timerView(await mutate(event, (current, now) => startEventRun(current, now)))),
  );

  const target = z.enum(["speaker", "panel"]).default("speaker").describe("speaker (default) or the panel's overall clock");

  async function setRunning(ref: string, which: "speaker" | "panel", running: boolean) {
    return mutate(ref, (current, now) => {
      if (current.status === "completed") throw new ToolError("This event has ended. Use start_event to run it again from the top.");
      const { isPanel } = timerPosition(current);
      if (which === "panel" && !isPanel) throw new ToolError("The current agenda item isn't a panel.");
      const status = which === "panel" ? current.runtime.panelStatus : current.runtime.status;
      if ((status === "running") === running) return current;
      return which === "panel" ? togglePanelTimer(current, now) : toggleSpeakerTimer(current, now);
    });
  }

  server.registerTool(
    "start_timer",
    {
      title: "Start the timer",
      description: "Starts (or resumes) the speaker's countdown. Starting a panelist also starts the panel's overall clock.",
      inputSchema: { event: eventRef, target },
    },
    async ({ event, target: which }) => run(async () => timerView(await setRunning(event, which, true))),
  );

  server.registerTool(
    "pause_timer",
    {
      title: "Pause the timer",
      description: "Pauses the speaker's countdown, or the panel's overall clock (which also pauses the speaker).",
      inputSchema: { event: eventRef, target },
    },
    async ({ event, target: which }) => run(async () => timerView(await setRunning(event, which, false))),
  );

  async function jump(ref: string, pick: (current: TimerEvent) => number) {
    return mutate(ref, (current, now) => jumpToSegment(current, pick(current), now));
  }

  server.registerTool(
    "next_part",
    {
      title: "Next speaker",
      description: "Moves to the next part (the next speaker or panelist). The new part starts paused; a running panel clock keeps running within the same panel.",
      inputSchema: { event: eventRef },
    },
    async ({ event }) =>
      run(async () =>
        timerView(
          await jump(event, (current) => {
            const { segmentIndex, segments } = timerPosition(current);
            if (segmentIndex >= segments.length - 1) throw new ToolError("This is already the last part.");
            return segmentIndex + 1;
          }),
        ),
      ),
  );

  server.registerTool(
    "previous_part",
    {
      title: "Previous speaker",
      description: "Moves back to the previous part, paused.",
      inputSchema: { event: eventRef },
    },
    async ({ event }) =>
      run(async () =>
        timerView(
          await jump(event, (current) => {
            const { segmentIndex } = timerPosition(current);
            if (segmentIndex === 0) throw new ToolError("This is already the first part.");
            return segmentIndex - 1;
          }),
        ),
      ),
  );

  server.registerTool(
    "next_agenda_item",
    {
      title: "Skip to the next agenda item",
      description: "Skips the rest of the current panel (or speaker) and moves to the first part of the next agenda item.",
      inputSchema: { event: eventRef },
    },
    async ({ event }) =>
      run(async () =>
        timerView(
          await jump(event, (current) => {
            const { segments, currentAgendaIndex } = timerPosition(current);
            const nextItem = current.agenda[currentAgendaIndex + 1];
            if (!nextItem) throw new ToolError("This is already the last agenda item.");
            return segments.findIndex((segment) => segment.agendaItemId === nextItem.id);
          }),
        ),
      ),
  );

  server.registerTool(
    "jump_to",
    {
      title: "Jump to a part",
      description: "Moves to a specific part, by its partNumber from get_event, or by a panelistId or speaker itemId.",
      inputSchema: {
        event: eventRef,
        partNumber: z.number().int().min(1).optional(),
        id: z.string().optional().describe("A panelistId, or the itemId of a speaker or panel"),
      },
    },
    async ({ event, partNumber, id }) =>
      run(async () =>
        timerView(
          await jump(event, (current) => {
            const { segments } = timerPosition(current);
            if (partNumber !== undefined) {
              if (partNumber > segments.length) throw new ToolError(`There are only ${segments.length} parts.`);
              return partNumber - 1;
            }
            if (id) {
              const index = segments.findIndex((segment) => segment.id === id || segment.agendaItemId === id);
              if (index < 0) throw new ToolError("No part with that id. Call get_event to see the current ids.");
              return index;
            }
            throw new ToolError("Give a partNumber or an id.");
          }),
        ),
      ),
  );

  server.registerTool(
    "adjust_time",
    {
      title: "Add or remove time",
      description: "Adds time to (positive) or removes time from (negative) the running speaker or panel clock.",
      inputSchema: {
        event: eventRef,
        seconds: z.number().int().min(-86_400).max(86_400).refine((value) => value !== 0, "Must not be zero"),
        target,
      },
    },
    async ({ event, seconds, target: which }) =>
      run(async () =>
        timerView(
          await mutate(event, (current, now) => {
            if (which === "panel" && !timerPosition(current).isPanel) {
              throw new ToolError("The current agenda item isn't a panel.");
            }
            return adjustTimer(current, seconds, which === "panel", now);
          }),
        ),
      ),
  );

  server.registerTool(
    "reset_current",
    {
      title: "Reset the current part",
      description: "Puts the current part (and a panel's overall clock) back to its full planned time, paused.",
      inputSchema: { event: eventRef },
    },
    async ({ event }) => run(async () => timerView(await mutate(event, (current, now) => resetCurrentSegment(current, now)))),
  );

  server.registerTool(
    "end_event",
    {
      title: "End the event",
      description: "Stops every clock and marks the event completed. Confirm with the user first during a live show.",
      inputSchema: { event: eventRef },
      annotations: { destructiveHint: true },
    },
    async ({ event }) => run(async () => timerView(await mutate(event, (current, now) => endEventRun(current, now)))),
  );

  server.registerTool(
    "set_sound",
    {
      title: "Turn chimes on or off",
      description: "Turns the end-of-time chimes on or off for every speaker view and the Zoom App.",
      inputSchema: { event: eventRef, enabled: z.boolean() },
    },
    async ({ event, enabled }) =>
      run(async () =>
        timerView(
          await mutate(event, (current, now) => ({
            ...current,
            runtime: { ...current.runtime, soundEnabled: enabled, updatedAt: now },
          })),
        ),
      ),
  );

  /* ------------------------------------------------------------------- links */

  server.registerTool(
    "get_share_links",
    {
      title: "Get the speaker view link and Zoom code",
      description:
        "Returns the read-only speaker view link (safe to share with speakers and display screens), the Zoom code for the Timer Zoom App (made if the event has none yet), and the control room link.",
      inputSchema: { event: eventRef },
    },
    async ({ event }) =>
      run(async () => {
        let payload = await load(await requireEvent(event));
        if (!payload.event.zoomToken) {
          payload = await mutate(event, (current) => ({
            ...current,
            zoomToken: current.zoomToken ?? makeZoomToken(),
          }));
        }
        return {
          eventId: payload.event.id,
          name: payload.event.name,
          ...linksView(payload.event, origin),
          zoomInstructions:
            "In a Zoom meeting, open the Timer app from Apps and enter this code to show the live countdown to everyone.",
        };
      }),
  );

  server.registerTool(
    "create_invite_link",
    {
      title: "Create an invite link",
      description:
        "Creates a 24-hour link that opens the event's control room on any device without the password. It replaces any earlier invite link. Anyone with it can control the event, so share it only with co-operators.",
      inputSchema: { event: eventRef },
    },
    async ({ event }) =>
      run(async () => {
        const eventId = await requireEvent(event);
        const token = makeSessionToken();
        const invite = await createEventInvite({
          eventId,
          tokenHash: hashSessionToken(token),
          ttlSeconds: INVITE_TTL_SECONDS,
        });
        if (!invite) throw new ToolError("That event no longer exists.");
        return { inviteUrl: `${origin}/invite#${token}`, inviteId: invite.inviteId, expiresAt: invite.expiresAt };
      }),
  );

  server.registerTool(
    "revoke_invite_link",
    {
      title: "Revoke an invite link",
      description: "Stops an invite link from working. Devices that already used it stay signed in.",
      inputSchema: { event: eventRef, inviteId: z.uuid() },
    },
    async ({ event, inviteId }) =>
      run(async () => {
        const eventId = await requireEvent(event);
        const revoked = await revokeEventInvite(eventId, inviteId);
        if (!revoked) throw new ToolError("That invite link was not found, or it has already expired or been replaced.");
        return { revoked: true };
      }),
  );

  return server;
}
