import { flattenSegments } from "@/lib/format";
import { readTimerClock } from "@/lib/timer-clock";
import type { AgendaItem, RuntimeState, Speaker, TimerEvent, TimerSegment } from "@/lib/types";

/*
 * The live-timer rules, shared by every surface that runs a show.
 *
 * The control room and the MCP connector both drive an event through these
 * functions, so a "start", "skip" or "add a minute" means exactly the same thing
 * whether an operator pressed the button or asked Claude to. Every function here
 * is pure: it takes the event as it stands and returns the event as it should be
 * saved, leaving persistence and concurrency to the caller.
 */

export function panelistTimingIsLocked(
  flatSpeakerIndex: number,
  currentSegmentIndex: number,
) {
  return flatSpeakerIndex <= currentSegmentIndex;
}

/** Host transitions happen between agenda items, never between panelists. */
export function remainingHostTransitionSeconds(
  agenda: AgendaItem[],
  currentAgendaItemId: string,
  secondsPerTransition: number,
) {
  const currentIndex = agenda.findIndex((item) => item.id === currentAgendaItemId);
  if (currentIndex < 0) return 0;
  return Math.max(0, agenda.length - currentIndex - 1) * Math.max(0, secondsPerTransition);
}

export function speakerPatchForItem(
  item: AgendaItem,
  speakerId: string,
  patch: Partial<Speaker>,
): Partial<AgendaItem> {
  return {
    speakers: item.speakers.map((speaker) =>
      speaker.id === speakerId ? { ...speaker, ...patch } : speaker,
    ),
    ...(item.kind === "single" && typeof patch.durationSeconds === "number"
      ? { durationSeconds: patch.durationSeconds }
      : {}),
  };
}

export function speakerTimerTogglePatch({
  runtime,
  speakerDuration,
  panelDuration,
  isPanel,
  now = Date.now(),
}: {
  runtime: RuntimeState;
  speakerDuration: number;
  panelDuration: number;
  isPanel: boolean;
  now?: number;
}): Partial<RuntimeState> {
  if (runtime.status === "running") {
    return {
      status: "paused",
      remainingSeconds: readTimerClock(
        runtime.status,
        runtime.endsAt,
        runtime.remainingSeconds,
        now,
      ).remainingSeconds,
      endsAt: null,
    };
  }

  const speakerSeconds =
    runtime.status === "ended" ? speakerDuration : runtime.remainingSeconds;
  const patch: Partial<RuntimeState> = {
    status: "running",
    remainingSeconds: speakerSeconds,
    endsAt: now + speakerSeconds * 1000,
  };

  if (isPanel && runtime.panelStatus !== "running") {
    const panelSeconds =
      runtime.panelStatus === "ended"
        ? panelDuration
        : runtime.panelRemainingSeconds ?? panelDuration;
    patch.panelStatus = "running";
    patch.panelRemainingSeconds = panelSeconds;
    patch.panelEndsAt = now + panelSeconds * 1000;
  }

  return patch;
}

export function panelTimerTogglePatch({
  runtime,
  panelDuration,
  now = Date.now(),
}: {
  runtime: RuntimeState;
  panelDuration: number;
  now?: number;
}): Partial<RuntimeState> {
  const panelStatus = runtime.panelStatus ?? "ready";
  if (panelStatus === "running") {
    const patch: Partial<RuntimeState> = {
      panelStatus: "paused",
      panelRemainingSeconds: readTimerClock(
        panelStatus,
        runtime.panelEndsAt,
        runtime.panelRemainingSeconds ?? panelDuration,
        now,
      ).remainingSeconds,
      panelEndsAt: null,
    };

    if (runtime.status === "running") {
      patch.status = "paused";
      patch.remainingSeconds = readTimerClock(
        runtime.status,
        runtime.endsAt,
        runtime.remainingSeconds,
        now,
      ).remainingSeconds;
      patch.endsAt = null;
    }

    return patch;
  }

  const panelSeconds =
    panelStatus === "ended"
      ? panelDuration
      : runtime.panelRemainingSeconds ?? panelDuration;
  return {
    panelStatus: "running",
    panelRemainingSeconds: panelSeconds,
    panelEndsAt: now + panelSeconds * 1000,
  };
}

/** Where the show is: the current part, its agenda item, and the parts around it. */
export type TimerPosition = {
  segments: TimerSegment[];
  segmentIndex: number;
  current: TimerSegment;
  currentAgendaIndex: number;
  currentItem: AgendaItem;
  isPanel: boolean;
};

export function timerPosition(event: TimerEvent): TimerPosition {
  const segments = flattenSegments(event);
  const segmentIndex = Math.max(0, Math.min(event.runtime.segmentIndex, segments.length - 1));
  const current = segments[segmentIndex];
  const currentAgendaIndex = Math.max(
    0,
    event.agenda.findIndex((item) => item.id === current.agendaItemId),
  );
  const currentItem = event.agenda[currentAgendaIndex];
  return {
    segments,
    segmentIndex,
    current,
    currentAgendaIndex,
    currentItem,
    isPanel: currentItem.kind === "panel",
  };
}

function withRuntime(
  event: TimerEvent,
  patch: Partial<RuntimeState>,
  now: number,
  eventPatch?: Partial<TimerEvent>,
): TimerEvent {
  return {
    ...event,
    ...eventPatch,
    runtime: { ...event.runtime, ...patch, updatedAt: now },
  };
}

