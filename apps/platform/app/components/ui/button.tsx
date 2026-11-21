import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import * as React from "react";

import { cn } from "@/lib/utils";

// Look A controls (DESIGN.md "Controls"). One signal: `signal` is send, nothing else.
const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-pointer items-center justify-center rounded-control whitespace-nowrap transition-[color,background-color,box-shadow,opacity,scale] duration-150 ease-out outline-none select-none active:duration-75 motion-safe:active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        /** Ink fill: the primary action of a card (Try again) and Stop. */
        default: "bg-primary font-semibold text-primary-foreground hover:opacity-90",
        /** Hairline on the panel: secondary card actions (Show build log). */
        outline: "bg-panel font-semibold text-foreground shadow-hairline hover:bg-surface-sunken",
        /** Quiet controls on any surface: icon buttons and header chips. */
        ghost:
          "text-muted-foreground hover:bg-sidebar-hover hover:text-foreground aria-expanded:[&[aria-haspopup]]:bg-sidebar-hover aria-expanded:[&[aria-haspopup]]:text-foreground",
        /** The raised plate on the canvas (New thread). */
        plate: "justify-start bg-sidebar-plate font-semibold text-foreground shadow-panel",
        /** The orange signal. Send only. */
        signal: "bg-brand text-brand-foreground hover:brightness-105 [&_svg]:stroke-2",
      },
      size: {
        default: "h-7.5 gap-1.5 px-3 text-ui",
        /** Header and composer chips. */
        chip: "h-7 gap-1.5 px-2.25 text-xs",
        /** Sidebar row-sized action. */
        row: "h-8.5 gap-2 px-2.5 text-sm",
        /** The full-width action of the sign-in and blocked cards. */
        gate: "mt-5.5 h-9.5 w-full gap-2 px-4 text-sm",
        icon: "size-8",
        "icon-sm": "size-7",
      },
    },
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
