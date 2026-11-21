import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const attachmentVariants = cva(
  "group/attachment relative flex w-fit max-w-full min-w-0 shrink-0 flex-wrap rounded-lg bg-card text-card-foreground shadow-panel transition-[background-color,box-shadow] duration-150 ease-out focus-within:ring-2 focus-within:ring-ring/50 has-[>a,>button]:hover:bg-foreground/5 data-[state=error]:shadow-none data-[state=error]:ring-1 data-[state=error]:ring-destructive/30 data-[state=idle]:border data-[state=idle]:border-dashed data-[state=idle]:shadow-none",
  {
    variants: {
      variant: {
        default: "",
        preview: "overflow-hidden self-start",
        thumbnail: "size-16 bg-surface-sunken",
      },
      size: {
        default:
          "gap-2 text-sm has-data-[slot=attachment-content]:px-2.5 has-data-[slot=attachment-content]:py-2 has-data-[slot=attachment-media]:p-2",
        sm: "gap-2.5 text-xs has-data-[slot=attachment-content]:px-2 has-data-[slot=attachment-content]:py-1.5 has-data-[slot=attachment-media]:p-1.5",
        xs: "gap-1.5 rounded-lg text-xs has-data-[slot=attachment-content]:px-1.5 has-data-[slot=attachment-content]:py-1 has-data-[slot=attachment-media]:p-1",
      },
      orientation: {
        horizontal: "min-w-40 items-center",
        vertical: "w-24 flex-col has-data-[slot=attachment-content]:w-30",
      },
    },
  },
);

function Attachment({
  className,
  variant = "default",
  state = "done",
  size = "default",
  orientation = "horizontal",
  ...props
}: React.ComponentProps<"div"> &
  VariantProps<typeof attachmentVariants> & {
    state?: "idle" | "uploading" | "processing" | "error" | "done";
  }) {
  return (
    <div
      data-slot="attachment"
      data-state={state}
      data-size={size}
      data-orientation={orientation}
      data-variant={variant}
      className={cn(
        attachmentVariants({
          size: variant === "default" ? size : null,
          orientation: variant === "default" ? orientation : null,
          variant,
        }),
        className,
      )}
      {...props}
    />
  );
}

const attachmentMediaVariants = cva(
  "relative flex max-w-full shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-foreground [&_svg]:pointer-events-none [&_svg]:size-4",
  {
    variants: {
      variant: {
        icon: "aspect-square w-10",
        image:
          "*:data-[slot=attachment-image]:block *:data-[slot=attachment-image]:h-auto *:data-[slot=attachment-image]:max-h-48 *:data-[slot=attachment-image]:w-auto *:data-[slot=attachment-image]:max-w-full *:data-[slot=attachment-image]:object-contain group-data-[variant=thumbnail]/attachment:size-full group-data-[variant=thumbnail]/attachment:*:data-[slot=attachment-image]:size-full group-data-[variant=thumbnail]/attachment:*:data-[slot=attachment-image]:object-cover",
      },
    },
    defaultVariants: {
      variant: "icon",
    },
  },
);

function AttachmentMedia({
  className,
  variant = "icon",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof attachmentMediaVariants>) {
  return (
    <div
      data-slot="attachment-media"
      data-variant={variant}
      className={cn(attachmentMediaVariants({ variant }), className)}
      {...props}
    />
  );
}

function AttachmentActions({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="attachment-actions"
      className={cn(
        "relative z-20 flex shrink-0 items-center group-data-[variant=thumbnail]/attachment:absolute group-data-[variant=thumbnail]/attachment:right-0 group-data-[variant=thumbnail]/attachment:top-0",
        className,
      )}
      {...props}
    />
  );
}

function AttachmentAction({
  className,
  variant,
  size = "icon-xs",
  ...props
}: React.ComponentProps<typeof Button>) {
  return (
    <Button
      data-slot="attachment-action"
      variant={variant ?? "ghost"}
      size={size}
      className={cn(className)}
      {...props}
    />
  );
}

function AttachmentTrigger({
  className,
  asChild = false,
  type,
  ...props
}: React.ComponentProps<"button"> & {
  asChild?: boolean;
}) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="attachment-trigger"
      type={asChild ? undefined : (type ?? "button")}
      className={cn(
        "absolute inset-0 z-10 cursor-pointer rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        className,
      )}
      {...props}
    />
  );
}

export { Attachment, AttachmentMedia, AttachmentActions, AttachmentAction, AttachmentTrigger };
