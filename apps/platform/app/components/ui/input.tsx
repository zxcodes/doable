import * as React from "react";

import { cn } from "@/lib/utils";

function Input({
  className,
  type,
  variant = "default",
  ...props
}: React.ComponentProps<"input"> & { variant?: "default" | "code" | "touch" }) {
  // Touch pointers get a 44px target (DESIGN.md sizes); fine pointers keep the 36px field.
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-9 w-full min-w-0 rounded-lg bg-surface-sunken pointer-coarse:h-11 px-3 py-1 text-base shadow-inset transition-[color,background-color,box-shadow] duration-150 ease-out outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground hover:shadow-inset-hover focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-2 aria-invalid:ring-destructive/30 md:text-sm",
        variant === "code" && "font-mono text-lg tracking-widest md:text-lg",
        variant === "touch" && "h-11 md:h-9",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
