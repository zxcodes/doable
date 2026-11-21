import * as React from "react";

import { cn } from "@/lib/utils";

function Textarea({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"textarea"> & {
  /** `code`: commands and scripts, set in the mono font (DESIGN.md: commands use mono). */
  variant?: "default" | "fixed" | "code" | "composer";
}) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full resize-none rounded-lg bg-surface-sunken px-3 py-3 text-base shadow-inset transition-[color,background-color,box-shadow] duration-150 ease-out outline-none placeholder:text-muted-foreground hover:shadow-inset-hover focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-2 aria-invalid:ring-destructive/30 md:text-sm",
        variant === "fixed" && "field-sizing-fixed max-h-[min(50dvh,24rem)] overflow-y-auto",
        variant === "code" && "font-mono",
        variant === "composer" &&
          "max-h-60 overflow-y-auto bg-transparent pb-1 shadow-none hover:shadow-none focus-visible:ring-0",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
