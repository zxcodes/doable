import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * Running-work label: the text's light sweeps left to right (as in ChatGPT and the
 * landing workspace). Reduced motion leaves plain muted text. Children render as plain
 * text so the sweep reaches every glyph; nested colour classes would hide it.
 */
export function Shimmer({ className, ...props }: ComponentProps<"span">) {
  return <span data-slot="shimmer" className={cn(className)} {...props} />;
}
