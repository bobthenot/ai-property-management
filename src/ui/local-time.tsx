"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** Renders an instant in the viewer's own locale and time zone. */
export function LocalTime({ iso, style = "datetime" }: { iso: string; style?: "datetime" | "date" }) {
  const formatted = useSyncExternalStore(
    subscribe,
    () =>
      new Intl.DateTimeFormat(undefined, style === "date" ? { dateStyle: "medium" } : { dateStyle: "medium", timeStyle: "short" }).format(
        new Date(iso),
      ),
    () => `${iso.slice(0, 16).replace("T", " ")} UTC`,
  );
  return <time dateTime={iso}>{formatted}</time>;
}