/** Play or pause the current speaker. Starting also starts a panel's total. */
export function toggleSpeakerTimer(event: TimerEvent, now = Date.now()): TimerEvent {
  const { current, currentItem, isPanel } = timerPosition(event);
  const wasRunning = event.runtime.status === "running";
  return withRuntime(
    event,
    speakerTimerTogglePatch({
      runtime: event.runtime,
      speakerDuration: current.durationSeconds,
      panelDuration: currentItem.durationSeconds,
      isPanel,
      now,
    }),
    now,
    wasRunning ? undefined : { status: "live" },
  );
}

/** Play or pause a panel's overall clock. Pausing it also pauses the speaker. */
export function togglePanelTimer(event: TimerEvent, now = Date.now()): TimerEvent {
  const { currentItem } = timerPosition(event);
  const wasRunning = event.runtime.panelStatus === "running";
  return withRuntime(
    event,
    panelTimerTogglePatch({
      runtime: event.runtime,
      panelDuration: currentItem.durationSeconds,
      now,
    }),
    now,
    wasRunning ? undefined : { status: "live" },
  );
}

/**
 * Move to another part. The speaker timer always lands paused so the
 * operator decides when the next person actually begins, but a panel total
 * that is already running keeps running — the room's overall clock does not
 * stop just because the microphone changed hands.
 */
export function jumpToSegment(
  event: TimerEvent,
  targetIndex: number,
  now = Date.now(),
): TimerEvent {
  const { segments, currentItem } = timerPosition(event);
  const runtime = event.runtime;
  const safeIndex = Math.max(0, Math.min(segments.length - 1, targetIndex));
  const target = segments[safeIndex];
  const targetItem = event.agenda.find((item) => item.id === target.agendaItemId);
  if (!targetItem) return event;
  const stayingInPanel = targetItem.id === currentItem.id && targetItem.kind === "panel";

  return withRuntime(
    event,
    {
      status: "paused",
      segmentIndex: safeIndex,
      remainingSeconds: target.durationSeconds,
      endsAt: null,
      panelStatus:
        targetItem.kind !== "panel"
          ? null
          : stayingInPanel
            ? runtime.panelStatus ?? "ready"
            : "ready",
      panelRemainingSeconds:
        targetItem.kind !== "panel"
          ? null
          : stayingInPanel
            ? readTimerClock(
                runtime.panelStatus ?? undefined,
                runtime.panelEndsAt,
                runtime.panelRemainingSeconds ?? currentItem.durationSeconds,
                now,
              ).remainingSeconds
            : targetItem.durationSeconds,
      panelEndsAt:
        targetItem.kind === "panel" && stayingInPanel ? runtime.panelEndsAt ?? null : null,
    },
    now,
  );
}

/** Add (positive) or remove (negative) seconds from the speaker or panel clock. */
export function adjustTimer(
  event: TimerEvent,
  seconds: number,
  panel = false,
  now = Date.now(),
): TimerEvent {
  const runtime = event.runtime;
  if (panel) {
    const adjusted =
      readTimerClock(
        runtime.panelStatus ?? undefined,
        runtime.panelEndsAt,
        runtime.panelRemainingSeconds,
        now,
      ).remainingSeconds + seconds;
    return withRuntime(
      event,
      {
        panelRemainingSeconds: adjusted,
        panelEndsAt: runtime.panelStatus === "running" ? now + adjusted * 1000 : null,
      },
      now,
    );
  }
  const adjusted =
    readTimerClock(runtime.status, runtime.endsAt, runtime.remainingSeconds, now)
      .remainingSeconds + seconds;
  return withRuntime(
    event,
    {
      remainingSeconds: adjusted,
      endsAt: runtime.status === "running" ? now + adjusted * 1000 : null,
    },
    now,
  );
}

/** Put the current part (and its panel total) back to its full time, paused. */
export function resetCurrentSegment(event: TimerEvent, now = Date.now()): TimerEvent {
  const { current, currentItem, isPanel } = timerPosition(event);
  return withRuntime(
    event,
    {
      status: "paused",
      remainingSeconds: current.durationSeconds,
      endsAt: null,
      panelStatus: isPanel ? "ready" : null,
      panelRemainingSeconds: isPanel ? currentItem.durationSeconds : null,
      panelEndsAt: null,
    },
    now,
  );
}

/** Stop every clock and mark the event completed. */
export function endEventRun(event: TimerEvent, now = Date.now()): TimerEvent {
  const { isPanel } = timerPosition(event);
  return withRuntime(
    event,
    {
      status: "ended",
      remainingSeconds: 0,
      endsAt: null,
      panelStatus: isPanel ? "ended" : null,
      panelRemainingSeconds: isPanel ? 0 : null,
      panelEndsAt: null,
    },
    now,
    { status: "completed" },
  );
}

/** Go live from the top of the agenda, with the first part ready to start. */
export function startEventRun(event: TimerEvent, now = Date.now()): TimerEvent {
  const { segments } = timerPosition(event);
  const firstItem = event.agenda[0];
  const firstSegment = segments[0];
  return withRuntime(
    event,
    {
      status: "ready",
      segmentIndex: 0,
      remainingSeconds: firstSegment.durationSeconds,
      endsAt: null,
      panelStatus: firstItem.kind === "panel" ? "ready" : null,
      panelRemainingSeconds: firstItem.kind === "panel" ? firstItem.durationSeconds : null,
      panelEndsAt: null,
    },
    now,
    { status: "live" },
  );
}
