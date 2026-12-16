"use client";

import { useQuery } from "convex/react";
import { useState, type FormEvent } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { addDays, loanRangeError, MAX_DAYS_AHEAD, MAX_LOAN_DAYS, rangesOverlap } from "@/convex/lib/dates";
import { formatRange } from "@/lib/format";
import { Button, Field, inputClass } from "./ui";

/**
 * Date-range picker for a borrow request. Uses the same rule function as the
 * server so the user sees the same message before submitting.
 */
export function RequestForm({
  toolId,
  today,
  busy,
  onSubmit,
  onCancel,
}: {
  toolId: Id<"tools"> | null;
  today: string;
  busy: boolean;
  onSubmit: (range: { startDate: string; endDate: string }) => void;
  onCancel: () => void;
}) {
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(addDays(today, 1));
  const [submitted, setSubmitted] = useState(false);
  // Captured once per open dialog; the server re-checks against its own clock.
  const [openedAt] = useState(Date.now);

  // Dates only (no ids or names), so borrowers can pick free days up front.
  const booked = useQuery(api.tools.bookedRanges, toolId ? { toolId } : "skip");
  const upcoming = booked?.filter((range) => range.endDate >= today) ?? [];

  const error =
    loanRangeError(startDate, endDate, openedAt) ??
    (upcoming.some((range) => rangesOverlap(range, { startDate, endDate }))
      ? "Those dates overlap a booking. Pick free days."
      : null);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (error === null) onSubmit({ startDate, endDate });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      {upcoming.length > 0 && (
        <div className="rounded-md bg-warn-soft px-3 py-2 text-sm text-warn">
          <p className="font-medium">Already booked</p>
          <ul className="mt-0.5 list-inside list-disc">
            {upcoming.map((range) => (
              <li key={range.startDate}>{formatRange(range.startDate, range.endDate)}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label="From" htmlFor="start-date">
          <input
            id="start-date"
            type="date"
            className={inputClass}
            value={startDate}
            min={today}
            max={addDays(today, MAX_DAYS_AHEAD)}
            onChange={(e) => {
              setStartDate(e.target.value);
              if (e.target.value > endDate) setEndDate(e.target.value);
            }}
          />
        </Field>
        <Field label="Until (inclusive)" htmlFor="end-date">
          <input
            id="end-date"
            type="date"
            className={inputClass}
            value={endDate}
            min={startDate || today}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </Field>
      </div>
      <p className={`text-xs ${submitted && error ? "text-danger" : "text-muted"}`} role={error ? "alert" : undefined}>
        {submitted && error
          ? error
          : `Up to ${MAX_LOAN_DAYS} days. The owner will approve or decline your request.`}
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={busy}>
          Send request
        </Button>
      </div>
    </form>
  );
}
