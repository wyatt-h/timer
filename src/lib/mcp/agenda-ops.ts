import { flattenSegments } from "@/lib/format";
import { timerPosition } from "@/lib/timer-actions";
import type { AgendaItem, Speaker, TimerEvent } from "@/lib/types";

/*
 * Agenda edits for the MCP connector, as pure functions over an event.
 *
 * The rules follow the website. While an event is not live, the event builder
 * puts the timer back at the top of the agenda whenever the agenda is saved, so
 * these do too. While it is live, the control room only lets an operator change
 * what has not happened yet: the part on stage cannot be removed, and the timer
 * stays on whoever is speaking even if items around them move.
 */

export class AgendaEditError extends Error {}

export function minutesToSeconds(minutes: number) {
  const seconds = Math.round(minutes * 60);
  if (!Number.isFinite(seconds) || seconds < 1) {
    throw new AgendaEditError("Durations must be more than zero minutes.");
  }
  if (seconds > 86_400) throw new AgendaEditError("Durations can be at most 24 hours.");
  return seconds;
}

function newId() {
  return crypto.randomUUID();
}

export type PanelistInput = { name: string; minutes?: number };

export function makeSpeakerItem(name: string, minutes: number): AgendaItem {
  const durationSeconds = minutesToSeconds(minutes);
  return {
    id: newId(),
    kind: "single",
    durationSeconds,
    speakers: [{ id: newId(), name: name.trim(), durationSeconds }],
  };
}

export function makePanelItem(input: {
  panelists: PanelistInput[];
  defaultPanelistMinutes?: number;
  totalMinutes?: number;
  host?: string;
}): AgendaItem {
  if (!input.panelists.length) throw new AgendaEditError("A panel needs at least one panelist.");
  const defaultSeconds = minutesToSeconds(input.defaultPanelistMinutes ?? 5);
  const speakers: Speaker[] = input.panelists.map((panelist, index) => ({
    id: newId(),
    name: panelist.name.trim() || `Panelist ${index + 1}`,
    durationSeconds:
      panelist.minutes === undefined ? defaultSeconds : minutesToSeconds(panelist.minutes),
  }));
  const sum = speakers.reduce((total, speaker) => total + speaker.durationSeconds, 0);
  return {
    id: newId(),
    kind: "panel",
    durationSeconds:
      input.totalMinutes === undefined ? Math.min(sum, 86_400) : minutesToSeconds(input.totalMinutes),
    speakerDefaultSeconds: defaultSeconds,
    host: input.host?.trim() || undefined,
    speakers,
  };
}

/** The runtime the event builder writes for an event that is not live. */
export function readyRuntime(event: TimerEvent, now = Date.now()): TimerEvent["runtime"] {
  const first = event.agenda[0];
  const firstSegment = flattenSegments(event)[0];
  return {
    status: "ready",
    segmentIndex: 0,
    remainingSeconds: firstSegment.durationSeconds,
    endsAt: null,
    panelStatus: first.kind === "panel" ? "ready" : null,
    panelRemainingSeconds: first.kind === "panel" ? first.durationSeconds : null,
    panelEndsAt: null,
    soundEnabled: event.runtime.soundEnabled ?? true,
    updatedAt: now,
  };
}

/**
 * Applies an agenda change and keeps the timer consistent with it.
 */
export function editAgenda(
  event: TimerEvent,
  update: (agenda: AgendaItem[]) => AgendaItem[],
  now = Date.now(),
): TimerEvent {
  const nextAgenda = update(event.agenda.map((item) => ({ ...item, speakers: [...item.speakers] })));
  if (!nextAgenda.length) {
    throw new AgendaEditError("An event needs at least one agenda item. Add another before removing this one.");
  }
  if (nextAgenda.length > 500) throw new AgendaEditError("An event can have at most 500 agenda items.");

  if (event.status !== "live") {
    const next = { ...event, agenda: nextAgenda };
    return { ...next, runtime: readyRuntime(next, now) };
  }

  const { current, segmentIndex } = timerPosition(event);
  const before = flattenSegments(event);
  const after = flattenSegments({ ...event, agenda: nextAgenda });
  const newIndex = after.findIndex((segment) => segment.id === current.id);
  if (newIndex < 0) {
    throw new AgendaEditError(
      `${current.speaker} is on stage now, so that part can't be removed. Move to another part first.`,
    );
  }
  // What has already happened stays where it was, in the order it happened.
  const pastIds = before.slice(0, segmentIndex).map((segment) => segment.id).join(",");
  const stillPast = after.slice(0, newIndex).map((segment) => segment.id).join(",");
  if (pastIds !== stillPast) {
    throw new AgendaEditError(
      "That would change parts of the agenda that have already happened. Only upcoming parts can be added, moved or removed while the event is live.",
    );
  }
  return {
    ...event,
    agenda: nextAgenda,
    runtime: { ...event.runtime, segmentIndex: newIndex, updatedAt: now },
  };
}

export function findItem(event: TimerEvent, itemId: string) {
  const index = event.agenda.findIndex((item) => item.id === itemId);
  if (index < 0) throw new AgendaEditError("No agenda item with that id. Call get_event to see the current ids.");
  return { index, item: event.agenda[index] };
}

export function insertAt<T>(list: T[], value: T, position?: number) {
  const index = position === undefined ? list.length : Math.max(0, Math.min(list.length, position - 1));
  return [...list.slice(0, index), value, ...list.slice(index)];
}

export function moveTo<T>(list: T[], from: number, position: number) {
  const without = [...list.slice(0, from), ...list.slice(from + 1)];
  return insertAt(without, list[from], position);
}

/**
 * Planned durations of parts that have started are history, as in the control
 * room. To give the person on stage more time, adjust the running timer.
 * `segmentId` is a panelist id, or the item id of a single-speaker item.
 */
export function assertTimingEditable(event: TimerEvent, segmentId: string) {
  if (event.status !== "live") return;
  const { segments, segmentIndex } = timerPosition(event);
  const flatIndex = segments.findIndex((segment) => segment.id === segmentId);
  if (flatIndex >= 0 && flatIndex <= segmentIndex) {
    throw new AgendaEditError(
      "That part has already started, so its planned time can't change. Use adjust_time to add or remove time from the running timer.",
    );
  }
}
