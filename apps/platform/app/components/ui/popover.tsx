"use client";

import { Popover as PopoverPrimitive } from "radix-ui";
import * as React from "react";

import { isCoarsePointer, keepTouchKeyboardClosed } from "@/lib/touch-focus";
import { cn } from "@/lib/utils";

function Popover({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

function PopoverTrigger({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  size = "default",
  onOpenAutoFocus,
  anchoredToTyping = false,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & {
  size?: "default" | "sm" | "xs";
  /**
   * The popover opens while the user types in an editor (code language, `/` `@` `$` `#`
   * menus). On touch, focus stays in the editor so the keyboard never drops; fine
   * pointers keep the default open focus.
   */
  anchoredToTyping?: boolean;
}) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        data-size={size}
        data-typing={anchoredToTyping || undefined}
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none data-typing:animate-none",
          "z-50 flex w-72 origin-(--radix-popover-content-transform-origin) flex-col gap-4 rounded-xl bg-popover p-4 text-sm text-popover-foreground shadow-overlay outline-hidden duration-150 ease-out data-closed:duration-100 data-[size=sm]:p-3 data-[size=xs]:p-1.5 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className,
        )}
        onOpenAutoFocus={(event) => {
          onOpenAutoFocus?.(event);
          if (anchoredToTyping) {
            if (isCoarsePointer()) event.preventDefault();
            return;
          }
          // Touch: open with the list focused so the keyboard waits for a tap on search.
          keepTouchKeyboardClosed(event);
        }}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

export { Popover, PopoverContent, PopoverTrigger };
