import { SidebarStatusRing } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

const labels = {
  "not-started": "Not started",
  working: "Working",
  published: "Ready to review",
  failed: "Failed",
  limited: "Limited",
};
type Status = keyof typeof labels;

const ringState = {
  "not-started": "not_started",
  working: "working",
  published: "ready",
  failed: "failed",
  limited: "limited",
} as const satisfies Record<Status, React.ComponentProps<typeof SidebarStatusRing>["state"]>;

/**
 * A status outside the sidebar, drawn as the same ring the thread rows use (DESIGN.md
 * "Status rings"), so a state reads the same everywhere.
 */
export function StatusMark({
  status,
  size = "default",
  label = labels[status],
  decorative,
}: {
  status: Status;
  size?: "sm" | "default" | "lg";
  label?: string;
  decorative?: boolean;
}) {
  return (
    <SidebarStatusRing
      state={ringState[status]}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative || undefined}
      className={cn(
        size === "sm" && "size-3 max-md:size-3",
        size === "lg" && "size-5 max-md:size-5",
      )}
    />
  );
}
