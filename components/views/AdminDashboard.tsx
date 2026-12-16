"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS, formatRange } from "@/lib/format";
import { LoanActivity } from "../LoanActivity";
import { LoanStatusBadge } from "../LoanStatusBadge";
import { useAction } from "../Toast";
import { Badge, Button, Card, ConfirmDialog, EmptyState, LoadingList, matches, PageHeader, SearchInput, SectionTitle } from "../ui";
import { useToday } from "../useToday";

type Listing = FunctionReturnType<typeof api.admin.listListings>[number];

function Users() {
  const users = useQuery(api.admin.listUsers, {});
  const setTrusted = useMutation(api.admin.setTrustedLender);
  const { run, pending } = useAction();
  const [search, setSearch] = useState("");

  if (users === undefined) return <LoadingList rows={2} />;
  if (users.length === 0) return <EmptyState title="No users yet" />;
  const shown = users.filter((user) => matches(user.name, search));
  return (
    <div className="space-y-3">
      <SearchInput value={search} onChange={setSearch} label="Search users" placeholder="Search users by name…" />
      {shown.length === 0 && <p className="text-sm text-muted">No users match.</p>}
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface empty:hidden">
        {shown.map((user) => (
          <li key={user._id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="font-medium">{user.name}</span>
              {user.role === "admin" && <Badge>Admin</Badge>}
              {user.trustedLender && <Badge tone="accent">✓ Trusted lender</Badge>}
            </div>
            <Button
              variant={user.trustedLender ? "ghost" : "secondary"}
              busy={pending === user._id}
              onClick={() =>
                run(
                  user._id,
                  () => setTrusted({ userId: user._id, trusted: !user.trustedLender }),
                  user.trustedLender ? `${user.name} is no longer a trusted lender.` : `${user.name} is now a trusted lender.`,
                )
              }
            >
              {user.trustedLender ? "Remove trusted" : "Mark trusted"}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Listings() {
  const tools = useQuery(api.admin.listListings, {});
  const removeListing = useMutation(api.admin.removeAnyListing);
  const { run, pending } = useAction();
  const [removing, setRemoving] = useState<Listing | null>(null);
  const [search, setSearch] = useState("");

  async function confirmRemove() {
    if (removing === null) return;
    const ok = await run("remove", () => removeListing({ toolId: removing._id }), `${removing.name} was removed.`);
    if (ok) setRemoving(null);
  }

  if (tools === undefined) return <LoadingList rows={2} />;
  if (tools.length === 0) return <EmptyState title="No listings" />;
  const shown = tools.filter((tool) => matches(tool.name, search) || matches(tool.ownerName, search));
  return (
    <div className="space-y-3">
      <SearchInput value={search} onChange={setSearch} label="Search listings" placeholder="Search by tool or owner…" />
      {shown.length === 0 && <p className="text-sm text-muted">No listings match.</p>}
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface empty:hidden">
        {shown.map((tool) => (
          <li key={tool._id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div>
              <span className="font-medium">{tool.name}</span>
              <span className="ml-2 text-xs text-muted">
                {CATEGORY_LABELS[tool.category]} · by {tool.ownerName}
              </span>
            </div>
            <Button variant="danger" onClick={() => setRemoving(tool)}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing?.name ?? "listing"} (by ${removing?.ownerName ?? "unknown"})?`}
        body="This removes the listing for everyone and cancels its pending requests. Approved loans stay so the owner can still mark the tool returned."
        confirmLabel="Remove listing"
        busy={pending === "remove"}
        onConfirm={confirmRemove}
        onClose={() => setRemoving(null)}
      />
    </div>
  );
}

function AllLoans() {
  const today = useToday();
  const loans = useQuery(api.admin.listAllLoans, {});
  if (loans === undefined || today === null) return <LoadingList rows={2} />;
  if (loans.length === 0) return <EmptyState title="No loans yet" />;
  return (
    <Card className="overflow-x-auto p-0">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-line text-xs uppercase tracking-wide text-muted">
          <tr>
            <th className="px-4 py-2 font-medium">Tool</th>
            <th className="px-4 py-2 font-medium">Owner</th>
            <th className="px-4 py-2 font-medium">Borrower</th>
            <th className="px-4 py-2 font-medium">Dates</th>
            <th className="px-4 py-2 font-medium">Status</th>
            <th className="px-4 py-2 font-medium">Automation</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {loans.map((loan) => (
            <tr key={loan._id}>
              <td className="px-4 py-2 font-medium">{loan.toolName}</td>
              <td className="px-4 py-2">{loan.ownerName}</td>
              <td className="px-4 py-2">{loan.borrowerName}</td>
              <td className="whitespace-nowrap px-4 py-2 text-muted">{formatRange(loan.startDate, loan.endDate)}</td>
              <td className="px-4 py-2">
                <LoanStatusBadge loan={loan} today={today} />
              </td>
              <td className="min-w-64 px-4 py-2">
                <LoanActivity items={loan.activity} viewer="admin" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

export function AdminDashboard() {
  return (
    <>
      <PageHeader title="Admin" description="Moderate listings, review loans and mark trusted lenders." />
      <div className="space-y-10">
        <section>
          <SectionTitle>Users</SectionTitle>
          <Users />
        </section>
        <section>
          <SectionTitle>Listings</SectionTitle>
          <Listings />
        </section>
        <section>
          <SectionTitle>All loans</SectionTitle>
          <AllLoans />
        </section>
      </div>
    </>
  );
}
