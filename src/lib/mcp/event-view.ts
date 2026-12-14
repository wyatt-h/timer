import { eventDuration, flattenSegments, formatTimer } from "@/lib/format";
import type { ControllerEvent } from "@/lib/event-auth/types";
import { readTimerClock } from "@/lib/timer-clock";
import { remainingHostTransitionSeconds, timerPosition } from "@/lib/timer-actions";
import type { TimerEvent, TimerStatus } from "@/lib/types";
import { formatZoomToken } from "@/lib/zoom/token";

/*
 * What the connector shows Claude about an event: plain field names, minutes
 * rather than seconds for plans, live clocks read at the moment of the call,
 * and the links an operator would otherwise copy out of the control room.
 */

const minutes = (seconds: number) => Math.round((seconds / 60) * 100) / 100;

function clock(status: TimerStatus | null | undefined, endsAt: number | null | undefined, stored: number | null | undefined, now: number) {
  const reading = readTimerClock(status, endsAt, stored, now);
  return {
    status: status ?? "ready",
    remaining: formatTimer(reading.remainingSeconds),
    remainingSeconds: Math.round(reading.remainingSeconds),
    overtime: reading.remainingSeconds < 0,
    autoStoppedAfterLongOvertime: reading.autoStopped,
  };
}

export function speakerViewUrl(origin: string, event: TimerEvent) {
  return `${origin}/live/${event.viewerToken}`;
}

export function timerStatus(event: TimerEvent, now = Date.now()) {
  const { segments, segmentIndex, current, currentItem, currentAgendaIndex, isPanel } =
    timerPosition(event);
  const runtime = event.runtime;
  const speaker = clock(runtime.status, runtime.endsAt, runtime.remainingSeconds, now);
  const panel = isPanel
    ? clock(
        runtime.panelStatus,
        runtime.panelEndsAt,
        runtime.panelRemainingSeconds ?? currentItem.durationSeconds,
        now,
      )
    : null;
  const remainingProgramSeconds =
    Math.max(0, speaker.remainingSeconds) +
    segments.slice(segmentIndex + 1).reduce((sum, segment) => sum + segment.durationSeconds, 0);
  const transitions = remainingHostTransitionSeconds(
    event.agenda,
    currentItem.id,
    event.hostTransitionSeconds ?? 60,
  );
  const next = segments[segmentIndex + 1];

  return {
    eventStatus: event.status,
    soundEnabled: runtime.soundEnabled ?? true,
    currentPart: {
      number: segmentIndex + 1,
      of: segments.length,
      speaker: current.speaker,
      agendaItemId: currentItem.id,
      agendaPosition: currentAgendaIndex + 1,
      kind: currentItem.kind,
      plannedMinutes: minutes(current.durationSeconds),
    },
    speakerTimer: speaker,
    panelTimer: panel && { ...panel, plannedMinutes: minutes(currentItem.durationSeconds) },
    nextPart: next ? { number: segmentIndex + 2, speaker: next.speaker } : null,
    remainingProgramMinutes: minutes(remainingProgramSeconds),
    hostTransitionAllowanceMinutes: minutes(transitions),
    projectedFinish:
      event.status === "completed"
        ? null
        : new Date(now + (remainingProgramSeconds + transitions) * 1000).toISOString(),
  };
}

export function agendaView(event: TimerEvent) {
  const segments = flattenSegments(event);
  return event.agenda.map((item, index) => {
    const base = {
      itemId: item.id,
      position: index + 1,
      kind: item.kind === "panel" ? "panel" : "speaker",
    };
    if (item.kind === "panel") {
      return {
        ...base,
        host: item.host ?? null,
        totalMinutes: minutes(item.durationSeconds),
        defaultPanelistMinutes: minutes(item.speakerDefaultSeconds ?? 300),
        // A panel's overall chime is off unless it was explicitly turned on.
        panelChime: item.soundMuted === false,
        panelists: item.speakers.map((speaker) => ({
          panelistId: speaker.id,
          partNumber: segments.findIndex((segment) => segment.id === speaker.id) + 1,
          name: speaker.name,
          minutes: minutes(speaker.durationSeconds),
          chime: !speaker.soundMuted,
        })),
      };
    }
    const speaker = item.speakers[0];
    return {
      ...base,
      partNumber: segments.findIndex((segment) => segment.id === item.id) + 1,
      speaker: speaker?.name ?? "",
      minutes: minutes(item.durationSeconds),
      chime: !speaker?.soundMuted,
    };
  });
}

export function eventView(payload: ControllerEvent, origin: string, now = Date.now()) {
  const event = payload.event;
  return {
    eventId: event.id,
    name: event.name,
    date: event.date,
    status: event.status,
    loginName: payload.loginName,
    hostTransitionMinutes: minutes(event.hostTransitionSeconds ?? 60),
    plannedMinutes: minutes(eventDuration(event)),
    links: linksView(event, origin),
    timer: timerStatus(event, now),
    agenda: agendaView(event),
  };
}

export function linksView(event: TimerEvent, origin: string) {
  return {
    speakerViewUrl: speakerViewUrl(origin, event),
    controlRoomUrl: `${origin}/events/${event.id}`,
    zoomCode: event.zoomToken ? formatZoomToken(event.zoomToken) : null,
    zoomAppUrl: `${origin}/zoom`,
  };
}
