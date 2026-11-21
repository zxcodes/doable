"use client";

import * as React from "react";

import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

import { ResponsivePickerContext, useResponsivePicker } from "./responsive-picker-context";

/** The search row's Esc hint; touch sheets have no Esc key. */
export function PickerEscHint() {
  return useResponsivePicker().sheet ? null : <Kbd>Esc</Kbd>;
}

/** Keyboard footer of a desktop picker (DESIGN.md "Menus and command palette"). */
export function PickerKeyHints() {
  if (useResponsivePicker().sheet) return null;
  return (
    <>
      <Separator />
      <footer className="flex h-10 shrink-0 items-center gap-3 px-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Kbd aria-hidden="true">↑↓</Kbd>
          Navigate
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd aria-hidden="true">↵</Kbd>
          Select
        </span>
        <span className="ml-auto flex items-center gap-1.5">
          <Kbd aria-hidden="true">Esc</Kbd>
          Close
        </span>
      </footer>
    </>
  );
}

/**
 * One picker surface for both form factors: a popover anchored to its trigger on desktop,
 * a list-first bottom sheet under `md`. Contents are a flex column that fills the surface's
 * bounded height; their list owns the only scroll. Neither surface focuses a search field
 * on touch (Popover/Sheet primitives), so the keyboard appears only when search is tapped.
 */
export function ResponsivePicker({
  open,
  onOpenChange,
  trigger,
  title,
  side = "bottom",
  align = "start",
  className,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A single element that accepts a ref (Button); becomes the popover or sheet trigger. */
  trigger: React.ReactElement;
  /** Accessible name of the surface. */
  title: string;
  side?: "top" | "bottom";
  align?: "start" | "center" | "end";
  /** Popover width (desktop). The sheet always spans the screen. */
  className?: string;
  children: React.ReactNode;
}) {
  const sheet = useIsMobile();
  const context = React.useMemo(() => ({ sheet }), [sheet]);

  if (sheet) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          aria-describedby={undefined}
          data-slot="responsive-picker"
          className="pb-keyboard-safe-3 max-h-[min(70dvh,calc(var(--app-viewport-height,100dvh)-3rem))] gap-0 overflow-hidden pt-2"
        >
          <div
            aria-hidden="true"
            className="mx-auto mb-1 h-1 w-10 shrink-0 rounded-full bg-border"
          />
          <SheetTitle className="sr-only">{title}</SheetTitle>
          <ResponsivePickerContext value={context}>
            <div className="flex min-h-0 flex-1 flex-col">{children}</div>
          </ResponsivePickerContext>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        side={side}
        align={align}
        collisionPadding={16}
        aria-label={title}
        data-slot="responsive-picker"
        className={cn(
          "max-h-[min(34rem,var(--radix-popover-content-available-height))] gap-0 overflow-hidden p-0",
          className,
        )}
      >
        <ResponsivePickerContext value={context}>
          <div className="flex min-h-0 flex-1 flex-col">{children}</div>
        </ResponsivePickerContext>
      </PopoverContent>
    </Popover>
  );
}
