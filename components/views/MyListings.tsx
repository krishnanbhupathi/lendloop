"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS, CONDITION_LABELS } from "@/lib/format";
import { useAction } from "../Toast";
import { ToolForm, type ToolInput } from "../ToolForm";
import { Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, LoadingList, PageHeader } from "../ui";
import { useToday } from "../useToday";

type Tool = FunctionReturnType<typeof api.tools.listMine>[number];

type Editing = { mode: "create" } | { mode: "edit"; tool: Tool } | null;

// Only the editable fields: tools.update's validator rejects unknown keys.
function toFormValues({ name, category, condition, description }: Tool): ToolInput {
  return { name, category, condition, description };
}

export function MyListings() {
  const today = useToday();
  const tools = useQuery(api.tools.listMine, today ? { today } : "skip");
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const { run, pending } = useAction();
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<Tool | null>(null);

  async function save(input: ToolInput) {
    if (editing === null) return;
    const ok =
      editing.mode === "create"
        ? await run("save", () => create(input), `${input.name.trim()} is listed.`)
        : await run("save", () => update({ toolId: editing.tool._id, ...input }), "Changes saved.");
    if (ok) setEditing(null);
  }

  async function confirmDelete() {
    if (deleting === null) return;
    const ok = await run("delete", () => remove({ toolId: deleting._id }), `${deleting.name} was deleted.`);
    if (ok) setDeleting(null);
  }

  return (
    <>
      <PageHeader
        title="My listings"
        description="Tools you're lending to the neighbourhood."
        action={
          <Button variant="primary" onClick={() => setEditing({ mode: "create" })}>
            Add a tool
          </Button>
        }
      />
      {tools === undefined ? (
        <LoadingList />
      ) : tools.length === 0 ? (
        <EmptyState title="You haven't listed anything yet">
          Add a tool you&apos;re happy to lend. Neighbours can then request it for specific dates.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {tools.map((tool) => (
            <li key={tool._id}>
              <Card className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-medium">{tool.name}</h2>
                    {tool.available ? <Badge tone="accent">Available</Badge> : <Badge tone="warn">On loan</Badge>}
                  </div>
                  <p className="text-xs text-muted">
                    {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]} condition
                  </p>
                  {tool.description && <p className="mt-1 text-sm text-muted">{tool.description}</p>}
                  {tool.pendingRequests > 0 && (
                    <Link href="/my/incoming" className="mt-1 inline-block text-sm text-accent underline">
                      {tool.pendingRequests} pending {tool.pendingRequests === 1 ? "request" : "requests"}
                    </Link>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1">
                  <div className="flex gap-2">
                    <Button onClick={() => setEditing({ mode: "edit", tool })}>Edit</Button>
                    <Button
                      variant="danger"
                      disabled={tool.hasApprovedLoan}
                      aria-describedby={tool.hasApprovedLoan ? `no-delete-${tool._id}` : undefined}
                      onClick={() => setDeleting(tool)}
                    >
                      Delete
                    </Button>
                  </div>
                  {tool.hasApprovedLoan && (
                    <p id={`no-delete-${tool._id}`} className="text-xs text-muted">
                      Can&apos;t delete while a loan is approved.
                    </p>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing?.mode === "edit" ? "Edit listing" : "List a tool"}
      >
        {editing !== null && (
          <ToolForm
            // Remount per tool so the form starts from that tool's values.
            key={editing.mode === "edit" ? editing.tool._id : "new"}
            initial={editing.mode === "edit" ? toFormValues(editing.tool) : undefined}
            submitLabel={editing.mode === "edit" ? "Save changes" : "List tool"}
            busy={pending === "save"}
            onSubmit={save}
            onCancel={() => setEditing(null)}
          />
        )}
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete ${deleting?.name ?? "listing"}?`}
        body="Pending requests for it will be cancelled and those borrowers notified."
        confirmLabel="Delete"
        busy={pending === "delete"}
        onConfirm={confirmDelete}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}
