import type { Doc } from "@/convex/_generated/dataModel";
import { isOverdue, STATUS_LABELS } from "@/lib/format";
import { Badge } from "./ui";

const TONES = {
  requested: "warn",
  approved: "accent",
  declined: "neutral",
  returned: "neutral",
  cancelled: "neutral",
} as const;

export function LoanStatusBadge({
  loan,
  today,
}: {
  loan: { status: Doc<"loans">["status"]; endDate: string };
  today: string;
}) {
  if (isOverdue(loan, today)) return <Badge tone="danger">Overdue</Badge>;
  return <Badge tone={TONES[loan.status]}>{STATUS_LABELS[loan.status]}</Badge>;
}
