import { cn } from "@/lib/utils";

const labels = {
  "not-started": "Not started",
  working: "Working",
  published: "Ready to review",
  failed: "Failed",
  limited: "Limited",
};
type Status = keyof typeof labels;

/** `id` is the cell's fixed grid position, numbered row by row. */
type SidebarStatusCell = { id: number; opacity: number; motion?: string; delay?: string };

// Cells are numbered row by row (0 1 2 / 3 4 5 / 6 7 8). The resting opacities are the
// reduced-motion frame, so every state still reads without animation.
const dim = 0.18;
const perimeter = [0, 1, 2, 5, 8, 7, 6, 3];
const chase = "motion-safe:animate-[sidebar-grid-chase_1.76s_linear_var(--cell-delay)_infinite]";
const lit = (cells: readonly number[], opacity = 1) =>
  Array.from({ length: 9 }, (_, cell): SidebarStatusCell => ({
    id: cell,
    opacity: cells.includes(cell) ? opacity : dim,
  }));
const sidebarStatusCells = {
  "not-started": lit([]),
  // A short snake circling the edge; its resting frame is the top row, head on the right.
  working: Array.from({ length: 9 }, (_, cell): SidebarStatusCell => {
    const step = perimeter.indexOf(cell);
    if (step < 0) return { id: cell, opacity: dim };
    return {
      id: cell,
      opacity: [0.45, 0.75, 1][step] ?? dim,
      motion: chase,
      delay: `${(step / 8 - 1) * 1.76}s`,
    };
  }),
  published: lit(perimeter),
  failed: lit([0, 2, 4, 6, 8]),
  limited: lit([0, 1, 2, 3, 4, 5, 6, 7, 8], 0.9),
} satisfies Record<Status, SidebarStatusCell[]>;

const sidebarStatusColor = {
  "not-started": "text-faint-foreground",
  working: "text-working",
  published: "text-ready",
  failed: "text-danger",
  limited: "text-warning",
} satisfies Record<Status, string>;

/**
 * A thread's status as a 3×3 pixel grid with one fixed footprint: a snake circles the edge
 * while an agent works, a lit frame when it is ready, an X when failed, and a full block when
 * limited. Only opacity animates, and shape rather than color carries the state.
 */
export function StatusMark({
  status,
  size = "default",
  label = labels[status],
  decorative,
}: {
  status: Status;
  size?: "sm" | "default" | "lg" | "brand";
  tone?: "current" | "faint" | "muted" | "ink" | "signal";
  surface?: "panel" | "canvas" | "plate" | "soft";
  label?: string;
  decorative?: boolean;
}) {
  return (
    <span
      data-slot="sidebar-status-grid"
      data-state={status}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative || undefined}
      className={cn(
        "grid size-3.5 shrink-0 grid-cols-3 gap-px max-md:size-4 max-md:gap-0.5",
        sidebarStatusColor[status],
        size === "sm" && "size-3 max-md:size-3",
        size === "brand" && "size-4.5 text-foreground max-md:size-4.5",
        size === "lg" && "size-5 max-md:size-5",
      )}
    >
      {sidebarStatusCells[status].map((cell) => (
        <span
          key={cell.id}
          aria-hidden="true"
          className={cn("size-full rounded-[1px] bg-current opacity-(--cell-opacity)", cell.motion)}
          // SAFETY: React's CSSProperties omits custom properties; these are per-cell constants.
          style={
            { "--cell-opacity": cell.opacity, "--cell-delay": cell.delay } as React.CSSProperties
          }
        />
      ))}
    </span>
  );
}
