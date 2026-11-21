import { cn } from "@/lib/utils";

/**
 * Doable's mark: a ring that closes into a check. The ring takes the palette's brand hue, the
 * check the foreground; `public/favicon.svg` draws the same geometry on a dark tile. Pair it
 * with visible or accessible brand text.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      className={cn("size-4.5 shrink-0", className)}
      fill="none"
      strokeWidth="2.2"
      aria-hidden="true"
      focusable="false"
    >
      <circle
        cx="10"
        cy="10"
        r="7.6"
        className="stroke-brand"
        strokeDasharray="40 8"
        transform="rotate(-60 10 10)"
      />
      <path
        d="m6.6 10.2 2.3 2.3 4.6-4.9"
        className="stroke-foreground"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
