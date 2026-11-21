import type { ProjectStatus } from "@/features/workspace/model";

const statusLabel = {
  "not-started": "Not started",
  working: "Working",
  published: "Published",
  failed: "Failed",
} satisfies Record<ProjectStatus, string>;

/**
 * Doable's checkbox (DESIGN.md "Status mark"): an empty box, a square walking round it, ticked,
 * crossed. Always labelled; reduced motion rests the square in its first corner. Geometry and
 * the walk live in styles.css under [data-slot=status-mark].
 */
export function StatusMark({
  status,
  size = "default",
  tone = "current",
  surface = "panel",
  label = statusLabel[status],
}: {
  status: ProjectStatus;
  size?: "sm" | "default" | "lg" | "brand";
  /** Stroke colour; `current` follows the text colour. Failed is always the danger colour. */
  tone?: "current" | "faint" | "muted" | "ink" | "signal";
  /** The surface the tick is cut out of. */
  surface?: "panel" | "canvas" | "plate" | "soft";
  /** A more specific label, such as "Revision 4 did not build". */
  label?: string;
}) {
  return (
    <span
      data-slot="status-mark"
      data-status={status}
      data-size={size}
      data-tone={tone}
      data-surface={surface}
      role="img"
      aria-label={label}
    />
  );
}
