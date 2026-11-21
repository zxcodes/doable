import {
  Alert02Icon,
  AlertCircleIcon,
  CheckmarkCircle02Icon,
  GitMergeIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { cva } from "class-variance-authority";
import * as React from "react";

import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/** `merged` is a pull request merged into its base: GitHub's merged purple (`ready`). */
type StatusTone = "success" | "danger" | "warning" | "running" | "neutral" | "merged";

const statusBadgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium [&>svg]:size-3.5 [&>svg]:shrink-0",
  {
    variants: {
      tone: {
        success: "text-muted-foreground [&>svg]:text-success",
        danger: "text-danger [&>svg]:text-danger",
        warning: "text-warning [&>svg]:text-warning",
        running: "text-muted-foreground [&>svg]:text-foreground",
        merged: "text-muted-foreground [&>svg]:text-ready",
        neutral:
          "text-muted-foreground before:size-1.5 before:shrink-0 before:rounded-full before:bg-faint-foreground",
      },
      fill: {
        false: "",
        true: "h-5 rounded-sm px-1.5",
      },
    },
    compoundVariants: [
      { tone: "success", fill: true, className: "bg-success/12 text-success" },
      { tone: "danger", fill: true, className: "bg-danger/12" },
      { tone: "warning", fill: true, className: "bg-warning/12" },
      { tone: "running", fill: true, className: "bg-surface-sunken" },
      { tone: "merged", fill: true, className: "bg-ready/12 text-ready" },
      { tone: "neutral", fill: true, className: "bg-surface-sunken" },
    ],
    defaultVariants: { tone: "neutral", fill: false },
  },
);

const toneIcons = {
  success: CheckmarkCircle02Icon,
  danger: AlertCircleIcon,
  warning: Alert02Icon,
  running: undefined,
  neutral: undefined,
  merged: GitMergeIcon,
} satisfies Record<StatusTone, IconSvgElement | undefined>;

/** Status as glyph plus word: never color alone, never a bare colored sentence. */
function StatusBadge({
  tone = "neutral",
  fill = false,
  icon,
  className,
  children,
  ...props
}: React.ComponentProps<"span"> & {
  tone?: StatusTone;
  /** Tinted background; reserve for dense tables or when the status is the row's point. */
  fill?: boolean;
  /** Overrides the tone's default glyph. */
  icon?: IconSvgElement;
}) {
  const glyph = icon ?? toneIcons[tone];
  return (
    <span
      data-slot="status-badge"
      data-tone={tone}
      className={cn(statusBadgeVariants({ tone, fill }), className)}
      {...props}
    >
      {tone === "running" ? (
        <Spinner aria-hidden />
      ) : glyph ? (
        <HugeiconsIcon icon={glyph} strokeWidth={1.75} aria-hidden />
      ) : null}
      {children}
    </span>
  );
}

export { StatusBadge, type StatusTone };
