import { useId } from "react";

import { cn } from "@/lib/utils";

/**
 * Doable's mark: a squircle tile with a lowercase d cut out of it. One colour (the foreground),
 * so it follows the palette and works inverted; `public/favicon.svg` draws the same geometry.
 * Pair it with visible or accessible brand text.
 */
export function BrandMark({ className }: { className?: string }) {
  const mask = useId();
  return (
    <svg
      viewBox="0 0 32 32"
      className={cn("size-4.5 shrink-0", className)}
      aria-hidden="true"
      focusable="false"
    >
      <mask id={mask}>
        <rect width="32" height="32" fill="white" />
        <circle cx="15" cy="18.6" r="5.1" fill="none" stroke="black" strokeWidth="3.4" />
        <rect x="20.4" y="6.6" width="3.4" height="18.6" rx="1.7" fill="black" />
      </mask>
      <path
        d="M16 0C26.8 0 32 5.2 32 16S26.8 32 16 32 0 26.8 0 16 5.2 0 16 0Z"
        className="fill-foreground"
        mask={`url(#${mask})`}
      />
    </svg>
  );
}
