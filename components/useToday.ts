"use client";

import { useSyncExternalStore } from "react";
import { localToday } from "@/lib/format";

function subscribe(onChange: () => void): () => void {
  // Re-read every minute so open pages roll over at midnight.
  const id = setInterval(onChange, 60_000);
  return () => clearInterval(id);
}

/**
 * The user's local date, or null while prerendering. The date depends on the
 * visitor's clock and timezone, so it must never be baked into the static
 * shell; callers treat null as "still loading".
 */
export function useToday(): string | null {
  return useSyncExternalStore(subscribe, localToday, () => null);
}
