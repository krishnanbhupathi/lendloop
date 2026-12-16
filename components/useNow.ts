"use client";

import { useSyncExternalStore } from "react";

const MINUTE = 60_000;

function subscribe(onChange: () => void): () => void {
  const id = setInterval(onChange, MINUTE);
  return () => clearInterval(id);
}

// Rounded to the minute so the snapshot is stable between renders, as
// useSyncExternalStore requires; "X ago" labels don't need more precision.
function snapshot(): number {
  return Math.floor(Date.now() / MINUTE) * MINUTE;
}

/** Current time for relative labels, or null while prerendering. */
export function useNow(): number | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
