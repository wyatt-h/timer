"use client";

import { Check, ChevronDown, Copy, Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/*
 * The connector address must use the same origin the server advertises in its
 * OAuth metadata (NEXT_PUBLIC_SITE_URL), or Claude refuses the connection. The
 * page origin is only a fallback for local development, filled in after mount so
 * the prerendered HTML and the first client render agree.
 */
const CONFIGURED_ORIGIN = process.env.NEXT_PUBLIC_SITE_URL;

function connectorUrl(origin: string) {
  return new URL("/api/mcp", origin).toString();
}

export function ClaudeConnectHint({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [url, setUrl] = useState(() => (CONFIGURED_ORIGIN ? connectorUrl(CONFIGURED_ORIGIN) : ""));
  const panelId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    panelRef.current?.scrollIntoView?.({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
  }, [open]);

  useEffect(() => {
    if (!url) queueMicrotask(() => setUrl(connectorUrl(window.location.origin)));
  }, [url]);

  async function copy() {
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      setCopyFailed(true);
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2400);
  }

  return (
    <div className={cn("w-full text-left", className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="mx-auto flex min-h-11 items-center gap-2 rounded-full border border-violet/15 bg-violet-soft/50 px-4 text-[13px] font-semibold text-violet-dark transition-[background-color,border-color] duration-150 hover:border-violet/30 hover:bg-violet-soft"
      >
        <Sparkles size={14} aria-hidden />
        Use Timer from Claude
        <ChevronDown
          size={14}
          aria-hidden
          className={cn("transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")}
        />
      </button>

      {open && (
        <div
          id={panelId}
          ref={panelRef}
          className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-3 rounded-[22px] border border-ink/8 bg-white/85 p-[18px] shadow-[0_22px_70px_rgba(31,26,50,0.08)] backdrop-blur-2xl animate-in fade-in slide-in-from-top-1 duration-200 motion-reduce:animate-none"
        >
          <p className="text-[13px] leading-relaxed text-text-muted">
            Add Timer to Claude as a connector, then create events, build the agenda and run the clock by chatting.
          </p>

          <div className="flex min-w-0 items-stretch gap-2">
            <code
              data-i18n-ignore
              aria-label="Connector link"
              className="flex min-h-11 min-w-0 flex-1 items-center overflow-x-auto rounded-control border border-line bg-paper px-3 font-mono text-[13px] whitespace-nowrap text-ink select-all"
            >
              {url}
            </code>
            <button
              type="button"
              onClick={copy}
              disabled={!url}
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-control bg-violet px-4 text-[13px] font-semibold text-white transition-colors duration-150 hover:bg-violet-dark disabled:opacity-45"
            >
              {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="sr-only" role="status">
            {copied ? "Connector link copied" : ""}
          </p>
          {copyFailed && (
            <p className="text-[12px] text-over" role="alert">
              This browser could not copy the link. Select it and copy it by hand.
            </p>
          )}

          <ol className="grid list-decimal gap-1 pl-5 text-[13px] leading-relaxed text-text-muted marker:text-text-subtle">
            <li>In Claude, open Settings, then Connectors.</li>
            <li>Choose Add custom connector and paste this link.</li>
            <li>Press Connect. Signing in to an event there is optional.</li>
          </ol>
        </div>
      )}
    </div>
  );
}
