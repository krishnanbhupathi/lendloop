"use client";

import { activityLabel, timeAgo, type ActivityItem, type Viewer } from "@/lib/activity";
import { useNow } from "./useNow";

const STATUS_STYLE: Record<ActivityItem["status"], { icon: string; className: string }> = {
  sent: { icon: "✓", className: "text-muted" },
  pending: { icon: "…", className: "text-muted" },
  failed: { icon: "!", className: "text-danger" },
};

/** One-line automation history per loan, e.g. "✓ Reminder sent 2 days ago". */
export function LoanActivity({ items, viewer }: { items: ActivityItem[]; viewer: Viewer }) {
  const now = useNow();
  if (items.length === 0 || now === null) return null;

  return (
    <ul className="mt-1.5 space-y-0.5 text-xs" aria-label="Automation activity">
      {items.map((item) => {
        const style = STATUS_STYLE[item.status];
        return (
          <li
            key={`${item.kind}:${item.event ?? ""}:${item.recipient ?? ""}`}
            className={style.className}
          >
            <span aria-hidden className="mr-1 inline-block w-3 text-center">
              {style.icon}
            </span>
            {activityLabel(item, viewer)} · {timeAgo(item.at, now)}
            {item.detail && <span className="ml-1 text-muted">({item.detail})</span>}
          </li>
        );
      })}
    </ul>
  );
}
