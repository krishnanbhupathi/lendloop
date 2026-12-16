"use client";

import { useState, type FormEvent } from "react";
import { addDays, loanRangeError, MAX_DAYS_AHEAD, MAX_LOAN_DAYS } from "@/convex/lib/dates";
import { Button, Field, inputClass } from "./ui";

/**
 * Date-range picker for a borrow request. Uses the same rule function as the
 * server so the user sees the same message before submitting.
 */
export function RequestForm({
  today,
  busy,
  onSubmit,
  onCancel,
}: {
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

  const error = loanRangeError(startDate, endDate, openedAt);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (error === null) onSubmit({ startDate, endDate });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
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
