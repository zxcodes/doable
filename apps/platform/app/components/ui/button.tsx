import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import * as React from "react";

import { cn } from "@/lib/utils";

// An open popup trigger (menu, popover: aria-haspopup) keeps its hover fill while open.
// Disclosures (diff file headers, expanders) only toggle aria-expanded and stay unfilled.
const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg border border-transparent text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow,opacity,scale] duration-150 ease-out outline-none select-none active:duration-75 motion-safe:active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50 aria-invalid:ring-2 aria-invalid:ring-destructive/30 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-brand bg-(image:--control-sheen) text-brand-foreground shadow-control hover:brightness-105",
        outline:
          "bg-foreground/6 text-foreground shadow-highlight hover:bg-foreground/10 aria-expanded:[&[aria-haspopup]]:bg-foreground/10",
        secondary:
          "bg-secondary text-secondary-foreground shadow-highlight hover:bg-foreground/8 aria-expanded:[&[aria-haspopup]]:bg-foreground/8",
        search:
          "justify-start bg-surface-sunken font-normal text-muted-foreground shadow-inset hover:bg-foreground/8 hover:text-foreground",
        ghost:
          "text-muted-foreground hover:bg-foreground/5 hover:text-foreground active:bg-foreground/8 aria-expanded:[&[aria-haspopup]]:bg-foreground/5 aria-expanded:[&[aria-haspopup]]:text-foreground aria-pressed:bg-plate aria-pressed:text-foreground aria-pressed:shadow-plate",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/15 focus-visible:ring-destructive/30",
        link: "justify-start text-primary hover:text-primary/70",
        "warning-link": "justify-start text-warning hover:text-warning/75",
        // The voice orb (features/voice): a round hit area with no fill; the canvas inside draws
        // the orb and its glow past the edge, so hover brightens it instead of tinting a tile.
        orb: "relative rounded-full text-foreground hover:brightness-110",
        // Voice mode's toggle (DESIGN.md "Voice mode"): the one pill-shaped button, a mini orb
        // and a word; pressed, a soft brand glow says voice mode is on.
        voice:
          "rounded-full bg-foreground/6 text-foreground shadow-highlight transition-[color,background-color,box-shadow,scale] duration-200 hover:bg-foreground/10 aria-pressed:bg-foreground/8 aria-pressed:shadow-[0_0_0_1px_color-mix(in_oklab,var(--brand)_45%,transparent),0_0_18px_color-mix(in_oklab,var(--brand)_25%,transparent)] motion-safe:active:scale-[0.97]",
        // Over the new-chat wallpaper only; the frosted fill follows the wallpaper's settings.
        // Hover tints an overlay so the frosted fill stays.
        glass:
          "glass relative isolate text-foreground shadow-raised before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-[inherit] before:transition-colors before:duration-150 hover:before:bg-foreground/5 aria-expanded:before:bg-foreground/5",
      },
      size: {
        choice:
          "h-auto min-h-9 max-md:min-h-11 justify-start gap-2 rounded-lg px-3 py-2 text-left whitespace-normal",
        inline: "h-auto gap-1 p-0 text-ui align-baseline",
        /** A square-ish action in a grid of quick actions: icon above a short label. */
        tile: "h-auto min-h-13 flex-1 flex-col gap-1 rounded-lg px-2 py-2 text-xs max-md:min-h-14",
        "icon-touch": "size-11 md:size-8",
        "sidebar-search":
          "h-11 md:h-8.5 gap-2 pl-2.5 pr-1.5 font-normal [&_svg:not([class*='size-'])]:size-3.5",
        default:
          "h-9 max-md:min-h-11 gap-1.5 px-3 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5",
        xs: "h-6 max-md:min-h-11 gap-1 rounded-md px-2.5 text-xs has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 max-md:min-h-11 gap-1 px-3 text-ui has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        lg: "h-10 max-md:min-h-11 gap-1.5 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        icon: "size-9 max-md:size-11",
        "icon-xs": "size-6 max-md:size-11 rounded-md [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8 max-md:size-11",
        "icon-compact":
          "relative size-8 max-md:after:absolute max-md:after:top-1/2 max-md:after:left-1/2 max-md:after:size-11 max-md:after:-translate-1/2 max-md:after:content-['']",
        "icon-lg": "size-10 max-md:size-11",
        /** The voice orb's hero size, smaller on short screens (DESIGN.md "Voice"). */
        orb: "size-[min(11rem,26svh)] md:size-[min(14rem,30svh)]",
        /** Small control over media (thumbnail remove); the hit area stays touch sized. */
        "icon-overlay":
          "relative size-5 rounded-full shadow-float [&_svg:not([class*='size-'])]:size-3 after:absolute after:top-1/2 after:left-1/2 after:size-8 after:-translate-1/2 after:content-[''] max-md:after:size-11",
      },
    },
    compoundVariants: [
      {
        variant: ["link", "warning-link"],
        className: "px-0 has-data-[icon=inline-end]:pr-0 has-data-[icon=inline-start]:pl-0",
      },
      {
        variant: "warning-link",
        size: "xs",
        className: "[&_svg:not([class*='size-'])]:size-4",
      },
      {
        variant: ["link", "warning-link"],
        size: "inline",
        className: "underline",
      },
      {
        variant: "voice",
        size: "sm",
        className: "gap-2 pr-3 pl-1.5",
      },
      // Text links and inline buttons sit in running text; shrinking them would shift the line.
      {
        variant: ["link", "warning-link"],
        className: "motion-safe:active:scale-100",
      },
      {
        size: "inline",
        className: "motion-safe:active:scale-100",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button };
