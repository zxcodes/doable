"use client";

import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogOverlay({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay> & {
  variant?: "default" | "command" | "workspace" | "settings";
}) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      data-variant={variant}
      className={cn(
        "fixed inset-0 z-50 bg-(--overlay-backdrop) backdrop-blur-[3px] duration-200 ease-out data-closed:duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        "motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none data-[variant=command]:animate-none",
        className,
      )}
      {...props}
    />
  );
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  variant = "default",
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
  variant?: "default" | "command" | "workspace" | "settings";
}) {
  return (
    <DialogPortal>
      <DialogOverlay variant={variant} />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        data-variant={variant}
        className={cn(
          "fixed top-1/2 left-1/2 z-50 flex w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-2xl bg-popover p-6 text-sm text-popover-foreground shadow-overlay duration-200 ease-out data-closed:duration-150 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 sm:max-w-lg",
          "max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain outline-none motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none data-[variant=command]:animate-none",
          // The command palette is a centered panel on desktop and a bottom sheet on phones.
          variant === "command" &&
            "max-sm:top-auto max-sm:bottom-0 max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none",
          // Settings: a compact centred panel on desktop, full screen on phones.
          variant === "settings" &&
            "h-[calc(100dvh-1rem)] max-h-[calc(100dvh-1rem)] max-w-[calc(100%-1rem)] gap-0 overflow-hidden rounded-surface bg-panel p-0 sm:max-w-[calc(100%-1rem)] md:h-[min(42rem,calc(100dvh-4rem))] md:max-w-[60rem]",
          variant === "workspace" &&
            "h-[calc(100dvh-1rem)] max-h-[calc(100dvh-1rem)] max-w-[calc(100%-1rem)] gap-0 overflow-hidden rounded-surface p-0 sm:max-w-[calc(100%-1rem)] md:h-[min(54rem,calc(100dvh-4rem))] md:max-w-6xl",
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          // The close button sits on the dialog's own tone, above scrolled content, so
          // headers and rows that scroll beneath it never show through its icon.
          <span className="absolute top-3 right-3 z-10 rounded-xl bg-inherit p-1">
            <DialogPrimitive.Close data-slot="dialog-close" asChild>
              <Button variant="ghost" size="icon-sm">
                <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
                <span className="sr-only">Close</span>
              </Button>
            </DialogPrimitive.Close>
          </span>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogTitle({
  className,
  size = "default",
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title> & { size?: "default" | "lg" }) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      data-size={size}
      className={cn(
        "font-heading text-lg font-medium text-foreground outline-none data-[size=lg]:text-xl",
        className,
      )}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger };
