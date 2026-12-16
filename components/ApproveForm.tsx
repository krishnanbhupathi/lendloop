"use client";

import { useState, type FormEvent } from "react";
import { LIMITS } from "@/convex/lib/text";
import { Button, Field, inputClass } from "./ui";

/**
 * Approval with an optional pickup note. The note is shown only to this
 * borrower while the loan is out (enforced in Convex), so it must not be used
 * for anything else; the hint says what belongs in it.
 */
export function ApproveForm({
  borrowerName,
  overlapping,
  busy,
  onSubmit,
  onCancel,
}: {
  borrowerName: string;
  /** Other pending requests that approving will decline. */
  overlapping: number;
  busy: boolean;
  onSubmit: (pickupNote: string) => void;
  onCancel: () => void;
}) {
  const [note, setNote] = useState("");

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    onSubmit(note);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      {overlapping > 0 && (
        <p role="alert" className="rounded-md bg-warn-soft px-3 py-2 text-sm text-warn">
          Approving also declines {overlapping} other pending {overlapping === 1 ? "request" : "requests"} for
          overlapping dates. They&apos;ll be notified.
        </p>
      )}
      <Field
        label="Pickup note (optional)"
        htmlFor="pickup-note"
        hint={`${note.length}/${LIMITS.pickupNote.max}. Only ${borrowerName} sees this, and only while the loan is out.`}
      >
        <textarea
          id="pickup-note"
          className={`${inputClass} min-h-20`}
          value={note}
          maxLength={LIMITS.pickupNote.max}
          placeholder="e.g. Collect from the porch after 6pm."
          autoFocus
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={busy}>
          Approve
        </Button>
      </div>
    </form>
  );
}
