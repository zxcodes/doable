import { cn } from "@/lib/utils";

/**
 * A 20px orb drawn in CSS from the voice orb's idle and listening colours (DESIGN.md "Voice
 * mode"), for a control that names voice mode. It is not a `VoiceOrb`: that is a button of its
 * own, 32px at its smallest, and its one parked GL context is kept for the hero orb to continue
 * across pages. Off it turns slowly with a breathing highlight; `active`, it turns faster in the
 * listening colours. Reduced motion holds it still. Decorative: the control carries the name.
 */
export function OrbMark({ active = false, className }: { active?: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-slot="orb-mark"
      data-active={active || undefined}
      className={cn("relative isolate size-5 shrink-0 overflow-hidden rounded-full", className)}
    >
      <span
        className={cn(
          "absolute -inset-1/4",
          active
            ? "bg-[conic-gradient(oklch(0.82_0.13_215),oklch(0.55_0.22_285),oklch(0.66_0.24_340),oklch(0.82_0.13_215))] motion-safe:animate-[spin_2.4s_linear_infinite]"
            : "bg-[conic-gradient(oklch(0.78_0.13_235),oklch(0.55_0.2_275),oklch(0.62_0.18_305),oklch(0.78_0.13_235))] brightness-90 saturate-75 motion-safe:animate-[spin_9s_linear_infinite]",
        )}
      />
      <span
        className={cn(
          "absolute inset-0 rounded-full bg-[radial-gradient(circle_at_35%_30%,rgb(255_255_255/0.6),transparent_42%)]",
          !active && "motion-safe:animate-[pulse_3.5s_ease-in-out_infinite]",
        )}
      />
      <span className="absolute inset-0 rounded-full bg-[radial-gradient(circle_at_50%_60%,transparent_45%,rgb(0_0_0/0.3))]" />
    </span>
  );
}
