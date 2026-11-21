import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import * as React from "react";

import { cn } from "@/lib/utils";

function ItemGroup({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & { variant?: "default" | "surface" | "tray" }) {
  return (
    <div
      data-slot="item-group"
      // A tray is a surface list tucked against the top of the surface below it (the
      // composer's queue), so its rows share the surface row treatment.
      data-variant={variant === "tray" ? "surface" : variant}
      data-shape={variant === "tray" ? "tray" : undefined}
      className={cn(
        "group/item-group flex w-full flex-col",
        variant === "surface"
          ? "divide-y divide-border overflow-hidden rounded-panel bg-card shadow-panel"
          : variant === "tray"
            ? "divide-y divide-border overflow-hidden rounded-t-2xl border border-b-0 border-border bg-surface-sunken"
            : "gap-4 has-data-[size=sm]:gap-2.5 has-data-[size=xs]:gap-2",
        className,
      )}
      {...props}
    />
  );
}

const itemVariants = cva(
  "group/item flex w-full flex-wrap items-center rounded-xl text-sm duration-150 ease-out outline-none motion-safe:transition-[background-color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring/50 [a]:hover:bg-foreground/5 [button]:hover:bg-foreground/5 data-selected:bg-plate data-selected:text-foreground data-selected:shadow-plate data-selected:hover:bg-plate aria-pressed:bg-plate aria-pressed:text-foreground aria-pressed:shadow-plate aria-pressed:hover:bg-plate [&[aria-current]:not([aria-current=false])]:bg-plate [&[aria-current]:not([aria-current=false])]:text-foreground [&[aria-current]:not([aria-current=false])]:shadow-plate [&[aria-current]:not([aria-current=false])]:hover:bg-plate group-data-[variant=surface]/item-group:rounded-none group-data-[variant=surface]/item-group:data-[variant=outline]:shadow-none group-data-[variant=surface]/item-group:focus-visible:ring-inset",
  {
    variants: {
      variant: {
        default: "",
        outline: "shadow-panel",
        muted: "bg-surface-sunken",
      },
      size: {
        default:
          "gap-3.5 px-4 py-3.5 in-data-[density=compact]:gap-3 in-data-[density=compact]:px-3.5 in-data-[density=compact]:py-2.5",
        sm: "gap-3 px-3.5 py-2.5",
        xs: "gap-2.5 px-3 py-2.5 in-data-[slot=dropdown-menu-content]:p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Item({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof itemVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "div";
  return (
    <Comp
      data-slot="item"
      data-variant={variant}
      data-size={size}
      className={cn(
        "data-[dragging=true]:opacity-50 data-[drop-before=true]:relative data-[drop-before=true]:before:absolute data-[drop-before=true]:before:inset-x-2 data-[drop-before=true]:before:-top-px data-[drop-before=true]:before:h-0.5 data-[drop-before=true]:before:rounded-full data-[drop-before=true]:before:bg-brand",
        itemVariants({ variant, size, className }),
      )}
      {...props}
    />
  );
}

function ItemContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="item-content"
      className={cn(
        "flex min-w-0 flex-1 flex-col gap-1 group-data-[size=xs]/item:gap-0.5 [&+[data-slot=item-content]]:flex-none",
        className,
      )}
      {...props}
    />
  );
}

function ItemTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="item-title"
      className={cn(
        "line-clamp-1 flex w-fit max-w-full items-center gap-2 text-sm leading-snug font-medium underline-offset-4 in-data-[density=compact]:text-ui",
        className,
      )}
      {...props}
    />
  );
}

function ItemDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="item-description"
      className={cn(
        "line-clamp-2 text-left text-sm font-normal text-muted-foreground in-data-[density=compact]:text-xs [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
        className,
      )}
      {...props}
    />
  );
}

function ItemActions({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="item-actions" className={cn("flex items-center gap-2", className)} {...props} />
  );
}

export { Item, ItemContent, ItemActions, ItemGroup, ItemTitle, ItemDescription };
