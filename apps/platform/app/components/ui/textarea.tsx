import * as React from "react";

import { cn } from "@/lib/utils";

function Textarea({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"textarea"> & {
  /** `composer`: the unboxed field inside the composer surface, which owns the frame. */
  variant?: "default" | "composer";
}) {
  return (
    <textarea
      data-slot="textarea"
      data-variant={variant}
      className={cn(
        "block w-full resize-none bg-transparent outline-none placeholder:text-faint disabled:cursor-not-allowed disabled:opacity-50",
        variant === "default" &&
          "min-h-16 rounded-control bg-surface-sunken px-3 py-2.5 text-sm shadow-hairline focus-visible:shadow-focus",
        variant === "composer" &&
          "field-sizing-content max-h-60 min-h-15 overflow-y-auto px-3.75 pt-3.25 pb-1 text-sm leading-normal",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
