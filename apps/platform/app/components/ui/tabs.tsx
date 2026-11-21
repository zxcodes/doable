import { cva, type VariantProps } from "class-variance-authority";
import { Tabs as TabsPrimitive } from "radix-ui";
import * as React from "react";

import { cn } from "@/lib/utils";

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      orientation={orientation}
      data-orientation={orientation}
      className={cn("group/tabs flex min-h-0 data-horizontal:flex-col", className)}
      {...props}
    />
  );
}

const tabsListVariants = cva(
  "group/tabs-list no-scrollbar inline-flex w-fit items-center justify-center text-muted-foreground group-data-horizontal/tabs:h-9 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col",
  {
    variants: {
      variant: {
        // Grouped tabs sit in a sunken track; the active tab is the raised plate.
        default:
          "gap-0.5 rounded-lg bg-track p-[3px] shadow-track max-md:group-data-horizontal/tabs:h-auto",
        // Phones: 44px triggers plus the list padding; grow instead of clipping the triggers.
        segmented:
          "gap-0.5 rounded-lg bg-track p-[3px] shadow-track max-md:group-data-horizontal/tabs:h-auto",
        line: "gap-1 rounded-none bg-transparent p-1",
        workspace:
          "gap-0.5 rounded-lg bg-track p-[3px] shadow-track group-data-horizontal/tabs:h-auto",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function TabsList({
  className,
  variant = "default",
  sizing = "equal",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> &
  VariantProps<typeof tabsListVariants> & { sizing?: "equal" | "content" }) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      data-sizing={sizing}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    />
  );
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "max-md:min-h-11",
        "relative inline-flex h-full flex-1 items-center justify-center gap-2 rounded-thumb px-3 py-1 text-ui font-medium whitespace-nowrap text-muted-foreground transition-[color,background-color,box-shadow] duration-150 ease-out outline-none group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start group-data-vertical/tabs:px-3 group-data-vertical/tabs:py-1.5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        "group-data-[variant=line]/tabs-list:aria-selected:bg-transparent group-data-[variant=line]/tabs-list:aria-selected:shadow-none",
        "aria-selected:bg-thumb aria-selected:text-foreground aria-selected:shadow-thumb",
        "group-data-[sizing=content]/tabs-list:flex-none",
        "after:absolute after:hidden after:rounded-full after:bg-foreground after:opacity-0 after:transition-opacity group-data-[variant=line]/tabs-list:after:block group-data-horizontal/tabs:after:inset-x-0 group-data-horizontal/tabs:after:bottom-[-5px] group-data-horizontal/tabs:after:h-0.5 group-data-vertical/tabs:after:inset-y-0 group-data-vertical/tabs:after:-right-1 group-data-vertical/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:aria-selected:after:opacity-100",
        "group-data-[variant=workspace]/tabs-list:h-7 group-data-[variant=workspace]/tabs-list:px-2 group-data-[variant=workspace]/tabs-list:after:hidden",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-auto text-sm outline-none data-[state=inactive]:hidden",
        className,
      )}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent, TabsCount };
/** A count beside a tab label. */
function TabsCount({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="tabs-count"
      className={cn("text-2xs font-medium text-faint tabular-nums", className)}
      {...props}
    />
  );
}
