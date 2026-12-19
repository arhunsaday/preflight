import {
  DangerCircleIcon,
  FolderOpenIcon,
} from "@solar-icons/react/bold-duotone";
import type { Icon } from "@solar-icons/react/lib/types";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  Empty as EmptyBase,
  EmptyContent,
  EmptyMedia,
  EmptyTitle,
} from "./ui/empty";
import { Skeleton } from "./ui/skeleton";

/**
 * The one empty, loading and error state: a sentence and at most one action.
 * Loading keeps the layout with skeleton rows; technical detail of an error
 * stays folded until asked for.
 */
export function State({
  kind = "empty",
  title,
  action,
  detail,
  icon,
  rows = 3,
  banner = false,
  className,
}: {
  kind?: "empty" | "loading" | "error";
  title: string;
  action?: ReactNode;
  detail?: string;
  icon?: Icon;
  rows?: number;
  /** A one-line strip above the page instead of a centred block. */
  banner?: boolean;
  className?: string;
}) {
  if (kind === "loading")
    return (
      <div
        className={cn("state-loading", className)}
        role="status"
        aria-busy="true"
      >
        <span className="sr-only">{title}</span>
        {Array.from({ length: rows }, (_, i) => (
          <div className="state-skeleton-row" key={i} aria-hidden="true">
            <Skeleton className="size-8 shrink-0" />
            <div>
              <Skeleton className="h-3 w-2/5" />
              <Skeleton className="h-3 w-4/5" />
            </div>
          </div>
        ))}
      </div>
    );
  const Icon = icon ?? (kind === "error" ? DangerCircleIcon : FolderOpenIcon);
  const folded = detail && (
    <details className="state-detail">
      <summary>Details</summary>
      <pre>{detail}</pre>
    </details>
  );
  if (banner)
    return (
      <div
        className={cn(
          "state-banner",
          kind === "error" && "state-error",
          className,
        )}
        role={kind === "error" ? "alert" : undefined}
      >
        <Icon className="state-banner-icon" aria-hidden="true" />
        <div className="state-banner-text">
          <strong>{title}</strong>
          {folded}
        </div>
        {action}
      </div>
    );
  return (
    <EmptyBase
      className={cn("empty", kind === "error" && "state-error", className)}
      role={kind === "error" ? "alert" : undefined}
    >
      <EmptyMedia>
        <Icon />
      </EmptyMedia>
      <EmptyTitle>{title}</EmptyTitle>
      {action && <EmptyContent>{action}</EmptyContent>}
      {folded}
    </EmptyBase>
  );
}
