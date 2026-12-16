"use client";

import { useState, type FormEvent } from "react";
import type { Doc } from "@/convex/_generated/dataModel";
import { LIMITS } from "@/convex/lib/text";
import { CATEGORIES, CATEGORY_LABELS, CONDITIONS, CONDITION_LABELS } from "@/lib/format";
import { Button, Field, inputClass } from "./ui";

export type ToolInput = Pick<Doc<"tools">, "name" | "category" | "condition" | "description">;

const EMPTY: ToolInput = { name: "", category: "power_tools", condition: "good", description: "" };

/** Create/edit form. Limits mirror convex/lib/text.ts; the server re-checks. */
export function ToolForm({
  initial = EMPTY,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  initial?: ToolInput;
  submitLabel: string;
  busy: boolean;
  onSubmit: (input: ToolInput) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<ToolInput>(initial);
  const [touched, setTouched] = useState(false);

  const nameLength = values.name.trim().length;
  const nameError =
    touched && (nameLength < LIMITS.toolName.min || nameLength > LIMITS.toolName.max)
      ? `Use ${LIMITS.toolName.min}–${LIMITS.toolName.max} characters.`
      : null;

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (nameLength < LIMITS.toolName.min || nameLength > LIMITS.toolName.max) return;
    onSubmit(values);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <Field label="Name" htmlFor="tool-name" error={nameError}>
        <input
          id="tool-name"
          className={inputClass}
          value={values.name}
          maxLength={LIMITS.toolName.max}
          placeholder="e.g. Cordless drill"
          autoFocus
          onChange={(e) => setValues({ ...values, name: e.target.value })}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Category" htmlFor="tool-category">
          <select
            id="tool-category"
            className={inputClass}
            value={values.category}
            onChange={(e) => setValues({ ...values, category: e.target.value as ToolInput["category"] })}
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Condition" htmlFor="tool-condition">
          <select
            id="tool-condition"
            className={inputClass}
            value={values.condition}
            onChange={(e) => setValues({ ...values, condition: e.target.value as ToolInput["condition"] })}
          >
            {CONDITIONS.map((c) => (
              <option key={c} value={c}>
                {CONDITION_LABELS[c]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field
        label="Short description"
        htmlFor="tool-description"
        hint={`${values.description.length}/${LIMITS.toolDescription.max}. Don't include your address or phone number.`}
      >
        <textarea
          id="tool-description"
          className={`${inputClass} min-h-24`}
          value={values.description}
          maxLength={LIMITS.toolDescription.max}
          placeholder="What's included, anything borrowers should know."
          onChange={(e) => setValues({ ...values, description: e.target.value })}
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
