"use client";

import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { LEGAL } from "@/lib/legal";

/**
 * Zoom's side panel has no back button, so a legal page opened from the app's
 * panel (`?from=zoom`) offers the way back. Read after mount so the pages stay
 * static.
 */
export function BackToZoom() {
  const [fromZoom, setFromZoom] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the URL once after hydration
    setFromZoom(new URLSearchParams(window.location.search).get("from") === "zoom");
  }, []);

  if (!fromZoom) return null;
  return (
    <a
      href="/zoom"
      className="mb-6 inline-flex min-h-11 items-center gap-2 rounded-control border border-line bg-white px-4 text-[14px] font-semibold text-violet-dark transition-colors hover:bg-surface-hover"
    >
      <ArrowLeft size={15} aria-hidden />
      Back to {LEGAL.productName} for Zoom
    </a>
  );
}
