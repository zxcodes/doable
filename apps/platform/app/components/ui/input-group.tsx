"use client";

import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

function InputGroup({
  className,
  size = "default",
  variant = "default",
  surface = "solid",
  ...props
}: React.ComponentProps<"div"> & {
  size?: "default" | "touch" | "compact";
  variant?: "default" | "composer";
  /** Glass frosts the wallpaper behind it; only the new-chat wallpaper uses it. */
  surface?: "solid" | "glass";
}) {
  return (
    <div
      data-slot="input-group"
      data-variant={variant}
      data-surface={surface}
      role="group"
      className={cn(
        "group/input-group relative flex h-9 w-full pointer-coarse:h-11 min-w-0 items-center rounded-lg transition-[color,background-color,box-shadow] duration-150 ease-out outline-none in-data-[slot=combobox-content]:focus-within:ring-0 has-[[data-slot=input-group-control]:focus-visible]:ring-2 has-[[data-slot=input-group-control]:focus-visible]:ring-ring/50 has-[[data-slot][aria-invalid=true]]:ring-2 has-[[data-slot][aria-invalid=true]]:ring-destructive/30 has-[>[data-align=block-end]]:h-auto has-[>[data-align=block-end]]:flex-col has-[>[data-align=block-start]]:h-auto has-[>[data-align=block-start]]:flex-col has-[>textarea]:h-auto has-[>[data-align=block-end]]:[&>input]:pt-3 has-[>[data-align=block-start]]:[&>input]:pb-3 has-[>[data-align=inline-end]]:[&>input]:pr-1.5 has-[>[data-align=inline-start]]:[&>input]:pl-1.5",
        // Fields are sunken; the composer is raised (frosted over the wallpaper).
        surface === "glass"
          ? "glass shadow-raised"
          : variant === "composer"
            ? "bg-surface-sunken shadow-raised"
            : "bg-surface-sunken shadow-inset hover:shadow-inset-hover",
        size === "touch" && "max-md:h-11",
        variant === "composer" &&
          "@container/composer h-auto flex-col items-stretch rounded-2xl px-3 pt-3.5 pb-2.5 has-[[data-slot=input-group-control]:focus-visible]:ring-3 has-[[data-slot=input-group-control]:focus-visible]:ring-ring/25 data-[dragging=true]:outline-2 data-[dragging=true]:outline-dashed data-[dragging=true]:outline-primary/60",
        variant === "composer" && (size === "compact" ? "min-h-24" : "min-h-32"),
        className,
      )}
      {...props}
    />
  );
}

const inputGroupAddonVariants = cva(
  "flex h-auto shrink-0 cursor-text items-center justify-center gap-2 py-2 text-sm font-medium text-muted-foreground select-none group-data-[disabled=true]/input-group:opacity-50 group-data-[variant=composer]/input-group:mt-2 group-data-[variant=composer]/input-group:gap-2 group-data-[variant=composer]/input-group:px-0 group-data-[variant=composer]/input-group:pt-0 group-data-[variant=composer]/input-group:pb-0 [&>svg:not([class*='size-'])]:size-4",
  {
    variants: {
      align: {
        "inline-start": "order-first pl-3",
        "inline-end": "order-last pr-3",
        "block-start":
          "order-first w-full justify-start px-3 pt-3 group-has-[>input]/input-group:pt-3.5 [.border-b]:pb-3.5",
        "block-end":
          "order-last w-full justify-start px-3 pb-3 group-has-[>input]/input-group:pb-3.5 [.border-t]:pt-3.5",
      },
    },
    defaultVariants: {
      align: "inline-start",
    },
  },
);

function InputGroupAddon({
  className,
  align = "inline-start",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof inputGroupAddonVariants>) {
  return (
    <div
      role="group"
      data-slot="input-group-addon"
      data-align={align}
      className={cn(inputGroupAddonVariants({ align }), className)}
      onClick={(e) => {
        if (e.target instanceof HTMLElement && e.target.closest("button")) {
          return;
        }
        e.currentTarget.parentElement?.querySelector("input")?.focus();
      }}
      {...props}
    />
  );
}

function InputGroupInput({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <Input
      data-slot="input-group-control"
      className={cn(
        "flex-1 rounded-none bg-transparent shadow-none ring-0 hover:shadow-none focus-visible:ring-0 aria-invalid:ring-0",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Doable's composer writes in a textarea where Doable mounts its rich editor; inside the
 * composer it takes the editor's place (no own fill, padding or ring; the group shows focus).
 */
function InputGroupTextarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <Textarea
      data-slot="input-group-control"
      className={cn(
        "flex-1 rounded-none bg-transparent shadow-none ring-0 hover:shadow-none focus-visible:ring-0 aria-invalid:ring-0",
        "group-data-[variant=composer]/input-group:max-h-60 group-data-[variant=composer]/input-group:min-h-7 group-data-[variant=composer]/input-group:overflow-y-auto group-data-[variant=composer]/input-group:px-1 group-data-[variant=composer]/input-group:py-0",
        className,
      )}
      {...props}
    />
  );
}

export { InputGroup, InputGroupAddon, InputGroupInput, InputGroupTextarea };
