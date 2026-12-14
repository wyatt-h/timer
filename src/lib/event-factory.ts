import type { AgendaItem, TimerEvent } from "@/lib/types";

/*
 * How a new event and agenda item are built. Shared by the browser (event
 * builder, CSV import, control room) and the server (MCP connector), so it
 * carries no "use client" directive.
 */

/**
 * Every id here is persisted into a `uuid` column, so the fallback is v4-shaped
 * too rather than a timestamp string the database would refuse.
 */
function makeId() {
  const source: Crypto | undefined = typeof crypto === "undefined" ? undefined : crypto;
  if (source?.randomUUID) return source.randomUUID();
  const bytes = new Uint8Array(16);
  if (source?.getRandomValues) {
    source.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function makeAgendaItem(kind: "single" | "panel" = "single"): AgendaItem {
  const id = makeId();
  return {
    id,
    kind,
    durationSeconds: kind === "panel" ? 20 * 60 : 10 * 60,
    speakerDefaultSeconds: kind === "panel" ? 5 * 60 : undefined,
    speakers:
      kind === "panel"
        ? [
            { id: makeId(), name: "First panelist", durationSeconds: 5 * 60 },
            { id: makeId(), name: "Second panelist", durationSeconds: 5 * 60 },
          ]
        : [{ id: makeId(), name: "", durationSeconds: 10 * 60 }],
  };
}

export function makeEvent(name = "Untitled event"): TimerEvent {
  const first = makeAgendaItem();
  return {
    id: makeId(),
    name,
    date: new Date().toISOString().slice(0, 10),
    status: "draft",
    viewerToken: makeId(),
    hostTransitionSeconds: 60,
    agenda: [first],
    runtime: {
      status: "ready",
      segmentIndex: 0,
      remainingSeconds: first.durationSeconds,
      endsAt: null,
      panelStatus: null,
      panelRemainingSeconds: null,
      panelEndsAt: null,
      soundEnabled: true,
      updatedAt: Date.now(),
    },
    createdAt: Date.now(),
  };
}
