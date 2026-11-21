import { cva } from "class-variance-authority";

// Every variant is a segment of a sunken track (ToggleGroup draws the track); the pressed
// segment is the raised plate. Variant names stay for consumers; they no longer differ.
const toggleVariants = cva(
  "group/toggle inline-flex items-center justify-center gap-1 rounded-thumb bg-transparent text-ui font-medium whitespace-nowrap text-muted-foreground transition-[color,background-color,box-shadow] duration-150 ease-out outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50 aria-invalid:ring-2 aria-invalid:ring-destructive/30 data-[state=on]:bg-thumb data-[state=on]:text-foreground data-[state=on]:shadow-thumb aria-pressed:bg-thumb aria-pressed:text-foreground aria-pressed:shadow-thumb [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "",
        segmented: "",
        quiet: "",
        outline: "",
      },
      // Heights sit inside the track's 2px padding so a group matches the Button of that size.
      size: {
        theme:
          "h-5.5 min-w-6.5 px-1 max-md:min-h-11 max-md:min-w-11 [&_svg:not([class*='size-'])]:size-3.5",
        default:
          "h-8 min-w-8 max-md:min-h-11 max-md:min-w-11 px-3 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5",
        /** Dense segments inside menus and popovers (effort levels). */
        xs: "h-6 min-w-6 max-md:min-h-11 px-2 text-xs",
        sm: "h-7 min-w-7 max-md:min-h-11 max-md:min-w-11 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        lg: "h-9 min-w-9 max-md:min-h-11 max-md:min-w-11 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export { toggleVariants };
