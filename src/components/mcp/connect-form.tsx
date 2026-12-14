"use client";

import { useId, useState } from "react";
import { AlertCircle, Link2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { normalizeLoginName } from "@/lib/event-auth/login-name";

/*
 * Connecting is one tap. Signing in to events here is optional: the connector
 * can also sign in or create events later, from the chat.
 */

type Row = { key: number; loginName: string; password: string };

export function ConnectForm({
  clientId,
  clientName,
  redirectHost,
  redirectUri,
  codeChallenge,
  state,
}: {
  clientId: string;
  clientName: string;
  redirectHost: string;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
}) {
  const idPrefix = useId();
  const [rows, setRows] = useState<Row[]>([]);
  const [nextKey, setNextKey] = useState(1);
  const [error, setError] = useState<{ message: string; index?: number } | null>(null);
  const [busy, setBusy] = useState(false);

  function addRow() {
    setRows((current) => [...current, { key: nextKey, loginName: "", password: "" }]);
    setNextKey((key) => key + 1);
  }

  function updateRow(key: number, patch: Partial<Row>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  async function connect() {
    setError(null);
    const events = rows
      .filter((row) => row.loginName.trim() || row.password)
      .map((row) => ({ loginName: normalizeLoginName(row.loginName), password: row.password }));
    const incomplete = events.findIndex((row) => !row.loginName || !row.password);
    if (incomplete >= 0) {
      setError({ message: "Enter both the login name and password, or remove the event.", index: incomplete });
      return;
    }

    setBusy(true);
    try {
      const response = await fetch("/api/oauth/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId,
          redirectUri,
          codeChallenge,
          codeChallengeMethod: "S256",
          state,
          events,
        }),
      });
      const body = (await response.json()) as { redirectTo?: string; message?: string; index?: number };
      if (!response.ok || !body.redirectTo) {
        setError({ message: body.message ?? "Couldn’t connect. Try again.", index: body.index });
        setBusy(false);
        return;
      }
      window.location.assign(body.redirectTo);
    } catch {
      setError({ message: "Couldn’t reach Timer. Check your connection and try again." });
      setBusy(false);
    }
  }

  return (
    <Card className="mt-12 grid gap-5 p-6">
      <div className="grid justify-items-center gap-2 text-center">
        <span className="grid size-12 place-items-center rounded-full bg-violet/10 text-violet">
          <Link2 size={22} aria-hidden />
        </span>
        <h1 className="text-[24px] font-semibold tracking-[-0.04em]">Connect {clientName}</h1>
        <p className="text-[14px] leading-relaxed text-text-muted">
          {clientName} at <strong className="font-semibold text-ink">{redirectHost}</strong> wants to
          run your Timer events for you: build agendas, run the live timer, and share the speaker
          view and Zoom code.
        </p>
      </div>

      <form onSubmit={(event) => event.preventDefault()} noValidate className="grid gap-3">
        <p className="text-[13px] leading-relaxed text-text-muted">
          It can only open events you sign in to. Add them now, or sign in or create events later
          from the chat.
        </p>

        <MotionList rows={rows}>
          {(row, index) => (
            <fieldset
              className={
                "grid gap-2 rounded-[18px] border p-3 " +
                (error?.index === index ? "border-over/60" : "border-ink/8")
              }
            >
              <legend className="sr-only">Event {index + 1}</legend>
              <Input
                id={`${idPrefix}-login-${row.key}`}
                label="Event login name"
                value={row.loginName}
                disabled={busy}
                autoComplete="username"
                onValueChange={(value) => updateRow(row.key, { loginName: value.toLowerCase() })}
              />
              <Input
                id={`${idPrefix}-password-${row.key}`}
                label="Event password"
                type="password"
                value={row.password}
                disabled={busy}
                autoComplete="current-password"
                onValueChange={(value) => updateRow(row.key, { password: value })}
              />
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                className="justify-self-end"
                onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}
              >
                <Trash2 size={15} aria-hidden />
                Remove
              </Button>
            </fieldset>
          )}
        </MotionList>

        <Button type="button" variant="ghost" disabled={busy || rows.length >= 20} onClick={addRow}>
          <Plus size={16} aria-hidden />
          {rows.length ? "Add another event" : "Sign in to an event (optional)"}
        </Button>

        <div aria-live="polite">
          {error && (
            <p className="flex items-center gap-1.5 text-[13px] font-medium text-over">
              <AlertCircle size={13} aria-hidden />
              {error.index !== undefined && rows.length > 1 ? `Event ${error.index + 1}: ` : ""}
              {error.message}
            </p>
          )}
        </div>

        <Button type="button" variant="primary" disabled={busy} onClick={() => void connect()}>
          {busy ? "Connecting…" : "Connect"}
        </Button>
        <p className="text-center text-[12px] text-text-subtle">
          You’ll go back to {redirectHost}. Event access lasts 30 days from last use, and changing
          an event’s password removes it.
        </p>
      </form>
    </Card>
  );
}

function MotionList({
  rows,
  children,
}: {
  rows: Row[];
  children: (row: Row, index: number) => React.ReactNode;
}) {
  return (
    <div className="grid gap-3">
      {rows.map((row, index) => (
        <div
          key={row.key}
          className="animate-in fade-in slide-in-from-top-1 duration-200 motion-reduce:animate-none"
        >
          {children(row, index)}
        </div>
      ))}
    </div>
  );
}
