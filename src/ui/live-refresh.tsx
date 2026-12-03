"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { apiRequest } from "./api-client";

/**
 * Database-backed collaboration (contract §3 "Initial sync"): poll a cheap
 * change cursor while the tab is visible, and on focus; when it moves,
 * re-render the server components. Realtime can replace the polling later;
 * the database stays the source of truth either way.
 */
export function LiveRefresh({
  cursorUrl,
  initialCursor,
  intervalMs = 10_000,
}: {
  cursorUrl: string;
  initialCursor: number;
  intervalMs?: number;
}) {
  const router = useRouter();
  const cursor = useRef(initialCursor);
  const [state, setState] = useState<"live" | "paused" | "error">("live");
  const [checkedAt, setCheckedAt] = useState<string | null>(null);

  useEffect(() => {
    cursor.current = initialCursor;
  }, [initialCursor]);

  useEffect(() => {
    let inFlight = false;
    async function check() {
      if (document.visibilityState !== "visible") {
        setState("paused");
        return;
      }
      if (inFlight) return;
      inFlight = true;
      const result = await apiRequest<{ cursor: number }>(cursorUrl);
      inFlight = false;
      if (!result.ok) {
        setState("error");
        if (result.status === 401 || result.status === 404) router.refresh();
        return;
      }
      setState("live");
      setCheckedAt(new Date().toLocaleTimeString());
      if (result.data.cursor !== cursor.current) {
        cursor.current = result.data.cursor;
        router.refresh();
      }
    }
    const timer = window.setInterval(check, intervalMs);
    const onVisible = () => void check();
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [cursorUrl, intervalMs, router]);

  const text =
    state === "live"
      ? `Shared record · checked ${checkedAt ?? "just now"}`
      : state === "paused"
        ? "Shared record · updates paused while hidden"
        : "Shared record · could not check for updates";
  return (
    <span className="live-status" role="status" aria-live="polite">
      <span className="live-dot" data-state={state} aria-hidden="true" />
      {text}
    </span>
  );
}
