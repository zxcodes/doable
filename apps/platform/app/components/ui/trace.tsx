import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import * as React from "react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

/**
 * A turn's tool activity (DESIGN.md "Tool line"): one collapsed line that opens into step rows.
 */
function TraceCollapsible({
  className,
  ...props
}: Omit<React.ComponentProps<typeof Collapsible>, "asChild">) {
  return (
    <Collapsible
      data-slot="trace"
      className={cn("flex w-full min-w-0 flex-col text-ui text-muted-foreground", className)}
      {...props}
    />
  );
}

function TraceCollapsibleTrigger({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof CollapsibleTrigger>, "asChild">) {
  return (
    <CollapsibleTrigger
      data-slot="trace-trigger"
      className={cn(
        "group/trace-trigger inline-flex w-fit max-w-full min-w-0 cursor-pointer items-center gap-1.5 py-0.75 text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
      {...props}
    >
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        strokeWidth={1.75}
        aria-hidden
        className="size-3 shrink-0 transition-transform duration-150 ease-out group-aria-expanded/trace-trigger:rotate-90 motion-reduce:transition-none"
      />
      <span className="truncate">{children}</span>
    </CollapsibleTrigger>
  );
}

function TraceCollapsibleContent({
  className,
  ...props
}: Omit<React.ComponentProps<typeof CollapsibleContent>, "asChild">) {
  return (
    <CollapsibleContent
      data-slot="trace-content"
      className={cn("mt-1 border-t", className)}
      {...props}
    />
  );
}

/** One step: a small status mark, what was done, and how long it took. */
function ToolStep({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="tool-step"
      className={cn("flex h-8 min-w-0 items-center gap-2.25 border-b text-foreground", className)}
      {...props}
    />
  );
}

function ToolStepTitle({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="tool-step-title"
      className={cn("min-w-0 flex-1 truncate", className)}
      {...props}
    />
  );
}

function ToolStepMeta({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="tool-step-meta"
      className={cn("text-xs text-faint tabular-nums", className)}
      {...props}
    />
  );
}

export {
  TraceCollapsible,
  TraceCollapsibleTrigger,
  TraceCollapsibleContent,
  ToolStep,
  ToolStepTitle,
  ToolStepMeta,
};
