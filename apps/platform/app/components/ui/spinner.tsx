import { HugeiconsIcon } from "@hugeicons/react";

import { cn } from "@/lib/utils";

function Spinner({
  className,
  variant = "default",
  ...props
}: Omit<React.ComponentProps<typeof HugeiconsIcon>, "icon"> & {
  /** Quiet conversation activity that persists between native events. */
  variant?: "default" | "dot";
}) {
  return (
    <HugeiconsIcon
      icon={
        variant === "dot"
          ? [
              [
                "circle",
                { key: "dot", cx: 12, cy: 12, r: 12, fill: "currentColor", stroke: "none" },
              ],
            ]
          : [
              [
                "circle",
                {
                  key: "track",
                  cx: 12,
                  cy: 12,
                  r: 8.5,
                  stroke: "currentColor",
                  strokeOpacity: 0.2,
                },
              ],
              [
                "path",
                {
                  key: "arc",
                  d: "M12 3.5a8.5 8.5 0 0 1 8.5 8.5",
                  stroke: "currentColor",
                  strokeLinecap: "round",
                },
              ],
            ]
      }
      strokeWidth={1.75}
      data-slot="spinner"
      role="status"
      aria-label="Loading"
      className={cn(
        "shrink-0 motion-reduce:animate-none",
        variant === "dot"
          ? "size-2.5 rounded-full text-foreground motion-safe:animate-[agent-working_1.5s_ease-in-out_infinite]"
          : "size-4 animate-spin",
        className,
      )}
      {...props}
    />
  );
}

export { Spinner };
