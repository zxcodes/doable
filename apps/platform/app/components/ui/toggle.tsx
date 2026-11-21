import { cva } from "class-variance-authority";

// A segment of a sunken track (ToggleGroup draws the track); the pressed segment is the panel.
const toggleVariants = cva(
  "inline-flex cursor-pointer items-center justify-center rounded-[calc(var(--radius-control)-2px)] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50 data-[state=on]:bg-panel data-[state=on]:text-foreground data-[state=on]:shadow-[0_0_0_1px_var(--line)] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      size: {
        icon: "h-6 w-7",
        text: "h-6 px-2 text-xs",
      },
    },
    defaultVariants: {
      size: "icon",
    },
  },
);

export { toggleVariants };
