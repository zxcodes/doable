import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "@/lib/utils";

// Notices are part of the workspace chrome, never a second card or panel.
// Color belongs to the small leading indicator; text and actions stay neutral.
const alertVariants = cva(
  "group/alert @container/alert relative grid w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 text-left text-ui text-muted-foreground before:col-start-1 before:row-start-1 before:size-1.5 before:rounded-full before:content-[''] has-[>svg]:before:hidden *:[svg]:col-start-1 *:[svg]:row-start-1 *:[svg]:size-4 *:[svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "before:bg-muted-foreground *:[svg]:text-muted-foreground",
        status: "before:bg-warning *:[svg]:text-warning",
        warning: "before:bg-warning *:[svg]:text-warning",
        destructive: "before:bg-danger *:[svg]:text-danger",
        info: "before:bg-info *:[svg]:text-info",
        success: "before:bg-success *:[svg]:text-success",
      },
      size: {
        default: "py-2",
        strip: "py-1",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Alert({
  className,
  variant,
  size,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(alertVariants({ variant, size }), className)}
      {...props}
    />
  );
}

function AlertDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "col-span-2 col-start-2 min-w-0 text-ui text-pretty text-muted-foreground @sm/alert:col-span-1 @sm/alert:col-start-2 [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-2",
        className,
      )}
      {...props}
    />
  );
}

export { Alert, AlertDescription };
